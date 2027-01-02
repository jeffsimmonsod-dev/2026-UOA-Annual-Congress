import crypto from "crypto";
import { Router, type Request, type Response } from "express";
import { pool } from "../lib/db";
import { requireAdmin } from "../lib/adminAuth";
import { hasBlockedWord } from "../lib/blockedWords";
import { presenterPage, presenterGonePage } from "../lib/presenterPage";
import { SlidingWindowLimiter } from "../lib/rateLimit";
import {
  QUESTION_MAX, QUESTION_ORDER, QUESTION_VOTES, ensureSessionQuestionTables, isPresenterToken, newPresenterToken,
} from "../lib/sessionQuestions";

/*
 * Course Q&A (app 2.4.0).
 * Attendee: list, ask, upvote, delete own. Same session token, posting
 *   restriction, reports and audit trail as the Community feed.
 * Presenter: /present/<private token>, a plain web page that needs no login.
 * Admin: links per course, regenerate, all questions. Hiding and restoring goes
 *   through PATCH /community/admin/content (type "question") like any post, so
 *   every decision lands in the same decision history.
 */
const router = Router();

// Per attendee, never per network: everyone at the venue shares one address.
const TEN_MIN = 10 * 60_000;
const askLimiter = new SlidingWindowLimiter(10, TEN_MIN);
const voteLimiter = new SlidingWindowLimiter(60, TEN_MIN);
const presenterLimiter = new SlidingWindowLimiter(300, TEN_MIN);
setInterval(() => { askLimiter.prune(); voteLimiter.prune(); presenterLimiter.prune(); }, 5 * 60_000).unref();

let ensured: Promise<void> | null = null;
function ensureTables(): Promise<void> {
  ensured ??= ensureSessionQuestionTables(pool).catch((err) => { ensured = null; throw err; });
  return ensured;
}

function positiveId(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
}

/** The attendee's Community session (403 wording is what the app uses to renew a lost session). */
async function attendee(req: Request, res: Response, token: unknown): Promise<string | null> {
  if (typeof token !== "string" || !token || token.length > 128) {
    res.status(400).json({ error: "A valid sessionToken is required" });
    return null;
  }
  const { rowCount } = await pool.query(
    "SELECT 1 FROM congress_sessions WHERE session_token = $1 AND conference_id = $2", [token, req.conferenceId]);
  if (!rowCount) {
    res.status(403).json({ error: "Invalid session token for this conference" });
    return null;
  }
  return token;
}

async function isRestricted(conferenceId: number, token: string): Promise<boolean> {
  const { rows } = await pool.query(
    "SELECT restricted FROM community_profiles WHERE conference_id = $1 AND session_token = $2", [conferenceId, token]);
  return rows[0]?.restricted === true;
}

async function courseExists(conferenceId: number, sessionId: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    "SELECT 1 FROM conference_sessions WHERE conference_id = $1 AND external_id = $2 LIMIT 1", [conferenceId, sessionId]);
  return !!rowCount;
}

async function attendeeQuestions(conferenceId: number, sessionId: string, token: string) {
  const { rows } = await pool.query(
    `SELECT q.id, q.body, votes.n AS upvotes, (q.session_token = $3) AS mine, (q.answered_at IS NOT NULL) AS answered,
            EXISTS (SELECT 1 FROM conference_session_question_votes v WHERE v.question_id = q.id AND v.session_token = $3) AS "upvotedByMe",
            q.created_at AS "createdAt"
     FROM conference_session_questions q ${QUESTION_VOTES}
     WHERE q.conference_id = $1 AND q.session_external_id = $2 AND q.hidden = FALSE
     ORDER BY ${QUESTION_ORDER} LIMIT 300`,
    [conferenceId, sessionId, token]);
  return rows;
}

const fail = (req: Request, res: Response, err: unknown, what: string) => {
  req.log.error({ err }, what);
  res.status(500).json({ error: "Something went wrong. Please try again." });
};

// ---------- Admin (before /:sessionId) ----------

