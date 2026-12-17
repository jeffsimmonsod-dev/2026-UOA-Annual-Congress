import crypto from "crypto";
import { verifySignedToken } from "./signedToken";
import { getVoteTokenSecret } from "./serverSecret";

/*
 * Shared pieces of the server-signed device token that the app gets from
 * POST /api/voting/device. Voting uses it for "one vote per token"; course
 * ratings use the same token so a rater can no longer be made up by sending
 * any random string.
 *
 * The token format, secret and purpose string must stay exactly as they are:
 * tokens already stored in phones are only valid while all three match.
 */

/** Purpose string mixed into the token signature; binds a token to one conference. */
export function tokenPurpose(conferenceId: number): string {
  return `vote-device:${conferenceId}`;
}

/** Returns the token's id if it is a valid token for this conference, otherwise null. */
export async function verifyDeviceToken(conferenceId: number, token: unknown): Promise<string | null> {
  const secret = await getVoteTokenSecret();
  return verifySignedToken(secret, tokenPurpose(conferenceId), token);
}

/**
 * Key that identifies a rater in conference_session_ratings.
 *
 * Secret-ballot safety: congress_votes stores the token id ("t:<id>"). Ratings
 * must never store that id (or anything that can be matched to it without the
 * server secret), otherwise a person's ratings could be linked to their ballot.
 * So ratings store a one-way HMAC of the id instead.
 */
export function raterKeyFromTokenId(secret: string | Buffer, conferenceId: number, tokenId: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`rating-rater:${conferenceId}:${tokenId}`)
    .digest("base64url");
}

/** Verifies the token and returns the derived rater key, or null if the token is invalid. */
export async function raterKeyFromToken(conferenceId: number, token: unknown): Promise<string | null> {
  const secret = await getVoteTokenSecret();
  const id = verifySignedToken(secret, tokenPurpose(conferenceId), token);
  return id ? raterKeyFromTokenId(secret, conferenceId, id) : null;
}
