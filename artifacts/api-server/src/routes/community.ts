import { randomUUID } from "crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { pool } from "../lib/db";
import type { PoolClient } from "pg";
import { readOperatorSession, type OperatorSession } from "../lib/operator-session";
import { requireAdmin } from "../lib/adminAuth";
import { adminPolls, castVote, findPoll, insertPoll, parsePollInput, withPolls } from "../lib/communityPolls";

const router: IRouter = Router();
// "question" = a course question (routes/session-questions.ts): reported, hidden and
// restored here so its decisions share the reports list and decision history.
const validTypes = new Set(["photo", "comment", "discussion", "reply", "question"]);
const writeWindows = new Map<string, number[]>();
const reportWindows = new Map<string, number[]>();
const likeWindows = new Map<string, number[]>();

type CommunityType = "photo" | "comment" | "discussion" | "reply" | "question";

function limited(map: Map<string, number[]>, key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const current = (map.get(key) ?? []).filter((at) => now - at < windowMs);
  if (current.length >= max) return true;
  current.push(now);
  map.set(key, current);
  return false;
}

function cleanString(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const result = value.trim();
  return result.length > 0 && result.length <= max ? result : null;
}

async function validSession(req: Request, res: Response, token: unknown): Promise<string | null> {
  if (typeof token !== "string" || token.length < 1 || token.length > 128) {
    res.status(400).json({ error: "A valid sessionToken is required" });
    return null;
  }
  const found = await pool.query(
    "SELECT 1 FROM congress_sessions WHERE session_token = $1 AND conference_id = $2 LIMIT 1",
    [token, req.conferenceId],
  );
  if (found.rowCount === 0) {
    res.status(403).json({ error: "Invalid session token for this conference" });
    return null;
  }
  return token;
}

async function profileFor(req: Request, token: string): Promise<{ name: string; restricted: boolean } | null> {
  const result = await pool.query(
    "SELECT name, restricted FROM community_profiles WHERE conference_id = $1 AND session_token = $2",
    [req.conferenceId, token],
  );
  return result.rows[0] ?? null;
}

function writeLimited(req: Request, token: string): boolean {
  return limited(writeWindows, `${req.conferenceId}:${token}`, 20, 10 * 60_000);
}


type Decision = { previousValue: string | null; newValue: string | null };

function decisionReason(value: unknown): string | null {
  return cleanString(value, 500);
}

