import { Router, type Request, type Response } from "express";
import { pool } from "../lib/db";
import { clientIp, requireAdmin } from "../lib/adminAuth";
import { raterKeyFromToken } from "../lib/votingToken";
import { ratingLimitsFromEnv } from "../lib/ratingLimits";

const router = Router();

/*
 * Course ratings.
 *
 * Who is rating: the app sends the same server-signed device token it uses for
 * voting (from POST /api/voting/device) in the X-Device-Token header. A missing
 * or made-up token gets 401. This stops invented rater IDs and casual
 * stuffing, but it is not "secure": someone determined could still fetch many
 * real tokens, up to the per-IP token-issue limit. The lasting fix is badge
 * identity (Release 2).
 *
 * Secret-ballot safety: the table stores only rater_key, a one-way HMAC of the
 * token id (see lib/votingToken.ts), never the token or its id, so ratings
 * cannot be matched to rows in congress_votes.
 */

const COMMENT_MAX = 1000;
const limits = ratingLimitsFromEnv();
setInterval(() => limits.prune(), 5 * 60 * 1000).unref();

const BUSY_MESSAGE = "Lots of people are rating right now. Please try again in a few minutes.";
const RATER_LIMIT_MESSAGE = "You've sent a lot of ratings in the last hour. Please try again later.";
const INVALID_TOKEN_MESSAGE = "Missing or invalid device token. Please try again.";

let ensured: Promise<void> | null = null;

/**
 * Creates the ratings table (additive only). Runs once per server process:
 * ALTER TABLE takes a strong lock, so it must not run on every request.
 *
 * rater_key replaced device_token before this table was deployed anywhere.
 * If a test/dev database already has the earlier layout (device_token NOT
 * NULL), the statements below add rater_key and its unique index and relax
 * NOT NULL on the old column, so that table keeps working. Old rows have no
 * rater_key and are left out of the admin summary (they were unverified).
 */
function ensureRatingsTable(): Promise<void> {
  if (ensured) return ensured;
  ensured = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conference_session_ratings (
        id SERIAL PRIMARY KEY,
        conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
        session_external_id TEXT NOT NULL,
        rater_key TEXT NOT NULL,
        rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
        comment TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await pool.query(`ALTER TABLE conference_session_ratings ADD COLUMN IF NOT EXISTS rater_key TEXT`);
    await pool.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'conference_session_ratings'
            AND column_name = 'device_token'
            AND is_nullable = 'NO'
        ) THEN
          ALTER TABLE conference_session_ratings ALTER COLUMN device_token DROP NOT NULL;
        END IF;
      END $$
    `);
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS conference_session_ratings_rater_uq
        ON conference_session_ratings (conference_id, session_external_id, rater_key)
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS conference_session_ratings_session_idx
        ON conference_session_ratings (conference_id, session_external_id)
    `);
  })();
  ensured.catch(() => {
    ensured = null;
  });
  return ensured;
}

function readHeaderToken(req: Request): string | null {
  const raw = req.headers["x-device-token"];
  const token = Array.isArray(raw) ? raw[0] : raw;
  return typeof token === "string" ? token.trim() : null;
}

/** Verifies the signed device token; sends 401 and returns null if invalid. */
async function requireRaterKey(req: Request, res: Response): Promise<string | null> {
  const key = await raterKeyFromToken(req.conferenceId, readHeaderToken(req));
  if (!key) {
    res.status(401).json({ error: INVALID_TOKEN_MESSAGE, code: "invalid_device_token" });
    return null;
  }
  return key;
}

function parseRating(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 5) return null;
  return n;
}

function parseComment(value: unknown): { ok: true; comment: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, comment: null };
  if (typeof value !== "string") return { ok: false };
  const comment = value.trim();
  if (comment.length > COMMENT_MAX) return { ok: false };
  return { ok: true, comment: comment || null };
}

