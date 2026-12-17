/*
 * Badge QR codes and typed badge codes on the phone (Release 2 spec 3.3).
 * Mirrors artifacts/api-server/src/lib/badgeCode.ts; the server always
 * re-checks everything. Pure (no imports) so `node --test` can run it.
 *
 * - QR payload:  UOA1:<conferenceId>:<CODE>   (no personal data)
 * - Typed code:  8 characters from 23456789ABCDEFGHJKMNPQRSTUVWXYZ, shown as
 *                XXXX-XXXX; case, dashes and spaces are ignored.
 * - Booth codes (<prefix>:booth:... and <prefix>:boothcode:...) are NOT badge
 *   codes; they keep working in the exhibit hall scanner, unchanged.
 */

export const BADGE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const BADGE_CODE_LENGTH = 8;
const ALLOWED = new Set(BADGE_ALPHABET.split(""));

/**
 * A typed badge code in canonical form (8 symbols, upper case), or null.
 * Ignores case, spaces and dashes, like the server. Exhibitor access codes
 * use the same alphabet with length 10.
 */
export function normalizeCode(input: unknown, length: number = BADGE_CODE_LENGTH): string | null {
  if (typeof input !== "string" || input.length > 64) return null;
  const cleaned = input.toUpperCase().replace(/[\s-]+/g, "");
  if (cleaned.length !== length) return null;
  for (const ch of cleaned) if (!ALLOWED.has(ch)) return null;
  return cleaned;
}

/** Display form, as printed: XXXX-XXXX (badge) or XXXXX-XXXXX (exhibitor). */
export function formatCode(code: string): string {
  const half = Math.ceil(code.length / 2);
  return `${code.slice(0, half)}-${code.slice(half)}`;
}

export type ScannedCode =
  | { kind: "badge"; code: string; payload: string }
  | { kind: "wrong-event" }
  | { kind: "booth" }
  | { kind: "unknown" };

/**
 * What a scanned QR is. `boothPrefix` is the event's booth QR prefix
 * (conferenceConfig.qrBoothPrefix, e.g. "uoa2026").
 */
export function parseScannedCode(data: unknown, conferenceId: number, boothPrefix: string): ScannedCode {
  if (typeof data !== "string") return { kind: "unknown" };
  const text = data.trim();
  if (text.startsWith("UOA1:")) {
    const m = /^UOA1:([1-9]\d{0,8}):([^:\s]+)$/.exec(text);
    if (!m) return { kind: "unknown" };
    const code = normalizeCode(m[2]);
    if (!code) return { kind: "unknown" };
    if (Number(m[1]) !== conferenceId) return { kind: "wrong-event" };
    return { kind: "badge", code, payload: `UOA1:${conferenceId}:${code}` };
  }
  if (boothPrefix && (text.startsWith(`${boothPrefix}:booth:`) || text.startsWith(`${boothPrefix}:boothcode:`))) {
    return { kind: "booth" };
  }
  return { kind: "unknown" };
}

/** Plain message for a scan that isn't a badge of this event. */
export function scanProblemMessage(kind: Exclude<ScannedCode["kind"], "badge">): string {
  switch (kind) {
    case "booth":
      return "That's an exhibit hall booth code. Use \"Scan a booth code\" for your passport.";
    case "wrong-event":
      return "That badge is for a different event.";
    default:
      return "That isn't a UOA Congress badge QR code.";
  }
}