function csvCell(value: unknown): string {
  let text = value == null ? "" : String(value);
  // A quoted CSV field can still be interpreted as a spreadsheet formula.
  if (/^\s*[=+\-@]/u.test(text) || /^[\t\r\n]/u.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

// The state change and its audit row either both commit or neither does. A
// repeated request with no state change is successful, but is not a decision.
async function recordDecision(
  req: Request,
  operator: OperatorSession,
  action: string,
  targetType: string,
  targetId: string,
  reason: string,
  change: (client: PoolClient) => Promise<Decision | null>,
): Promise<Decision | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const decision = await change(client);
    if (decision && decision.previousValue !== decision.newValue) {
      await client.query(
        `INSERT INTO community_admin_actions
         (conference_id, action, target_type, target_id, previous_value, new_value, reason, actor_label, actor_session_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [req.conferenceId, action, targetType, targetId, decision.previousValue, decision.newValue, reason, operator.name, operator.id],
      );
    }
    await client.query("COMMIT");
    return decision;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

function pageSize(value: unknown, fallback = 50): number {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? Math.min(number, 100) : fallback;
}

function positiveIntegerId(value: unknown): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

async function contentTarget(
  conferenceId: number,
  type: CommunityType,
  targetId: string,
): Promise<{ table: string; ownerColumn: string; idColumn: string; owner: string } | null> {
  const definitions: Record<CommunityType, { table: string; idColumn: string; ownerColumn: string; owner: string }> = {
    photo: { table: "congress_photos", idColumn: "id", ownerColumn: "uploader_device_id", owner: "sessionToken" },
    comment: { table: "community_photo_comments", idColumn: "id", ownerColumn: "session_token", owner: "sessionToken" },
    discussion: { table: "community_discussions", idColumn: "id", ownerColumn: "session_token", owner: "sessionToken" },
    reply: { table: "community_replies", idColumn: "id", ownerColumn: "session_token", owner: "sessionToken" },
    question: { table: "conference_session_questions", idColumn: "id", ownerColumn: "session_token", owner: "sessionToken" },
  };
  const def = definitions[type];
  const found = await pool.query(
    `SELECT ${def.ownerColumn} AS owner FROM ${def.table} WHERE ${def.idColumn} = $1 AND conference_id = $2`,
    [targetId, conferenceId],
  );
  return found.rows[0] ? { ...def, owner: found.rows[0].owner } : null;
}

async function publicTargetAllowed(req: Request, type: CommunityType, id: string): Promise<boolean> {
  const def: Record<CommunityType, { table: string; id: string; hidden: boolean }> = {
    photo: { table: "congress_photos", id: "id", hidden: true },
    comment: { table: "community_photo_comments", id: "id", hidden: true },
    discussion: { table: "community_discussions", id: "id", hidden: true },
    reply: { table: "community_replies", id: "id", hidden: true },
    question: { table: "conference_session_questions", id: "id", hidden: true },
  };
  const target = def[type];
  const found = await pool.query(
    `SELECT 1 FROM ${target.table} x
     WHERE x.${target.id}::text = $1 AND x.conference_id = $2 ${target.hidden ? "AND x.hidden = false" : ""}
    `,
    [id, req.conferenceId],
  );
  return found.rows.length > 0;
}

type CommentThread = { table: "community_photo_comments" | "community_replies"; postColumn: "photo_id" | "discussion_id" };
const PHOTO_COMMENTS: CommentThread = { table: "community_photo_comments", postColumn: "photo_id" };
const DISCUSSION_REPLIES: CommentThread = { table: "community_replies", postColumn: "discussion_id" };

const COMMENT_GONE = "The comment you replied to is no longer available";

/** Optional parentId of a new comment: null when absent, undefined when not a valid id. */
function optionalParentId(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 2_147_483_647 ? value : undefined;
}

/**
 * Adds a comment to a post. A reply must answer a visible comment of the same
 * post and conference (else null), and threads are one level deep: answering a
 * reply attaches to that reply's top-level comment.
 */
async function insertComment(
  req: Request, { table, postColumn }: CommentThread, postId: string | number, token: string, body: string, parentId: number | null,
): Promise<{ id: number; body: string; createdAt: Date; parentId: number | null } | null> {
  let threadId: number | null = null;
  // What the app is told: null while the top-level comment is hidden (see below).
  let shownParentId: number | null = null;
  if (parentId !== null) {
    const parent = await pool.query(
      `SELECT COALESCE(c.parent_id, c.id) AS "threadId", COALESCE(top.hidden, false) AS "topHidden"
       FROM ${table} c LEFT JOIN ${table} top ON top.id = c.parent_id
       WHERE c.id = $1 AND c.${postColumn} = $2 AND c.conference_id = $3 AND c.hidden = false`,
      [parentId, postId, req.conferenceId],
    );
    if (!parent.rows[0]) return null;
    threadId = parent.rows[0].threadId;
    shownParentId = parent.rows[0].topHidden ? null : threadId;
  }
  try {
    const result = await pool.query(
      `INSERT INTO ${table} (conference_id, ${postColumn}, session_token, body, parent_id)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, body, created_at AS "createdAt"`,
      [req.conferenceId, postId, token, body, threadId],
    );
    return { ...result.rows[0], parentId: shownParentId };
  } catch (err) {
    // The comment was deleted between the check and the insert.
    if (threadId !== null && (err as { code?: string }).code === "23503") return null;
    throw err;
  }
}

// Replies stay when their comment is deleted or hidden, and are then listed as
// ordinary comments (parentId null), so nobody loses their words or points.
// Restoring a hidden comment puts its replies back under it.
function visibleParentSql({ table }: CommentThread, alias: string): string {
  return `(SELECT parent.id FROM ${table} parent WHERE parent.id = ${alias}.parent_id AND parent.hidden = false) AS "parentId"`;
}

router.post("/community/profile", async (req: Request, res: Response): Promise<void> => {
  try {
    const token = await validSession(req, res, req.body?.sessionToken);
    if (!token) return;
    const name = cleanString(req.body?.name, 50);
    if (!name) { res.status(400).json({ error: "name must be 1-50 characters" }); return; }
    const result = await pool.query(
      `INSERT INTO community_profiles (conference_id, session_token, name)
       VALUES ($1, $2, $3)
       ON CONFLICT (conference_id, session_token)
       DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()
       RETURNING name, restricted`,
      [req.conferenceId, token, name],
    );
    res.json(result.rows[0]);
  } catch (err) {
    req.log.error({ err }, "community profile update failed");
    res.status(500).json({ error: "Failed to save community profile" });
  }
});

// Titles became optional in app 2.3.0. Older versions (these two routes) always
// show one, so they get the start of the message instead of a blank line.
const LEGACY_TITLE_SQL = String.raw`COALESCE(NULLIF(d.title, ''), LEFT(REGEXP_REPLACE(d.body, '\s+', ' ', 'g'), 60))`;

router.get("/community/discussions", async (req: Request, res: Response): Promise<void> => {
  try {
    const token = await validSession(req, res, req.query.sessionToken);
    if (!token) return;
    const limit = pageSize(req.query.limit);
    const offset = Math.max(0, Number.parseInt(String(req.query.offset ?? "0"), 10) || 0);
    const result = await pool.query(
      `SELECT d.id, ${LEGACY_TITLE_SQL} AS title, d.body, p.name AS "authorName", COUNT(r.id)::int AS "replyCount", d.created_at AS "createdAt"
       FROM community_discussions d
       JOIN community_profiles p ON p.conference_id = d.conference_id AND p.session_token = d.session_token
       LEFT JOIN community_replies r ON r.discussion_id = d.id AND r.hidden = false
       WHERE d.conference_id = $1 AND d.hidden = false
       GROUP BY d.id, p.name ORDER BY d.created_at DESC, d.id DESC LIMIT $2 OFFSET $3`,
      [req.conferenceId, limit, offset],
    );
    res.json({ discussions: result.rows });
  } catch (err) {
    req.log.error({ err }, "community discussions fetch failed");
    res.status(500).json({ error: "Failed to fetch discussions" });
  }
});

router.get("/community/discussions/:id", async (req: Request, res: Response): Promise<void> => {
  try {
    const token = await validSession(req, res, req.query.sessionToken);
    if (!token) return;
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const numericId = positiveIntegerId(id);
    if (numericId === null) { res.status(400).json({ error: "Discussion id must be a positive integer" }); return; }
    const discussion = await pool.query(
      `SELECT d.id, ${LEGACY_TITLE_SQL} AS title, d.body, p.name AS "authorName", (d.session_token = $3) AS "canDelete",
              (SELECT COUNT(*)::int FROM community_replies rc WHERE rc.discussion_id = d.id AND rc.hidden = false) AS "replyCount",
              d.created_at AS "createdAt"
       FROM community_discussions d
       JOIN community_profiles p ON p.conference_id = d.conference_id AND p.session_token = d.session_token
       WHERE d.id = $1 AND d.conference_id = $2 AND d.hidden = false`,
      [numericId, req.conferenceId, token],
    );
    if (!discussion.rows[0]) { res.status(404).json({ error: "Discussion not found" }); return; }
    const replies = await pool.query(
      `SELECT r.id, r.body, p.name AS "authorName", r.created_at AS "createdAt", (r.session_token = $3) AS "canDelete",
              ${visibleParentSql(DISCUSSION_REPLIES, "r")}
       FROM community_replies r
       JOIN community_profiles p ON p.conference_id = r.conference_id AND p.session_token = r.session_token
       WHERE r.discussion_id = $1 AND r.conference_id = $2 AND r.hidden = false
       ORDER BY r.created_at, r.id LIMIT 100 OFFSET $4`,
      [numericId, req.conferenceId, token, Math.max(0, Number.parseInt(String(req.query.offset ?? "0"), 10) || 0)],
    );
    res.json({ discussion: { ...discussion.rows[0], replies: replies.rows } });
  } catch (err) {
    req.log.error({ err }, "community discussion fetch failed");
    res.status(500).json({ error: "Failed to fetch discussion" });
  }
});

router.post("/community/discussions", async (req: Request, res: Response): Promise<void> => {
  try {
    const { sessionToken, name, title, body } = req.body ?? {};
    const token = await validSession(req, res, sessionToken);
    if (!token) return;
    const cleanName = cleanString(name, 50);
    const cleanTitle = cleanString(title, 120);
    const cleanBody = cleanString(body, 5000);
    if (!cleanName || !cleanTitle || !cleanBody) { res.status(400).json({ error: "name (1-50), title (1-120), and body (1-5000) are required" }); return; }
    if (writeLimited(req, token)) { res.status(429).json({ error: "Too many community posts; please try again later" }); return; }
    await pool.query(
      `INSERT INTO community_profiles (conference_id, session_token, name) VALUES ($1, $2, $3)
       ON CONFLICT (conference_id, session_token) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()`,
      [req.conferenceId, token, cleanName],
    );
    if ((await profileFor(req, token))?.restricted) { res.status(403).json({ error: "Community posting is restricted" }); return; }
    const result = await pool.query(
      `INSERT INTO community_discussions (conference_id, session_token, title, body)
       VALUES ($1, $2, $3, $4) RETURNING id, title, body, created_at AS "createdAt"`,
      [req.conferenceId, token, cleanTitle, cleanBody],
    );
    res.status(201).json({ discussion: { ...result.rows[0], authorName: cleanName, replyCount: 0 } });
  } catch (err) {
    req.log.error({ err }, "community discussion create failed");
    res.status(500).json({ error: "Failed to create discussion" });
  }
});

router.post("/community/discussions/:id/replies", async (req: Request, res: Response): Promise<void> => {
  try {
    const { sessionToken, name, body } = req.body ?? {};
    const token = await validSession(req, res, sessionToken);
    if (!token) return;
    const cleanName = cleanString(name, 50);
    const cleanBody = cleanString(body, 3000);
    if (!cleanName || !cleanBody) { res.status(400).json({ error: "name (1-50) and body (1-3000) are required" }); return; }
    const parentId = optionalParentId(req.body?.parentId);
    if (parentId === undefined) { res.status(400).json({ error: "parentId must be a comment id" }); return; }
    if (writeLimited(req, token)) { res.status(429).json({ error: "Too many community posts; please try again later" }); return; }
    const numericId = positiveIntegerId(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
    if (numericId === null) { res.status(400).json({ error: "Discussion id must be a positive integer" }); return; }
    const visible = await pool.query(
      `SELECT 1 FROM community_discussions d WHERE d.id = $1 AND d.conference_id = $2 AND d.hidden = false`,
      [numericId, req.conferenceId],
    );
    if (!visible.rowCount) { res.status(404).json({ error: "Discussion not found" }); return; }
    await pool.query(
      `INSERT INTO community_profiles (conference_id, session_token, name) VALUES ($1, $2, $3)
       ON CONFLICT (conference_id, session_token) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()`,
      [req.conferenceId, token, cleanName],
    );
    if ((await profileFor(req, token))?.restricted) { res.status(403).json({ error: "Community posting is restricted" }); return; }
    const reply = await insertComment(req, DISCUSSION_REPLIES, numericId, token, cleanBody, parentId);
    if (!reply) { res.status(404).json({ error: COMMENT_GONE }); return; }
    res.status(201).json({ reply: { ...reply, authorName: cleanName, canDelete: true } });
  } catch (err) {
    req.log.error({ err }, "community reply create failed");
    res.status(500).json({ error: "Failed to create reply" });
  }
});

router.get("/community/photos/:id/comments", async (req: Request, res: Response): Promise<void> => {
  try {
    const token = await validSession(req, res, req.query.sessionToken);
    if (!token) return;
    const photoId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!await publicTargetAllowed(req, "photo", photoId)) { res.status(404).json({ error: "Photo not found" }); return; }
    const result = await pool.query(
      `SELECT c.id, c.body, p.name AS "authorName", c.created_at AS "createdAt", (c.session_token = $3) AS "canDelete",
              ${visibleParentSql(PHOTO_COMMENTS, "c")}
       FROM community_photo_comments c
       JOIN community_profiles p ON p.conference_id = c.conference_id AND p.session_token = c.session_token
       WHERE c.photo_id = $1 AND c.conference_id = $2 AND c.hidden = false
       ORDER BY c.created_at, c.id LIMIT $4 OFFSET $5`,
      [photoId, req.conferenceId, token, pageSize(req.query.limit, 100), Math.max(0, Number.parseInt(String(req.query.offset ?? "0"), 10) || 0)],
    );
    res.json({ comments: result.rows });
  } catch (err) {
    req.log.error({ err }, "photo comments fetch failed");
    res.status(500).json({ error: "Failed to fetch photo comments" });
  }
});

router.post("/community/photos/:id/comments", async (req: Request, res: Response): Promise<void> => {
  try {
    const { sessionToken, name, body } = req.body ?? {};
    const token = await validSession(req, res, sessionToken);
    if (!token) return;
    const cleanName = cleanString(name, 50);
    const cleanBody = cleanString(body, 3000);
    if (!cleanName || !cleanBody) { res.status(400).json({ error: "name (1-50) and body (1-3000) are required" }); return; }
    const parentId = optionalParentId(req.body?.parentId);
    if (parentId === undefined) { res.status(400).json({ error: "parentId must be a comment id" }); return; }
    if (writeLimited(req, token)) { res.status(429).json({ error: "Too many community posts; please try again later" }); return; }
    const photoId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!await publicTargetAllowed(req, "photo", photoId)) { res.status(404).json({ error: "Photo not found" }); return; }
    await pool.query(
      `INSERT INTO community_profiles (conference_id, session_token, name) VALUES ($1, $2, $3)
       ON CONFLICT (conference_id, session_token) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()`,
      [req.conferenceId, token, cleanName],
    );
    if ((await profileFor(req, token))?.restricted) { res.status(403).json({ error: "Community posting is restricted" }); return; }
    const comment = await insertComment(req, PHOTO_COMMENTS, photoId, token, cleanBody, parentId);
    if (!comment) { res.status(404).json({ error: COMMENT_GONE }); return; }
    res.status(201).json({ comment: { ...comment, authorName: cleanName, canDelete: true } });
  } catch (err) {
    req.log.error({ err }, "photo comment create failed");
    res.status(500).json({ error: "Failed to create photo comment" });
  }
});

// ── Combined feed (app 2.3.0+) ───────────────────────────────────────────────
// Photos and discussions stay in their own tables (lib/communityFeedTables.ts)
// and are merged here, newest first. Comments, reports, deletes and photo likes
// keep using the routes for the post's `type` ("photo" or "discussion").
const MAX_POST_PHOTOS = 6;

type FeedCursor = { at: string; type: string; id: string };

function encodeCursor(cursor: FeedCursor): string {
  return Buffer.from(JSON.stringify([cursor.at, cursor.type, cursor.id])).toString("base64url");
}

function decodeCursor(value: unknown): FeedCursor | null {
  if (typeof value !== "string" || value.length > 400) return null;
  try {
    const parts: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!Array.isArray(parts) || parts.length !== 3 || !parts.every((part) => typeof part === "string")) return null;
    const [at, type, id] = parts as string[];
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?$/.test(at) || !Number.isFinite(Date.parse(`${at.replace(" ", "T").slice(0, 19)}Z`))) return null;
    return { at, type, id };
  } catch {
    return null;
  }
}

// Every post of conference $1, hidden ones included: callers filter.
const POSTS_SQL = `
         SELECT 'photo' AS type, p.id AS id, p.title, p.caption AS body, p.uploader_name AS author,
                p.uploader_device_id AS owner, p.object_path, p.created_at, p.hidden
         FROM congress_photos p WHERE p.conference_id = $1
         UNION ALL
         SELECT 'discussion', d.id::text, d.title, d.body, pr.name, d.session_token, NULL, d.created_at, d.hidden
         FROM community_discussions d
         JOIN community_profiles pr ON pr.conference_id = d.conference_id AND pr.session_token = d.session_token
         WHERE d.conference_id = $1`;

// What the app gets for each row of `page`, as seen by session $2.
const POST_COLUMNS_SQL = `
       SELECT type, id, title, body, author AS "authorName", (owner = $2) AS "canDelete", created_at AS "createdAt",
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') AS at,
              CASE WHEN type = 'photo' THEN ARRAY[object_path] || ARRAY(
                SELECT e.object_path FROM community_post_photos e WHERE e.photo_id = page.id ORDER BY e.position
              ) ELSE ARRAY[]::text[] END AS photos,
              CASE WHEN type = 'photo'
                THEN (SELECT COUNT(*)::int FROM congress_photo_likes l WHERE l.photo_id = page.id)
                ELSE (SELECT COUNT(*)::int FROM community_discussion_likes l WHERE l.discussion_id = page.id::int)
              END AS likes,
              CASE WHEN type = 'photo'
                THEN EXISTS(SELECT 1 FROM congress_photo_likes l WHERE l.photo_id = page.id AND l.device_id = $2)
                ELSE EXISTS(SELECT 1 FROM community_discussion_likes l WHERE l.discussion_id = page.id::int AND l.session_token = $2)
              END AS "likedByMe",
              CASE WHEN type = 'photo'
                THEN (SELECT COUNT(*)::int FROM community_photo_comments c WHERE c.photo_id = page.id AND c.hidden = false)
                ELSE (SELECT COUNT(*)::int FROM community_replies r WHERE r.discussion_id = page.id::int AND r.hidden = false)
              END AS "commentCount"`;

router.get("/community/feed", async (req: Request, res: Response): Promise<void> => {
  try {
    const token = await validSession(req, res, req.query.sessionToken);
    if (!token) return;
    const limit = pageSize(req.query.limit, 20);
    const cursor = req.query.before === undefined ? null : decodeCursor(req.query.before);
    if (req.query.before !== undefined && !cursor) { res.status(400).json({ error: "before is not a valid feed position" }); return; }
    // The cursor keeps the database's microseconds (UTC), which JS dates would drop.
    const result = await pool.query(
      `WITH posts AS (${POSTS_SQL}), page AS (
         SELECT * FROM posts
         WHERE hidden = false AND ($3::text IS NULL OR (created_at, type, id) < ($3::timestamp AT TIME ZONE 'UTC', $4::text, $5::text))
         ORDER BY created_at DESC, type DESC, id DESC LIMIT $6
       )
       ${POST_COLUMNS_SQL}
       FROM page ORDER BY created_at DESC, type DESC, id DESC`,
      [req.conferenceId, token, cursor?.at ?? null, cursor?.type ?? null, cursor?.id ?? null, limit + 1],
    );
    const rows = result.rows.slice(0, limit);
    const last = rows[rows.length - 1];
    res.json({
      posts: await withPolls(pool, req.conferenceId, token, rows.map(({ at: _at, ...post }) => post)),
      nextBefore: result.rows.length > limit && last ? encodeCursor({ at: last.at, type: last.type, id: last.id }) : null,
    });
  } catch (err) {
    req.log.error({ err }, "community feed fetch failed");
    res.status(500).json({ error: "Failed to fetch the community feed" });
  }
});

// Optional text: missing or blank is "", too long or not text is null.
function optionalString(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const result = value.trim();
  return result.length <= max ? result : null;
}

/** Answers with one of the caller's own posts, in the feed's shape. */
async function sendOwnPost(req: Request, res: Response, token: string, post: { type: string; id: string }, status: number): Promise<void> {
  const result = await pool.query(
    `WITH posts AS (${POSTS_SQL}), page AS (SELECT * FROM posts WHERE type = $3 AND id = $4 AND owner = $2)
     ${POST_COLUMNS_SQL}, (SELECT p.delete_token FROM congress_photos p WHERE type = 'photo' AND p.id = page.id) AS delete_token
     FROM page`,
    [req.conferenceId, token, post.type, post.id],
  );
  if (!result.rows[0]) { res.status(410).json({ error: "This post was already shared and then deleted. Tap Post to share it again." }); return; }
  const { at: _at, delete_token: deleteToken, ...body } = result.rows[0];
  const [withPoll] = await withPolls(pool, req.conferenceId, token, [body]);
  res.status(status).json({ post: withPoll, ...(deleteToken ? { deleteToken } : {}) });
}

/** A retried "Post" tap gets the post its first try created (200). False if there was none. */
async function sendEarlierPost(req: Request, res: Response, token: string, clientKey: string): Promise<boolean> {
  const earlier = await pool.query(
    "SELECT post_type AS type, post_id AS id FROM community_post_keys WHERE conference_id = $1 AND session_token = $2 AND client_key = $3",
    [req.conferenceId, token, clientKey],
  );
  if (!earlier.rows[0]) return false;
  await sendOwnPost(req, res, token, earlier.rows[0], 200);
  return true;
}

router.post("/community/posts", async (req: Request, res: Response): Promise<void> => {
  try {
    const { sessionToken, name, title, body, photoIds = [], clientKey } = req.body ?? {};
    const token = await validSession(req, res, sessionToken);
    if (!token) return;
    if (clientKey !== undefined && (typeof clientKey !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(clientKey))) {
      res.status(400).json({ error: "clientKey must be 8-64 letters, digits, - or _" }); return;
    }
    // Before the limits and checks below: the post already went through once.
    if (clientKey && await sendEarlierPost(req, res, token, clientKey)) return;
    const cleanName = cleanString(name, 50);
    const cleanTitle = optionalString(title, 120);
    const typedBody = optionalString(body, 5000);
    if (!cleanName || cleanTitle === null || typedBody === null) {
      res.status(400).json({ error: "name (1-50) is required; title (up to 120) and body (up to 5000) are optional" }); return;
    }
    if (!Array.isArray(photoIds) || photoIds.length > MAX_POST_PHOTOS
      || photoIds.some((id) => typeof id !== "string" || !id || id.length > 64) || new Set(photoIds).size !== photoIds.length) {
      res.status(400).json({ error: `A post can have up to ${MAX_POST_PHOTOS} photos` }); return;
    }
    const parsedPoll = parsePollInput(req.body?.poll);
    if ("error" in parsedPoll) { res.status(400).json({ error: parsedPoll.error }); return; }
    const { poll } = parsedPoll;
    // Apps before 2.4.0 show only the post's text, so a poll without a message
    // uses its question as the text (2.4.0 then doesn't show it twice).
    const cleanBody = typedBody || (poll?.question ?? "");
    if (!cleanBody && photoIds.length === 0) { res.status(400).json({ error: "Write a message or add a photo" }); return; }
    if (writeLimited(req, token)) { res.status(429).json({ error: "Too many community posts; please try again later" }); return; }
    await pool.query(
      `INSERT INTO community_profiles (conference_id, session_token, name) VALUES ($1, $2, $3)
       ON CONFLICT (conference_id, session_token) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()`,
      [req.conferenceId, token, cleanName],
    );
    if ((await profileFor(req, token))?.restricted) { res.status(403).json({ error: "Community posting is restricted" }); return; }

    const post: { type: "photo" | "discussion"; id: string } = photoIds.length
      ? { type: "photo", id: Date.now().toString() + Math.random().toString(36).slice(2, 7) }
      : { type: "discussion", id: "" };
    const client = await pool.connect();
    let created = false;
    try {
      await client.query("BEGIN");
      // Claimed in the same transaction as the post: a second try arriving
      // meanwhile waits here, then finds the first one's post.
      const claimed = !clientKey || (await client.query(
        `INSERT INTO community_post_keys (conference_id, session_token, client_key, post_type, post_id)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        [req.conferenceId, token, clientKey, post.type, post.id],
      )).rowCount;
      if (claimed) {
        if (post.type === "discussion") {
          const inserted = await client.query(
            "INSERT INTO community_discussions (conference_id, session_token, title, body) VALUES ($1, $2, $3, $4) RETURNING id::text",
            [req.conferenceId, token, cleanTitle, cleanBody],
          );
          post.id = inserted.rows[0].id;
          if (clientKey) {
            await client.query(
              "UPDATE community_post_keys SET post_id = $4 WHERE conference_id = $1 AND session_token = $2 AND client_key = $3",
              [req.conferenceId, token, clientKey, post.id],
            );
          }
        } else {
          // One congress_photos row however many photos the post has, so the
          // leaderboard counts it as one photo against the existing daily limit.
          const uploads = await client.query(
            `SELECT id, object_path FROM community_post_photos
             WHERE id = ANY($1::text[]) AND conference_id = $2 AND session_token = $3 AND photo_id IS NULL
             FOR UPDATE`,
            [photoIds, req.conferenceId, token],
          );
          const paths = new Map<string, string>(uploads.rows.map((row) => [row.id, row.object_path]));
          if (paths.size !== photoIds.length) {
            await client.query("ROLLBACK");
            res.status(409).json({ error: "A photo in this post needs to be uploaded again. Please tap Post again." });
            return;
          }
          await client.query(
            `INSERT INTO congress_photos (id, object_path, uploader_name, uploader_device_id, title, caption, delete_token, conference_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [post.id, paths.get(photoIds[0]), cleanName, token, cleanTitle, cleanBody, randomUUID(), req.conferenceId],
          );
          await client.query("DELETE FROM community_post_photos WHERE id = $1", [photoIds[0]]);
          for (let position = 1; position < photoIds.length; position += 1) {
            await client.query("UPDATE community_post_photos SET photo_id = $1, position = $2 WHERE id = $3", [post.id, position, photoIds[position]]);
          }
        }
        if (poll) await insertPoll(client, req.conferenceId, token, post, poll);
        created = true;
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    if (created) await sendOwnPost(req, res, token, post, 201);
    else await sendEarlierPost(req, res, token, clientKey);
  } catch (err) {
    req.log.error({ err }, "community post create failed");
    res.status(500).json({ error: "Failed to share your post" });
  }
});

// Who liked a post, newest first. Older apps let people like a photo before
// they had a community profile: those count in `total` but have no name to show.
router.get("/community/posts/:type/:id/likes", async (req: Request, res: Response): Promise<void> => {
  try {
    const token = await validSession(req, res, req.query.sessionToken);
    if (!token) return;
    const type = String(req.params.type);
    const id = String(req.params.id);
    if (type !== "photo" && type !== "discussion") { res.status(400).json({ error: "type must be photo or discussion" }); return; }
    if (!await publicTargetAllowed(req, type, id)) { res.status(404).json({ error: "Post not found" }); return; }
    const likes = type === "photo"
      ? "SELECT device_id AS token, created_at FROM congress_photo_likes WHERE photo_id = $2"
      : "SELECT session_token AS token, created_at FROM community_discussion_likes WHERE discussion_id = $2::int";
    const result = await pool.query<{ name: string | null; likedAt: Date }>(
      `SELECT NULLIF(BTRIM(p.name), '') AS name, l.created_at AS "likedAt"
       FROM (${likes}) l
       LEFT JOIN community_profiles p ON p.conference_id = $1 AND p.session_token = l.token
       ORDER BY l.created_at DESC, l.token`,
      [req.conferenceId, id],
    );
    res.json({ total: result.rows.length, likers: result.rows.filter((row) => row.name) });
  } catch (err) {
    req.log.error({ err }, "community post likers fetch failed");
    res.status(500).json({ error: "Failed to load who liked this post" });
  }
});

// Likes on posts without photos. They never earn leaderboard points: only photo
// likes do, as before (see calculateLeaderboard).
router.post("/community/discussions/:id/like", async (req: Request, res: Response): Promise<void> => {
  try {
    const token = await validSession(req, res, req.body?.sessionToken);
    if (!token) return;
    const id = positiveIntegerId(req.params.id);
    if (id === null) { res.status(400).json({ error: "Discussion id must be a positive integer" }); return; }
    // Per attendee, not per network: everyone at the venue shares one address.
    if (limited(likeWindows, `${req.conferenceId}:${token}`, 60, 10 * 60_000)) { res.status(429).json({ error: "Too many like requests. Please slow down." }); return; }
    if ((await profileFor(req, token))?.restricted) { res.status(403).json({ error: "Community posting is restricted" }); return; }
    if (!await publicTargetAllowed(req, "discussion", String(id))) { res.status(404).json({ error: "Post not found" }); return; }
    const removed = await pool.query("DELETE FROM community_discussion_likes WHERE discussion_id = $1 AND session_token = $2", [id, token]);
    if (!removed.rowCount) {
      await pool.query("INSERT INTO community_discussion_likes (discussion_id, session_token) VALUES ($1, $2) ON CONFLICT DO NOTHING", [id, token]);
    }
    const count = await pool.query("SELECT COUNT(*)::int AS likes FROM community_discussion_likes WHERE discussion_id = $1", [id]);
    res.json({ id: String(id), likes: count.rows[0].likes, likedByMe: !removed.rowCount });
  } catch (err) {
    req.log.error({ err }, "community post like failed");
    res.status(500).json({ error: "Failed to update like" });
  }
});

// One vote per attendee; voting again changes it until the poll closes.
router.post("/community/polls/:id/vote", async (req: Request, res: Response): Promise<void> => {
  try {
    const token = await validSession(req, res, req.body?.sessionToken);
    if (!token) return;
    const id = positiveIntegerId(req.params.id);
    const optionId = positiveIntegerId(req.body?.optionId);
    if (id === null || optionId === null) { res.status(400).json({ error: "Choose one of the poll's options" }); return; }
    if (limited(likeWindows, `${req.conferenceId}:poll:${token}`, 60, 10 * 60_000)) { res.status(429).json({ error: "Please slow down and try again in a few minutes." }); return; }
    if ((await profileFor(req, token))?.restricted) { res.status(403).json({ error: "Community posting is restricted" }); return; }
    if (!await findPoll(pool, req.conferenceId, token, id)) { res.status(404).json({ error: "This poll is no longer available" }); return; }
    const result = await castVote(pool, id, token, optionId);
    if (result === "bad_option") { res.status(400).json({ error: "Choose one of the poll's options" }); return; }
    const poll = await findPoll(pool, req.conferenceId, token, id);
    // The closed poll comes along so the app can show the final results.
    if (result === "closed") { res.status(409).json({ error: "This poll has closed", poll }); return; }
    res.json({ poll });
  } catch (err) {
    req.log.error({ err }, "community poll vote failed");
    res.status(500).json({ error: "Failed to save your vote" });
  }
});

router.post("/community/polls/:id/close", async (req: Request, res: Response): Promise<void> => {
  try {
    const token = await validSession(req, res, req.body?.sessionToken);
    if (!token) return;
    const id = positiveIntegerId(req.params.id);
    const poll = id === null ? null : await findPoll(pool, req.conferenceId, token, id);
    if (!poll) { res.status(404).json({ error: "This poll is no longer available" }); return; }
    if (!poll.closed) {
      const closed = await pool.query(
        "UPDATE community_polls SET closed_at = NOW() WHERE id = $1 AND session_token = $2 AND closed_at IS NULL RETURNING id", [id, token]);
      if (!closed.rowCount) { res.status(403).json({ error: "Only the person who made this poll can close it" }); return; }
    }
    res.json({ poll: await findPoll(pool, req.conferenceId, token, poll.id) });
  } catch (err) {
    req.log.error({ err }, "community poll close failed");
    res.status(500).json({ error: "Failed to close the poll" });
  }
});

router.post("/community/admin/polls/:id/close", async (req: Request, res: Response): Promise<void> => {
  const operator = readOperatorSession(req);
  if (!operator) { res.status(401).json({ error: "Sign in with an operator name to make community decisions" }); return; }
  const reason = decisionReason(req.body?.reason);
  if (!reason) { res.status(400).json({ error: "A reason (1–500 characters) is required" }); return; }
  const id = positiveIntegerId(req.params.id);
  if (id === null) { res.status(400).json({ error: "Poll id must be a positive integer" }); return; }
  try {
    const result = await recordDecision(req, operator, "close_poll", "poll", String(id), reason, async client => {
      const current = await client.query(
        "SELECT (closed_at IS NOT NULL OR COALESCE(closes_at <= NOW(), FALSE)) AS closed FROM community_polls WHERE id = $1 AND conference_id = $2 FOR UPDATE",
        [id, req.conferenceId]);
      if (!current.rowCount) return null;
      if (!current.rows[0].closed) await client.query("UPDATE community_polls SET closed_at = NOW() WHERE id = $1", [id]);
      return { previousValue: current.rows[0].closed ? "closed" : "open", newValue: "closed" };
    });
    if (!result) { res.status(404).json({ error: "Poll not found" }); return; }
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "community admin poll close failed");
    res.status(500).json({ error: "Failed to close the poll" });
  }
});

router.delete("/community/:type/:id", async (req: Request, res: Response): Promise<void> => {
  try {
    const { sessionToken } = req.body ?? {};
    const token = await validSession(req, res, sessionToken);
    if (!token) return;
    const type = req.params.type as CommunityType;
    if (!["comment", "reply", "discussion"].includes(type)) { res.status(400).json({ error: "Only comments, replies, and discussions can be deleted here" }); return; }
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const numericId = positiveIntegerId(id);
    if (numericId === null) { res.status(400).json({ error: "Community content id must be a positive integer" }); return; }
    const target = await contentTarget(req.conferenceId, type, String(numericId));
    if (!target) { res.status(404).json({ error: "Community content not found" }); return; }
    if (target.owner !== token) { res.status(403).json({ error: "Only the content owner may delete it" }); return; }
    await pool.query(`DELETE FROM ${target.table} WHERE ${target.idColumn} = $1 AND conference_id = $2`, [numericId, req.conferenceId]);
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "community content delete failed");
    res.status(500).json({ error: "Failed to delete community content" });
  }
});

router.post("/community/reports", async (req: Request, res: Response): Promise<void> => {
  try {
    const { sessionToken, type, id, reason } = req.body ?? {};
    const token = await validSession(req, res, sessionToken);
    if (!token) return;
    if (typeof type !== "string" || !validTypes.has(type) || (typeof id !== "string" && typeof id !== "number") || String(id).length > 128) {
      res.status(400).json({ error: "type and id are invalid" }); return;
    }
    const normalizedId = type === "photo" ? String(id) : positiveIntegerId(id)?.toString();
    if (!normalizedId) { res.status(400).json({ error: "id must be a valid content id" }); return; }
    const cleanReason = cleanString(reason, 500);
    if (!cleanReason) { res.status(400).json({ error: "reason must be 1-500 characters" }); return; }
    if (limited(reportWindows, `${req.conferenceId}:${token}`, 5, 60 * 60_000)) { res.status(429).json({ error: "Too many reports; please try again later" }); return; }
    const exists = await contentTarget(req.conferenceId, type as CommunityType, normalizedId);
    if (!exists) { res.status(404).json({ error: "Reported content not found" }); return; }
    await pool.query(
      `INSERT INTO community_reports (conference_id, type, target_id, reason, reporter_token)
       VALUES ($1, $2, $3, $4, $5)`,
      [req.conferenceId, type, normalizedId, cleanReason, token],
    );
    res.status(201).json({ success: true });
  } catch (err) {
    req.log.error({ err }, "community report create failed");
    res.status(500).json({ error: "Failed to submit report" });
  }
});

async function calculateLeaderboard(conferenceId: number, token?: string) {
  const settings = await pool.query(
    'SELECT cutoff_at AS "cutoffAt" FROM community_settings WHERE conference_id = $1',
    [conferenceId],
  );
  const cutoff = settings.rows[0]?.cutoffAt ?? null;
  const profiles = await pool.query(
    "SELECT session_token AS token, name FROM community_profiles WHERE conference_id = $1",
    [conferenceId],
  );
  const scoreMap = new Map<string, { name: string; points: number }>();
  for (const row of profiles.rows) scoreMap.set(row.token, { name: row.name, points: 0 });
  const photoUploaders = await pool.query(
    "SELECT DISTINCT uploader_device_id AS token, uploader_name AS name FROM congress_photos WHERE conference_id = $1",
    [conferenceId],
  );
  for (const row of photoUploaders.rows) {
    if (!scoreMap.has(row.token)) scoreMap.set(row.token, { name: row.name, points: 0 });
  }
  const activities = await pool.query(
    `SELECT p.uploader_device_id AS token, p.created_at AS at, 'photo' AS kind FROM congress_photos p
     WHERE p.conference_id = $1 AND p.hidden = false
       AND ($2::timestamptz IS NULL OR p.created_at <= $2)
     UNION ALL
     SELECT d.session_token, d.created_at, 'discussion' FROM community_discussions d
     WHERE d.conference_id = $1 AND d.hidden = false AND ($2::timestamptz IS NULL OR d.created_at <= $2)
     UNION ALL
     SELECT r.session_token, r.created_at, 'reply' FROM community_replies r
     JOIN community_discussions d ON d.id = r.discussion_id AND d.conference_id = r.conference_id
     WHERE r.conference_id = $1 AND r.hidden = false AND d.hidden = false AND ($2::timestamptz IS NULL OR r.created_at <= $2)
     UNION ALL
     SELECT c.session_token, c.created_at, 'comment' FROM community_photo_comments c
     JOIN congress_photos p ON p.id = c.photo_id AND p.conference_id = c.conference_id
     WHERE c.conference_id = $1 AND c.hidden = false AND p.hidden = false AND ($2::timestamptz IS NULL OR c.created_at <= $2)
     ORDER BY at ASC`,
    [conferenceId, cutoff],
  );
  const perDay = new Map<string, Record<string, number>>();
  for (const activity of activities.rows) {
    const day = new Date(activity.at).toISOString().slice(0, 10);
    const limits = perDay.get(activity.token + ":" + day) ?? { photo: 0, discussion: 0, social: 0 };
    let points = 0;
    if (activity.kind === "photo" && limits.photo < 2) { limits.photo += 1; points = 5; }
    else if (activity.kind === "discussion" && limits.discussion < 2) { limits.discussion += 1; points = 5; }
    else if ((activity.kind === "reply" || activity.kind === "comment") && limits.social < 5) { limits.social += 1; points = 3; }
    perDay.set(activity.token + ":" + day, limits);
    const profile = scoreMap.get(activity.token);
    if (profile) profile.points += points;
  }
  const likes = await pool.query(
    `WITH unique_daily_likes AS (
       SELECT DISTINCT ON (
         p.uploader_device_id, l.device_id, (l.created_at AT TIME ZONE 'UTC')::date
       ) p.uploader_device_id AS token, l.device_id, l.created_at AS at
       FROM congress_photo_likes l
       JOIN congress_photos p ON p.id = l.photo_id
       WHERE p.conference_id = $1 AND p.uploader_device_id <> l.device_id AND p.hidden = false
         AND ($2::timestamptz IS NULL OR l.created_at <= $2)
       ORDER BY p.uploader_device_id, l.device_id, (l.created_at AT TIME ZONE 'UTC')::date, l.created_at ASC, p.id
     )
     SELECT token, device_id, at FROM unique_daily_likes ORDER BY at ASC, token ASC, device_id ASC`,
    [conferenceId, cutoff],
  );
  const likesPerDay = new Map<string, number>();
  for (const like of likes.rows) {
    const day = new Date(like.at).toISOString().slice(0, 10);
    const key = like.token + ":" + day;
    const count = likesPerDay.get(key) ?? 0;
    if (count < 10) {
      const profile = scoreMap.get(like.token);
      if (profile) profile.points += 1;
      likesPerDay.set(key, count + 1);
    }
  }
  const ranked = [...scoreMap.entries()]
    .map(([sessionToken, value]) => ({ sessionToken, ...value }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name) || a.sessionToken.localeCompare(b.sessionToken))
    .map((leader, index) => ({ ...leader, rank: index + 1 }));
  const me = token ? ranked.find((row) => row.sessionToken === token) : undefined;
  return {
    leaders: ranked.map(({ sessionToken, name, points, rank }) => ({ sessionToken, name, points, rank })),
    me: me ? { name: me.name, points: me.points, rank: me.rank } : null,
    cutoffAt: cutoff,
  };
}

router.get("/community/leaderboard", async (req: Request, res: Response): Promise<void> => {
  try {
    const token = await validSession(req, res, req.query.sessionToken);
    if (!token) return;
    const scoreboard = await calculateLeaderboard(req.conferenceId, token);
    res.json({
      ...scoreboard,
      leaders: scoreboard.leaders.slice(0, 50).map(({ name, points, rank }) => ({ name, points, rank })),
    });
  } catch (err) {
    req.log.error({ err }, "community leaderboard fetch failed");
    res.status(500).json({ error: "Failed to fetch leaderboard" });
  }
});

router.get("/community/admin/leaderboard", async (req: Request, res: Response): Promise<void> => {
  if (!requireAdmin(req, res, 403)) return;
  try {
    const scoreboard = await calculateLeaderboard(req.conferenceId);
    res.json({ leaders: scoreboard.leaders, cutoffAt: scoreboard.cutoffAt });
  } catch (err) {
    req.log.error({ err }, "community admin leaderboard export failed");
    res.status(500).json({ error: "Failed to export the full leaderboard" });
  }
});

router.get("/community/admin/actions", async (req: Request, res: Response): Promise<void> => {
  if (!requireAdmin(req, res, 403)) return;
  const rawBefore = req.query.before;
  const before = rawBefore === undefined ? null : positiveIntegerId(rawBefore);
  if (rawBefore !== undefined && before === null) { res.status(400).json({ error: "before must be a positive action id" }); return; }
  try {
    const result = await pool.query(
      `SELECT id, action, target_type AS "targetType", target_id AS "targetId",
              previous_value AS "previousValue", new_value AS "newValue",
              reason, actor_label AS "actorLabel", created_at AS "createdAt"
       FROM community_admin_actions
       WHERE conference_id = $1 AND ($2::integer IS NULL OR id < $2)
       ORDER BY id DESC LIMIT 51`,
      [req.conferenceId, before],
    );
    const actions = result.rows.slice(0, 50);
    res.json({ actions, nextBefore: result.rows.length > 50 ? actions[actions.length - 1].id : null });
  } catch (err) {
    req.log.error({ err }, "community action history fetch failed");
    res.status(500).json({ error: "Failed to fetch community action history" });
  }
});

router.get("/community/admin/actions/export", async (req: Request, res: Response): Promise<void> => {
  if (!requireAdmin(req, res, 403)) return;
  try {
    const result = await pool.query<{
      id: number;
      created_at: Date;
      action: string;
      target_type: string;
      target_id: string;
      previous_value: string | null;
      new_value: string | null;
      reason: string;
      actor_label: string;
    }>(
      `SELECT id, created_at, action, target_type, target_id,
              previous_value, new_value, reason, actor_label
       FROM community_admin_actions
       WHERE conference_id = $1
       ORDER BY id ASC`,
      [req.conferenceId],
    );
    const rows = [
      ["actionTime", "action", "targetType", "targetId", "previousState", "newState", "reason", "actorLabel"],
      ...result.rows.map(row => [
        row.created_at.toISOString(), row.action, row.target_type, row.target_id,
        row.previous_value, row.new_value, row.reason, row.actor_label,
      ]),
    ];
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="community-decisions-${req.conferenceId}.csv"`);
    res.setHeader("Cache-Control", "no-store");
    res.send("\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n");
  } catch (err) {
    req.log.error({ err }, "community action history export failed");
    res.status(500).json({ error: "Failed to export community action history" });
  }
});

router.get("/community/admin", async (req: Request, res: Response): Promise<void> => {
  if (!requireAdmin(req, res, 403)) return;
  try {
    const [reports, photos, discussions, replies, comments, users, settings, questions, polls] = await Promise.all([
      pool.query(
        `SELECT r.id, r.type, r.target_id AS "targetId", r.reason, COALESCE(p.name, 'Attendee') AS "reporterName", r.created_at AS "createdAt", r.status
         FROM community_reports r LEFT JOIN community_profiles p ON p.conference_id = r.conference_id AND p.session_token = r.reporter_token
         WHERE r.conference_id = $1 ORDER BY r.created_at DESC LIMIT 500`,
        [req.conferenceId],
      ),
      pool.query(`SELECT 'photo' AS type, id, CONCAT_WS(E'\\n', NULLIF(title, ''), caption) AS body, object_path AS "objectPath", ARRAY(SELECT e.object_path FROM community_post_photos e WHERE e.photo_id = congress_photos.id ORDER BY e.position) AS "extraObjectPaths", uploader_name AS "authorName", uploader_device_id AS "sessionToken", hidden, created_at AS "createdAt" FROM congress_photos WHERE conference_id = $1`, [req.conferenceId]),
      pool.query(`SELECT 'discussion' AS type, id::text, CONCAT_WS(E'\\n', NULLIF(d.title, ''), d.body) AS body, p.name AS "authorName", d.session_token AS "sessionToken", d.hidden, d.created_at AS "createdAt" FROM community_discussions d JOIN community_profiles p ON p.conference_id = d.conference_id AND p.session_token = d.session_token WHERE d.conference_id = $1`, [req.conferenceId]),
      pool.query(`SELECT 'reply' AS type, id::text, body, p.name AS "authorName", r.session_token AS "sessionToken", r.hidden, r.created_at AS "createdAt" FROM community_replies r JOIN community_profiles p ON p.conference_id = r.conference_id AND p.session_token = r.session_token WHERE r.conference_id = $1`, [req.conferenceId]),
      pool.query(`SELECT 'comment' AS type, id::text, body, p.name AS "authorName", c.session_token AS "sessionToken", c.hidden, c.created_at AS "createdAt" FROM community_photo_comments c JOIN community_profiles p ON p.conference_id = c.conference_id AND p.session_token = c.session_token WHERE c.conference_id = $1`, [req.conferenceId]),
      pool.query(
        `SELECT session_token AS "sessionToken", name, restricted FROM community_profiles WHERE conference_id = $1
         UNION
         SELECT p.uploader_device_id, p.uploader_name, false FROM congress_photos p
         WHERE p.conference_id = $1 AND NOT EXISTS (
           SELECT 1 FROM community_profiles cp WHERE cp.conference_id = p.conference_id AND cp.session_token = p.uploader_device_id
         )
         ORDER BY name`,
        [req.conferenceId],
      ),
      pool.query(`SELECT cutoff_at AS "cutoffAt" FROM community_settings WHERE conference_id = $1`, [req.conferenceId]),
      // Course questions that were reported, so staff see the text next to the report (all of them are on the Q&A tab).
      pool.query(`SELECT 'question' AS type, q.id::text, q.body, COALESCE(p.name, 'Attendee') AS "authorName", q.session_token AS "sessionToken", q.hidden, q.created_at AS "createdAt" FROM conference_session_questions q LEFT JOIN community_profiles p ON p.conference_id = q.conference_id AND p.session_token = q.session_token WHERE q.conference_id = $1 AND EXISTS (SELECT 1 FROM community_reports r WHERE r.conference_id = q.conference_id AND r.type = 'question' AND r.target_id = q.id::text)`, [req.conferenceId]),
      adminPolls(pool, req.conferenceId),
    ]);
    const withPoll = (row: { type: string; id: string }) => ({ ...row, poll: polls.get(`${row.type}:${row.id}`) ?? null });
    const content: any[] = [...photos.rows.map(withPoll), ...discussions.rows.map(withPoll), ...replies.rows, ...comments.rows, ...questions.rows]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 500);
    res.json({ reports: reports.rows, content, users: users.rows, cutoffAt: settings.rows[0]?.cutoffAt ?? null });
  } catch (err) {
    req.log.error({ err }, "community admin data fetch failed");
    res.status(500).json({ error: "Failed to fetch community administration data" });
  }
});

