import crypto from "crypto";
import type { Request, Response } from "express";
import { pool } from "./db";
import { issueSignedToken, verifySignedToken } from "./signedToken";
import { getVoteTokenSecret } from "./serverSecret";
import { ensureRegistrantTables } from "./registrantTables";
import { exhibitorExportOpen } from "./retentionSchedule";

/*
 * Exhibitor accounts, sessions and leads (Release 2 spec section 6).
 *
 * - Access codes (10 characters, safe alphabet) are shown to staff once and
 *   stored only as an HMAC (keyed with the server secret), never in plain text.
 * - A sign-in creates a row in conference_exhibitor_sessions and a signed
 *   token (purpose exhibitor-session:<conference>, header X-Exhibitor-Token).
 *   Every call re-checks the row: expired (4 days), revoked, disabled account
 *   or regenerated code -> 401. Exhibitors never use the admin PIN.
 * - Every lead query filters on the exhibitor id taken from the session row,
 *   never from the request.
 */

export const EXHIBITOR_SESSION_DAYS = 4;

let ensured: Promise<void> | null = null;

export function ensureExhibitorTables(): Promise<void> {
  if (ensured) return ensured;
  ensured = (async () => {
    await ensureRegistrantTables();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conference_exhibitors (
        id                    SERIAL PRIMARY KEY,
        conference_id         INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
        company_name          TEXT NOT NULL,
        booth_id              INTEGER,
        contact_email         TEXT,
        code_hash             TEXT NOT NULL,
        code_hint             TEXT NOT NULL,
        code_generation       INTEGER NOT NULL DEFAULT 1,
        agreement_version     TEXT,
        agreement_accepted_at TIMESTAMPTZ,
        disabled_at           TIMESTAMPTZ,
        created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (code_hash)
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conference_exhibitor_sessions (
        id              TEXT PRIMARY KEY,
        conference_id   INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
        exhibitor_id    INTEGER NOT NULL REFERENCES conference_exhibitors(id) ON DELETE CASCADE,
        code_generation INTEGER NOT NULL,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at      TIMESTAMPTZ NOT NULL,
        revoked_at      TIMESTAMPTZ
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conference_exhibitor_leads (
        id                    SERIAL PRIMARY KEY,
        conference_id         INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
        exhibitor_id          INTEGER NOT NULL REFERENCES conference_exhibitors(id) ON DELETE CASCADE,
        registrant_id         INTEGER NOT NULL REFERENCES conference_registrants(id) ON DELETE CASCADE,
        first_name            TEXT NOT NULL,
        last_name             TEXT NOT NULL,
        credentials           TEXT,
        practice              TEXT,
        city                  TEXT,
        email                 TEXT,
        phone                 TEXT,
        privacy_level_at_scan TEXT NOT NULL CHECK (privacy_level_at_scan IN ('name', 'full')),
        note                  TEXT,
        rating                TEXT CHECK (rating IN ('hot', 'warm', 'cold')),
        scanned_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (exhibitor_id, registrant_id)
      )
    `);
  })();
  ensured.catch(() => {
    ensured = null;
  });
  return ensured;
}

export function exhibitorPurpose(conferenceId: number): string {
  return `exhibitor-session:${conferenceId}`;
}

/** HMAC of a normalized access code; the plain code is never stored. */
export async function hashAccessCode(conferenceId: number, code: string): Promise<string> {
  const secret = await getVoteTokenSecret();
  return crypto.createHmac("sha256", secret).update(`exhibitor-code:${conferenceId}:${code}`).digest("base64url");
}

export async function issueExhibitorSession(conferenceId: number, exhibitorId: number, generation: number) {
  const secret = await getVoteTokenSecret();
  const { token, id } = issueSignedToken(secret, exhibitorPurpose(conferenceId));
  await pool.query(
    `INSERT INTO conference_exhibitor_sessions (id, conference_id, exhibitor_id, code_generation, expires_at)
     VALUES ($1, $2, $3, $4, NOW() + ($5 || ' days')::interval)`,
    [id, conferenceId, exhibitorId, generation, String(EXHIBITOR_SESSION_DAYS)],
  );
  return token;
}

export interface ExhibitorSession {
  sessionId: string;
  exhibitorId: number;
  companyName: string;
  agreementVersion: string | null;
  agreementAcceptedAt: Date | null;
}

function headerToken(req: Request): string | null {
  const raw = req.headers["x-exhibitor-token"];
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === "string" ? v.trim() : null;
}

/** Valid, unexpired, unrevoked session of an enabled exhibitor whose code was not regenerated; else 401. */
export async function requireExhibitor(req: Request, res: Response): Promise<ExhibitorSession | null> {
  const secret = await getVoteTokenSecret();
  const sessionId = verifySignedToken(secret, exhibitorPurpose(req.conferenceId), headerToken(req));
  const fail = () => {
    res.status(401).json({ error: "Please sign in with your exhibitor access code.", code: "exhibitor_session_invalid" });
    return null;
  };
  if (!sessionId) return fail();
  await ensureExhibitorTables();
  const { rows } = await pool.query(
    `SELECT s.id, e.id AS exhibitor_id, e.company_name, e.agreement_version, e.agreement_accepted_at
     FROM conference_exhibitor_sessions s
     JOIN conference_exhibitors e ON e.id = s.exhibitor_id
     WHERE s.id = $1 AND s.conference_id = $2 AND e.conference_id = $2
       AND s.revoked_at IS NULL AND s.expires_at > NOW()
       AND e.disabled_at IS NULL AND s.code_generation = e.code_generation`,
    [sessionId, req.conferenceId],
  );
  if (!rows[0]) return fail();
  if (!exhibitorExportOpen(req.conferenceId)) {
    res.status(403).json({ error: "Exhibitor access for this event has ended.", code: "exhibitor_access_closed" });
    return null;
  }
  return {
    sessionId: rows[0].id,
    exhibitorId: rows[0].exhibitor_id,
    companyName: rows[0].company_name,
    agreementVersion: rows[0].agreement_version,
    agreementAcceptedAt: rows[0].agreement_accepted_at,
  };
}
