import { Router, type Request, type Response } from "express";
import { pool } from "../lib/db";
import { clientIp, requireAdmin } from "../lib/adminAuth";
import { SlidingWindowLimiter } from "../lib/rateLimit";

const router = Router();

const COMMENT_MAX = 1000;
const DEVICE_TOKEN_MIN = 8;
const DEVICE_TOKEN_MAX = 128;
const HOUR_MS = 60 * 60 * 1000;
const submitLimiter = new SlidingWindowLimiter(60, HOUR_MS);
setInterval(() => submitLimiter.prune(), 5 * 60 * 1000).unref();

async function ensureRatingsTable(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS conference_session_ratings (
      id SERIAL PRIMARY KEY,
      conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
      session_external_id TEXT NOT NULL,
      device_token TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
      comment TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (conference_id, session_external_id, device_token)
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS conference_session_ratings_session_idx
      ON conference_session_ratings (conference_id, session_external_id)
  `);
}

function readDeviceToken(req: Request): string | null {
  const raw = req.headers["x-device-token"];
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (typeof token !== "string") return null;
  const trimmed = token.trim();
  if (trimmed.length < DEVICE_TOKEN_MIN || trimmed.length > DEVICE_TOKEN_MAX) return null;
  return trimmed;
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
  const deviceToken = readDeviceToken(req);
  if (!sessionId) {
    res.status(400).json({ error: "sessionId is required" });
    return;
  }
  if (!deviceToken) {
    res.status(400).json({ error: "X-Device-Token header is required" });
    return;
  }
  try {
    await ensureRatingsTable();
    if (!(await sessionExists(req.conferenceId, sessionId))) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const { rows } = await pool.query(
      `SELECT rating, comment
       FROM conference_session_ratings
       WHERE conference_id = $1 AND session_external_id = $2 AND device_token = $3`,
      [req.conferenceId, sessionId, deviceToken],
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
  const deviceToken = readDeviceToken(req);
  if (!sessionId) {
    res.status(400).json({ error: "sessionId is required" });
    return;
  }
  if (!deviceToken) {
    res.status(400).json({ error: "X-Device-Token header is required" });
    return;
  }
  if (!submitLimiter.tryHit(`${req.conferenceId}:${clientIp(req)}`)) {
    res.status(429).json({ error: "Too many ratings from this network. Please try again later." });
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
  try {
    await ensureRatingsTable();
    if (!(await sessionExists(req.conferenceId, sessionId))) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const { rows } = await pool.query(
      `INSERT INTO conference_session_ratings
         (conference_id, session_external_id, device_token, rating, comment)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (conference_id, session_external_id, device_token)
       DO UPDATE SET rating = EXCLUDED.rating,
                     comment = EXCLUDED.comment,
                     updated_at = NOW()
       RETURNING rating, comment`,
      [req.conferenceId, sessionId, deviceToken, rating, commentResult.comment],
    );
    res.json({ rating: rows[0].rating, comment: rows[0].comment });
  } catch (err) {
    req.log.error({ err }, "session rating save error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