router.patch("/community/admin/content", async (req: Request, res: Response): Promise<void> => {
  const operator = readOperatorSession(req);
  if (!operator) { res.status(401).json({ error: "Sign in with an operator name to make community decisions" }); return; }
  const { type, id, hidden } = req.body ?? {};
  const reason = decisionReason(req.body?.reason);
  if (!validTypes.has(type) || (typeof id !== "string" && typeof id !== "number") || typeof hidden !== "boolean") {
    res.status(400).json({ error: "type, id, and boolean hidden are required" }); return;
  }
  if (!reason) { res.status(400).json({ error: "A reason (1–500 characters) is required" }); return; }
  const normalizedId = type === "photo" ? String(id) : positiveIntegerId(id);
  if (normalizedId === null || normalizedId === "") { res.status(400).json({ error: "id must be a valid content id" }); return; }
  try {
    const tableByType: Record<CommunityType, string> = {
      photo: "congress_photos", comment: "community_photo_comments", discussion: "community_discussions", reply: "community_replies",
      question: "conference_session_questions",
    };
    const result = await recordDecision(
      req, operator, hidden ? "hide" : "restore", type, String(normalizedId), reason,
      async client => {
        const current = await client.query(
          `SELECT hidden FROM ${tableByType[type as CommunityType]} WHERE id = $1 AND conference_id = $2 FOR UPDATE`,
          [String(normalizedId), req.conferenceId],
        );
        if (!current.rowCount) return null;
        const previousValue = String(current.rows[0].hidden);
        if (current.rows[0].hidden !== hidden) {
          await client.query(
            `UPDATE ${tableByType[type as CommunityType]} SET hidden = $1 WHERE id = $2 AND conference_id = $3`,
            [hidden, String(normalizedId), req.conferenceId],
          );
          // Hidden by staff: the presenter page can't undo it.
          if (type === "question") {
            await client.query("UPDATE conference_session_questions SET hidden_by = $1 WHERE id = $2", [hidden ? "staff" : null, normalizedId]);
          }
        }
        return { previousValue, newValue: String(hidden) };
      },
    );
    if (!result) { res.status(404).json({ error: "Content not found" }); return; }
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "community admin content update failed");
    res.status(500).json({ error: "Failed to update content" });
  }
});

