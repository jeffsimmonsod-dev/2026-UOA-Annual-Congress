import type { Request, Response } from "express";
import { pool } from "./db";
import { issueSignedToken, verifySignedToken } from "./signedToken";
import { getVoteTokenSecret } from "./serverSecret";
import { ensureRegistrantTables } from "./registrantTables";

/*
 * Signed attendee session token (Release 2 spec 3.6).
 *
 * Issued when a badge is claimed: `v1.<session id>.<hmac>`, signed with the
 * same server secret as voting tokens but a different, conference-bound
 * purpose, so a voting token is never accepted here (and the other way round).
 * The session id is stored in conference_registrants.claim_session_id; Release
 * claim, Issue new code and Void clear it, so the old phone stops working on
 * its next request. Header: X-Attendee-Token.
 */

export function attendeePurpose(conferenceId: number): string {
  return `attendee-session:${conferenceId}`;
}

export async function issueAttendeeSession(conferenceId: number): Promise<{ token: string; sessionId: string }> {
  const secret = await getVoteTokenSecret();
  const { token, id } = issueSignedToken(secret, attendeePurpose(conferenceId));
  return { token, sessionId: id };
}

export interface AttendeeRow {
  id: number;
  conference_id: number;
  badge_code: string;
  first_name: string;
  last_name: string;
  credentials: string | null;
  practice: string | null;
  city: string | null;
  state: string | null;
  email: string | null;
  phone: string | null;
  attendee_type: string;
  privacy_level: string;
  privacy_confirmed_at: Date | null;
  claimed_at: Date | null;
}

function headerToken(req: Request): string | null {
  const raw = req.headers["x-attendee-token"];
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === "string" ? v.trim() : null;
}

/**
 * Returns the claimed, non-voided registrant for this request's session, or
 * sends 401 and returns null. Checked against the database on every call, so a
 * released or re-issued badge loses access immediately.
 */
export async function requireAttendee(req: Request, res: Response): Promise<AttendeeRow | null> {
  const secret = await getVoteTokenSecret();
  const sessionId = verifySignedToken(secret, attendeePurpose(req.conferenceId), headerToken(req));
  if (!sessionId) {
    res.status(401).json({ error: "Please claim your badge first.", code: "no_attendee_session" });
    return null;
  }
  await ensureRegistrantTables();
  const { rows } = await pool.query(
    `SELECT id, conference_id, badge_code, first_name, last_name, credentials, practice, city, state,
            email, phone, attendee_type, privacy_level, privacy_confirmed_at, claimed_at
     FROM conference_registrants
     WHERE conference_id = $1 AND claim_session_id = $2 AND voided_at IS NULL AND claimed_at IS NOT NULL`,
    [req.conferenceId, sessionId],
  );
  if (!rows[0]) {
    res.status(401).json({
      error: "This phone is no longer linked to your badge. Claim your badge again, or ask the registration desk.",
      code: "attendee_session_revoked",
    });
    return null;
  }
  return rows[0] as AttendeeRow;
}
