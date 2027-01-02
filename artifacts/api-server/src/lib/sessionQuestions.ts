import crypto from "crypto";
import type { Pool } from "pg";

/*
 * Course Q&A (app 2.4.0). Additive tables only.
 *   conference_session_questions       one row per question. session_external_id
 *       is the course id the app uses, so re-importing the schedule with the
 *       same ids keeps its questions (same rule as course ratings).
 *   conference_session_question_votes  one upvote per attendee per question.
 *   conference_session_presenter_links the private web link of each course.
 *       Staff must be able to copy a link again later, so the token is stored
 *       as is; regenerating replaces it and the old link stops working at once.
 */
export const QUESTION_MAX = 280;

export async function ensureSessionQuestionTables(pool: Pick<Pool, "query">): Promise<void> {
  // Two route files may call this at the same moment at startup; the lock makes one wait.
  await pool.query(`
    SELECT pg_advisory_xact_lock(hashtext('session-question-tables'));
    CREATE TABLE IF NOT EXISTS conference_session_questions (
      id                  SERIAL PRIMARY KEY,
      conference_id       INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
      session_external_id TEXT NOT NULL,
      session_token       TEXT NOT NULL,
      body                TEXT NOT NULL,
      client_key          TEXT,
      hidden              BOOLEAN NOT NULL DEFAULT FALSE,
      hidden_by           TEXT,
      answered_at         TIMESTAMPTZ,
      created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS conference_session_questions_session_idx
      ON conference_session_questions (conference_id, session_external_id);
    CREATE UNIQUE INDEX IF NOT EXISTS conference_session_questions_client_key_uq
      ON conference_session_questions (conference_id, session_token, client_key) WHERE client_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS conference_session_question_votes (
      question_id   INTEGER NOT NULL REFERENCES conference_session_questions(id) ON DELETE CASCADE,
      session_token TEXT NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (question_id, session_token)
    );
    CREATE TABLE IF NOT EXISTS conference_session_presenter_links (
      conference_id       INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
      session_external_id TEXT NOT NULL,
      token               TEXT NOT NULL UNIQUE,
      created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (conference_id, session_external_id)
    );
  `);
}

/** 192 random bits: cannot be guessed. */
export function newPresenterToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function isPresenterToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{32}$/.test(value);
}

/** Open questions by upvotes then newest; answered ones after them, latest answered first. */
export const QUESTION_ORDER = `(q.answered_at IS NOT NULL), CASE WHEN q.answered_at IS NULL THEN votes.n ELSE 0 END DESC,
  q.answered_at DESC NULLS LAST, q.created_at DESC, q.id DESC`;

export const QUESTION_VOTES = `CROSS JOIN LATERAL (
  SELECT COUNT(*)::int AS n FROM conference_session_question_votes v WHERE v.question_id = q.id) votes`;

/** Presenter links are secrets: keep them out of the server log. */
export function redactPresenterLink(url: string | undefined): string | undefined {
  return url?.replace(/(\/api\/present\/)[^/]+/, "$1[private link]");
}