router.patch("/community/admin/users", async (req: Request, res: Response): Promise<void> => {
  const operator = readOperatorSession(req);
  if (!operator) { res.status(401).json({ error: "Sign in with an operator name to make community decisions" }); return; }
  const { sessionToken, restricted } = req.body ?? {};
  const reason = decisionReason(req.body?.reason);
  if (typeof sessionToken !== "string" || !sessionToken || typeof restricted !== "boolean") { res.status(400).json({ error: "sessionToken and boolean restricted are required" }); return; }
  if (!reason) { res.status(400).json({ error: "A reason (1–500 characters) is required" }); return; }
  try {
    const result = await recordDecision(
      req, operator, restricted ? "restrict" : "unrestrict", "participant", sessionToken, reason,
      async client => {
        // Older photo uploaders may predate community profiles but still appear
        // in the admin list. Materialize their profile before locking it so the
        // restriction is enforced by the photo upload and community routes.
        await client.query(
          `INSERT INTO community_profiles (conference_id, session_token, name)
           SELECT $1, $2, p.uploader_name FROM congress_photos p
           WHERE p.conference_id = $1 AND p.uploader_device_id = $2
           ORDER BY p.created_at DESC LIMIT 1
           ON CONFLICT (conference_id, session_token) DO NOTHING`,
          [req.conferenceId, sessionToken],
        );
        // The same for someone who only asked a course question and never typed a name.
        if (restricted) {
          await client.query(
            `INSERT INTO community_profiles (conference_id, session_token, name)
             SELECT $1, $2, 'Attendee' WHERE EXISTS (SELECT 1 FROM conference_session_questions WHERE conference_id = $1 AND session_token = $2)
             ON CONFLICT (conference_id, session_token) DO NOTHING`,
            [req.conferenceId, sessionToken],
          );
        }
        const current = await client.query(
          "SELECT restricted FROM community_profiles WHERE conference_id = $1 AND session_token = $2 FOR UPDATE",
          [req.conferenceId, sessionToken],
        );
        if (!current.rowCount) return null;
        if (current.rows[0].restricted !== restricted) {
          await client.query(
            "UPDATE community_profiles SET restricted = $1, updated_at = NOW() WHERE conference_id = $2 AND session_token = $3",
            [restricted, req.conferenceId, sessionToken],
          );
        }
        return { previousValue: String(current.rows[0].restricted), newValue: String(restricted) };
      },
    );
    if (!result) { res.status(404).json({ error: "Community profile not found" }); return; }
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "community admin user update failed");
    res.status(500).json({ error: "Failed to update community user" });
  }
});