router.get("/session-questions/admin", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res, 403)) return;
  try {
    await ensureTables();
    const { rows: courses } = await pool.query(
      `SELECT DISTINCT ON (s.external_id) s.external_id AS "sessionId", s.title, s.day, s.start_time AS "startTime", s.room,
              s.is_para AS "isPara", s.speaker_ids
       FROM conference_sessions s WHERE s.conference_id = $1 ORDER BY s.external_id, s.is_para`,
      [req.conferenceId]);
    // Every course has a link from the first time staff open this page.
    if (courses.length) {
      await pool.query(
        `INSERT INTO conference_session_presenter_links (conference_id, session_external_id, token)
         SELECT $1, x.id, x.token FROM unnest($2::text[], $3::text[]) AS x(id, token) ON CONFLICT DO NOTHING`,
        [req.conferenceId, courses.map((c) => c.sessionId), courses.map(() => newPresenterToken())]);
    }
    const [links, speakers, questions] = await Promise.all([
      pool.query(`SELECT session_external_id AS id, token FROM conference_session_presenter_links WHERE conference_id = $1`, [req.conferenceId]),
      pool.query(`SELECT external_id AS id, name FROM conference_speakers WHERE conference_id = $1`, [req.conferenceId]),
      pool.query(
        `SELECT q.id, q.session_external_id AS "sessionId", q.body, votes.n AS upvotes, q.hidden, q.hidden_by AS "hiddenBy",
                (q.answered_at IS NOT NULL) AS answered, q.created_at AS "createdAt", q.session_token AS "sessionToken",
                p.name AS "authorName", COALESCE(p.restricted, FALSE) AS restricted
         FROM conference_session_questions q ${QUESTION_VOTES}
         LEFT JOIN community_profiles p ON p.conference_id = q.conference_id AND p.session_token = q.session_token
         WHERE q.conference_id = $1 ORDER BY q.created_at DESC, q.id DESC LIMIT 2000`, [req.conferenceId]),
    ]);
    const tokenOf = new Map(links.rows.map((r) => [r.id, r.token]));
    const nameOf = new Map(speakers.rows.map((r) => [r.id, r.name]));
    res.setHeader("Cache-Control", "no-store");
    res.json({
      sessions: courses.map(({ speaker_ids: ids, ...course }) => ({
        ...course,
        speakers: ((ids ?? []) as string[]).map((id) => nameOf.get(id)).filter(Boolean),
        presenterPath: `/api/present/${tokenOf.get(course.sessionId)}`,
      })),
      questions: questions.rows,
    });
  } catch (err) { fail(req, res, err, "session questions admin list error"); }
});

router.post("/session-questions/admin/:sessionId/regenerate", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res, 403)) return;
  const sessionId = String(req.params["sessionId"]);
  try {
    await ensureTables();
    if (!(await courseExists(req.conferenceId, sessionId))) { res.status(404).json({ error: "Course not found" }); return; }
    const token = newPresenterToken();
    await pool.query(
      `INSERT INTO conference_session_presenter_links (conference_id, session_external_id, token) VALUES ($1, $2, $3)
       ON CONFLICT (conference_id, session_external_id) DO UPDATE SET token = EXCLUDED.token, created_at = NOW()`,
      [req.conferenceId, sessionId, token]);
    res.json({ sessionId, presenterPath: `/api/present/${token}` });
  } catch (err) { fail(req, res, err, "presenter link regenerate error"); }
});

// ---------- Attendee ----------

router.get("/session-questions/:sessionId", async (req: Request, res: Response) => {
  const sessionId = String(req.params["sessionId"]);
  try {
    const token = await attendee(req, res, req.query["sessionToken"]);
    if (!token) return;
    await ensureTables();
    if (!(await courseExists(req.conferenceId, sessionId))) { res.status(404).json({ error: "Course not found" }); return; }
    res.json({ questions: await attendeeQuestions(req.conferenceId, sessionId, token) });
  } catch (err) { fail(req, res, err, "session questions list error"); }
});

