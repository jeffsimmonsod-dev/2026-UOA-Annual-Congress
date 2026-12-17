import crypto from "crypto";

/*
 * Badge and exhibitor access codes (Release 2 spec 3.3 and 6.1).
 *
 * Alphabet has no look-alike characters (no 0/O, 1/I/L): 31 symbols.
 * Codes come from a cryptographic random source; never from a name, email or
 * row number. 8 characters = 31^8 = 852,891,037,441, about 853 billion combinations.
 */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const BADGE_CODE_LENGTH = 8;
export const EXHIBITOR_CODE_LENGTH = 10;

/** Random code of `length` characters from CODE_ALPHABET (no dashes). */
export function generateCode(length: number = BADGE_CODE_LENGTH): string {
  let out = "";
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return out;
}

/** Display form: XXXX-XXXX (badge) or XXXXX-XXXXX (exhibitor). */
export function formatCode(code: string): string {
  const half = Math.ceil(code.length / 2);
  return `${code.slice(0, half)}-${code.slice(half)}`;
}

/**
 * Normalizes typed input: case-insensitive, ignores dashes and spaces.
 * Returns null unless the result is exactly `length` alphabet characters.
 */
export function normalizeCode(input: unknown, length: number = BADGE_CODE_LENGTH): string | null {
  if (typeof input !== "string" || input.length > 64) return null;
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== length) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** QR payload printed on badges and shown as "My QR". No personal data. */
export function badgePayload(conferenceId: number, code: string): string {
  return `UOA1:${conferenceId}:${code}`;
}

/**
 * Parses a scanned badge QR payload or a typed code.
 * - "UOA1:<conferenceId>:<CODE>" -> { conferenceId, code }
 * - a bare typed code -> { conferenceId: null, code }
 * Anything else (booth codes "uoa2026:boothcode:...", URLs, junk) -> null.
 */
export function parseBadgeInput(input: unknown): { conferenceId: number | null; code: string } | null {
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (text.startsWith("UOA1:")) {
    const m = /^UOA1:([1-9]\d{0,8}):([^:\s]+)$/.exec(text);
    if (!m) return null;
    const code = normalizeCode(m[2]);
    return code ? { conferenceId: Number(m[1]), code } : null;
  }
  if (text.includes(":")) return null;
  const code = normalizeCode(text);
  return code ? { conferenceId: null, code } : null;
}