router.patch("/community/admin/reports/:id", async (req: Request, res: Response): Promise<void> => {
  const operator = readOperatorSession(req);
  if (!operator) { res.status(401).json({ error: "Sign in with an operator name to make community decisions" }); return; }
  const { status } = req.body ?? {};
  if (status !== "dismissed" && status !== "resolved") { res.status(400).json({ error: "status must be dismissed or resolved" }); return; }
  const reason = decisionReason(req.body?.reason);
  if (!reason) { res.status(400).json({ error: "A reason (1–500 characters) is required" }); return; }
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const numericId = positiveIntegerId(id);
    if (numericId === null) { res.status(400).json({ error: "Report id must be a positive integer" }); return; }
    const result = await recordDecision(
      req, operator, status === "resolved" ? "resolve_report" : "dismiss_report", "report", String(numericId), reason,
      async client => {
        const current = await client.query(
          "SELECT status FROM community_reports WHERE id = $1 AND conference_id = $2 FOR UPDATE",
          [numericId, req.conferenceId],
        );
        if (!current.rowCount) return null;
        if (current.rows[0].status !== status) {
          await client.query("UPDATE community_reports SET status = $1 WHERE id = $2 AND conference_id = $3", [status, numericId, req.conferenceId]);
        }
        return { previousValue: current.rows[0].status, newValue: status };
      },
    );
    if (!result) { res.status(404).json({ error: "Report not found" }); return; }
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "community report status update failed");
    res.status(500).json({ error: "Failed to update report" });
  }
});