async function sessionExists(conferenceId: number, sessionId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM conference_sessions WHERE conference_id = $1 AND external_id = $2 LIMIT 1`,
    [conferenceId, sessionId],
  );
  return rows.length > 0;
}

// Admin list must be registered before /:sessionId
router.get("/session-ratings/admin", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res, 403)) return;
  try {
    await ensureRatingsTable();
    const { rows: sessions } = await pool.query(
      `SELECT s.external_id AS "sessionId", s.title, s.day, s.start_time AS "startTime",
              COUNT(r.id)::int AS "ratingCount",
              CASE WHEN COUNT(r.id) = 0 THEN NULL
                   ELSE ROUND(AVG(r.rating)::numeric, 2)::float8
              END AS "averageRating"
       FROM conference_sessions s
       LEFT JOIN conference_session_ratings r
         ON r.conference_id = s.conference_id AND r.session_external_id = s.external_id
        AND r.rater_key IS NOT NULL
       WHERE s.conference_id = $1
       GROUP BY s.id
       ORDER BY s.day, s.start_time, s.id`,
      [req.conferenceId],
    );
    const { rows: comments } = await pool.query(
      `SELECT session_external_id AS "sessionId", rating, comment,
              updated_at AS "updatedAt"
       FROM conference_session_ratings
       WHERE conference_id = $1
         AND rater_key IS NOT NULL
         AND comment IS NOT NULL
         AND length(trim(comment)) > 0
       ORDER BY updated_at DESC`,
      [req.conferenceId],
    );
    const commentsBySession = new Map<string, typeof comments>();
    for (const row of comments) {
      const list = commentsBySession.get(row.sessionId) ?? [];
      list.push(row);
      commentsBySession.set(row.sessionId, list);
    }
    res.json({
      sessions: sessions.map((session) => ({
        ...session,
        comments: (commentsBySession.get(session.sessionId) ?? []).map((c) => ({
          rating: c.rating,
          comment: c.comment,
          updatedAt: c.updatedAt,
        })),
      })),
    });
  } catch (err) {
    req.log.error({ err }, "session ratings admin list error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/session-ratings/:sessionId", async (req: Request, res: Response) => {
  const sessionId = String(req.params["sessionId"] ?? "").trim();
  if (!sessionId) {
    res.status(400).json({ error: "sessionId is required" });
    return;
  }
  try {
    const raterKey = await requireRaterKey(req, res);
    if (!raterKey) return;
    await ensureRatingsTable();
    if (!(await sessionExists(req.conferenceId, sessionId))) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const { rows } = await pool.query(
      `SELECT rating, comment
       FROM conference_session_ratings
       WHERE conference_id = $1 AND session_external_id = $2 AND rater_key = $3`,
      [req.conferenceId, sessionId, raterKey],
    );
    const row = rows[0];
    res.json({
      rating: row?.rating ?? null,
      comment: row?.comment ?? null,
    });
  } catch (err) {
    req.log.error({ err }, "session rating get error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/session-ratings/:sessionId", async (req: Request, res: Response) => {
  const sessionId = String(req.params["sessionId"] ?? "").trim();
  if (!sessionId) {
    res.status(400).json({ error: "sessionId is required" });
    return;
  }
  try {
    const raterKey = await requireRaterKey(req, res);
    if (!raterKey) return;
    const ip = clientIp(req);
    const limit = limits.check(req.conferenceId, raterKey, ip);
    if (limit !== "ok") {
      res.status(429).json({ error: limit === "ip_limited" ? BUSY_MESSAGE : RATER_LIMIT_MESSAGE });
      return;
    }
    const rating = parseRating(req.body?.rating);
    if (rating === null) {
      res.status(400).json({ error: "rating must be a whole number from 1 to 5" });
      return;
    }
    const commentResult = parseComment(req.body?.comment);
    if (!commentResult.ok) {
      res.status(400).json({ error: `comment must be text up to ${COMMENT_MAX} characters` });
      return;
    }
    await ensureRatingsTable();
    if (!(await sessionExists(req.conferenceId, sessionId))) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const { rows } = await pool.query(
      `INSERT INTO conference_session_ratings
         (conference_id, session_external_id, rater_key, rating, comment)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (conference_id, session_external_id, rater_key)
       DO UPDATE SET rating = EXCLUDED.rating,
                     comment = EXCLUDED.comment,
                     updated_at = NOW()
       RETURNING rating, comment`,
      [req.conferenceId, sessionId, raterKey, rating, commentResult.comment],
    );
    limits.recordSaved(req.conferenceId, ip);
    res.json({ rating: rows[0].rating, comment: rows[0].comment });
  } catch (err) {
    req.log.error({ err }, "session rating save error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