router.post("/session-questions/:sessionId", async (req: Request, res: Response) => {
  const sessionId = String(req.params["sessionId"]);
  const { sessionToken, clientKey } = req.body ?? {};
  const body = typeof req.body?.body === "string" ? req.body.body.replace(/\s+/g, " ").trim() : "";
  try {
    const token = await attendee(req, res, sessionToken);
    if (!token) return;
    if (!body || body.length > QUESTION_MAX) {
      res.status(400).json({ error: `Write a question of up to ${QUESTION_MAX} characters` }); return;
    }
    if (clientKey !== undefined && (typeof clientKey !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(clientKey))) {
      res.status(400).json({ error: "clientKey must be 8-64 letters, digits, - or _" }); return;
    }
    await ensureTables();
    if (!(await courseExists(req.conferenceId, sessionId))) { res.status(404).json({ error: "Course not found" }); return; }
    if (await isRestricted(req.conferenceId, token)) { res.status(403).json({ error: "Community posting is restricted" }); return; }
    if (hasBlockedWord(body)) {
      res.status(400).json({ error: "Please reword your question. It may be shown on a screen in the room.", code: "blocked_word" }); return;
    }
    // A retry after a lost answer finds its first try and is not counted again.
    const repeated = clientKey && (await pool.query(
      "SELECT 1 FROM conference_session_questions WHERE conference_id = $1 AND session_token = $2 AND client_key = $3",
      [req.conferenceId, token, clientKey])).rowCount;
    if (!repeated) {
      if (!askLimiter.tryHit(`${req.conferenceId}:${token}`)) {
        res.status(429).json({ error: "You've asked several questions in a row. Please wait a few minutes." }); return;
      }
      await pool.query(
        `INSERT INTO conference_session_questions (conference_id, session_external_id, session_token, body, client_key)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        [req.conferenceId, sessionId, token, body, clientKey ?? null]);
    }
    res.status(repeated ? 200 : 201).json({ questions: await attendeeQuestions(req.conferenceId, sessionId, token) });
  } catch (err) { fail(req, res, err, "session question create error"); }
});

/** The visible question with this id in this conference, or a 404. */
async function visibleQuestion(req: Request, res: Response): Promise<{ id: number; session: string; owner: string } | null> {
  const id = positiveId(req.params["id"]);
  const { rows } = id === null ? { rows: [] } : await pool.query(
    `SELECT id, session_external_id AS session, session_token AS owner FROM conference_session_questions
     WHERE id = $1 AND conference_id = $2 AND hidden = FALSE`, [id, req.conferenceId]);
  if (!rows[0]) { res.status(404).json({ error: "That question is no longer available" }); return null; }
  return rows[0];
}

// PUT states the wanted result (not "toggle"), so a repeated request is harmless.
router.put("/session-questions/question/:id/upvote", async (req: Request, res: Response) => {
  const { sessionToken, upvoted } = req.body ?? {};
  try {
    const token = await attendee(req, res, sessionToken);
    if (!token) return;
    if (typeof upvoted !== "boolean") { res.status(400).json({ error: "upvoted must be true or false" }); return; }
    if (!voteLimiter.tryHit(`${req.conferenceId}:${token}`)) { res.status(429).json({ error: "Please slow down and try again in a few minutes." }); return; }
    await ensureTables();
    if (await isRestricted(req.conferenceId, token)) { res.status(403).json({ error: "Community posting is restricted" }); return; }
    const question = await visibleQuestion(req, res);
    if (!question) return;
    await pool.query(
      upvoted
        ? "INSERT INTO conference_session_question_votes (question_id, session_token) VALUES ($1, $2) ON CONFLICT DO NOTHING"
        : "DELETE FROM conference_session_question_votes WHERE question_id = $1 AND session_token = $2",
      [question.id, token]);
    res.json({ questions: await attendeeQuestions(req.conferenceId, question.session, token) });
  } catch (err) { fail(req, res, err, "session question upvote error"); }
});

router.delete("/session-questions/question/:id", async (req: Request, res: Response) => {
  try {
    const token = await attendee(req, res, req.body?.sessionToken);
    if (!token) return;
    await ensureTables();
    const question = await visibleQuestion(req, res);
    if (!question) return;
    if (question.owner !== token) { res.status(403).json({ error: "You can only delete your own question" }); return; }
    await pool.query("DELETE FROM conference_session_questions WHERE id = $1 AND session_token = $2", [question.id, token]);
    res.json({ questions: await attendeeQuestions(req.conferenceId, question.session, token) });
  } catch (err) { fail(req, res, err, "session question delete error"); }
});

// ---------- Presenter page (the private link is the only key) ----------

interface PresenterCourse { conferenceId: number; sessionId: string; title: string; day: string | null; startTime: string | null; room: string | null; speakers: string[]; conferenceName: string }

async function presenterCourse(token: unknown): Promise<PresenterCourse | null> {
  if (!isPresenterToken(token)) return null;
  await ensureTables();
  const { rows } = await pool.query(
    `SELECT l.conference_id AS "conferenceId", l.session_external_id AS "sessionId", s.title, s.day, s.start_time AS "startTime", s.room,
            c.name AS "conferenceName",
            ARRAY(SELECT sp.name FROM conference_speakers sp WHERE sp.conference_id = s.conference_id AND sp.external_id = ANY(s.speaker_ids) ORDER BY sp.name) AS speakers
     FROM conference_session_presenter_links l
     JOIN conferences c ON c.id = l.conference_id
     JOIN conference_sessions s ON s.conference_id = l.conference_id AND s.external_id = l.session_external_id
     WHERE l.token = $1 ORDER BY s.is_para LIMIT 1`, [token]);
  return rows[0] ?? null;
}

async function presenterQuestions(course: PresenterCourse) {
  const { rows } = await pool.query(
    `SELECT q.id, q.body, votes.n AS upvotes, (q.answered_at IS NOT NULL) AS answered
     FROM conference_session_questions q ${QUESTION_VOTES}
     WHERE q.conference_id = $1 AND q.session_external_id = $2 AND q.hidden = FALSE
     ORDER BY ${QUESTION_ORDER} LIMIT 300`, [course.conferenceId, course.sessionId]);
  return rows;
}

function privateHeaders(res: Response) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
}

router.get("/present/:token", async (req: Request, res: Response) => {
  privateHeaders(res);
  try {
    const course = await presenterCourse(req.params["token"]);
    const nonce = crypto.randomBytes(16).toString("base64");
    res.setHeader("Content-Security-Policy",
      `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    res.type("html").status(course ? 200 : 404).send(course ? presenterPage(course, nonce) : presenterGonePage(nonce));
  } catch (err) {
    req.log.error({ err }, "presenter page error");
    res.status(500).type("text").send("Something went wrong. Please reload the page.");
  }
});

router.get("/present/:token/questions", async (req: Request, res: Response) => {
  privateHeaders(res);
  try {
    const course = await presenterCourse(req.params["token"]);
    if (!course) { res.status(404).json({ error: "This link no longer works" }); return; }
    res.json({ questions: await presenterQuestions(course) });
  } catch (err) { fail(req, res, err, "presenter questions error"); }
});

// { answered: boolean } or { hidden: boolean }. The presenter can undo their own
// hide, but never a hide made by UOA staff.
router.patch("/present/:token/questions/:id", async (req: Request, res: Response) => {
  privateHeaders(res);
  const { answered, hidden } = req.body ?? {};
  const id = positiveId(req.params["id"]);
  if (id === null || (typeof answered === "boolean") === (typeof hidden === "boolean")) {
    res.status(400).json({ error: "Send answered or hidden as true or false" }); return;
  }
  try {
    const course = await presenterCourse(req.params["token"]);
    if (!course) { res.status(404).json({ error: "This link no longer works" }); return; }
    if (!presenterLimiter.tryHit(`${course.conferenceId}:${course.sessionId}`)) { res.status(429).json({ error: "Please slow down for a moment." }); return; }
    const change = typeof answered === "boolean"
      ? { sql: "answered_at = CASE WHEN $4 THEN COALESCE(answered_at, NOW()) END", only: "hidden = FALSE", value: answered }
      : { sql: "hidden = $4, hidden_by = CASE WHEN $4 THEN 'presenter' END", only: "(hidden = FALSE OR hidden_by = 'presenter')", value: hidden };
    const { rowCount } = await pool.query(
      `UPDATE conference_session_questions SET ${change.sql}
       WHERE id = $1 AND conference_id = $2 AND session_external_id = $3 AND ${change.only}`,
      [id, course.conferenceId, course.sessionId, change.value]);
    if (!rowCount) { res.status(404).json({ error: "That question is no longer available" }); return; }
    res.json({ questions: await presenterQuestions(course) });
  } catch (err) { fail(req, res, err, "presenter question update error"); }
});

// conferences.ts creates `conferences` at startup; if that is still running, the
// first request creates these tables instead.
ensureTables().catch(() => {});

export default router;