router.patch("/community/admin/settings", async (req: Request, res: Response): Promise<void> => {
  const operator = readOperatorSession(req);
  if (!operator) { res.status(401).json({ error: "Sign in with an operator name to make community decisions" }); return; }
  const { cutoffAt } = req.body ?? {};
  if (cutoffAt !== null && (typeof cutoffAt !== "string" || !Number.isFinite(Date.parse(cutoffAt)))) {
    res.status(400).json({ error: "cutoffAt must be a valid timestamp or null" }); return;
  }
  const reason = decisionReason(req.body?.reason);
  if (!reason) { res.status(400).json({ error: "A reason (1–500 characters) is required" }); return; }
  try {
    const normalized = cutoffAt === null ? null : new Date(cutoffAt).toISOString();
    const result = await recordDecision(
      req, operator, normalized === null ? "clear_cutoff" : "set_cutoff", "scoring_cutoff", String(req.conferenceId), reason,
      async client => {
        // The conference lock also serializes first-time settings inserts.
        await client.query("SELECT id FROM conferences WHERE id = $1 FOR UPDATE", [req.conferenceId]);
        const current = await client.query(
          "SELECT cutoff_at FROM community_settings WHERE conference_id = $1 FOR UPDATE", [req.conferenceId],
        );
        const previousValue = current.rows[0]?.cutoff_at?.toISOString() ?? null;
        if (previousValue !== normalized) {
          await client.query(
            `INSERT INTO community_settings (conference_id, cutoff_at) VALUES ($1, $2)
             ON CONFLICT (conference_id) DO UPDATE SET cutoff_at = EXCLUDED.cutoff_at, updated_at = NOW()`,
            [req.conferenceId, normalized],
          );
        }
        return { previousValue, newValue: normalized };
      },
    );
    res.json({ cutoffAt: result?.newValue ?? null });
  } catch (err) {
    req.log.error({ err }, "community settings update failed");
    res.status(500).json({ error: "Failed to update community settings" });
  }
});

export default router;