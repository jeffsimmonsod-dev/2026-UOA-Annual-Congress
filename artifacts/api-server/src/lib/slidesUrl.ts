/** Longest slides link accepted (characters). */
export const SLIDES_URL_MAX = 2000;

export type SlidesUrlResult = { ok: true; url: string | null } | { ok: false; error: string };

/**
 * Validates a session's slides link. Empty / null clears it. Only plain
 * http:// and https:// links are accepted, so a link like javascript:... or
 * file:... can never reach the phone app's "open slides" button.
 */
export function parseSlidesUrl(value: unknown): SlidesUrlResult {
  if (value === undefined || value === null) return { ok: true, url: null };
  if (typeof value !== "string") return { ok: false, error: "slidesUrl must be text or null" };
  const text = value.trim();
  if (!text) return { ok: true, url: null };
  const bad = { ok: false as const, error: "slidesUrl must be a web link starting with http:// or https://" };
  if (text.length > SLIDES_URL_MAX) return { ok: false, error: `slidesUrl must be at most ${SLIDES_URL_MAX} characters` };
  // No spaces or control characters inside a link.
  if (/[\s\u0000-\u001f\u007f]/.test(text)) return bad;
  if (!/^https?:\/\//i.test(text)) return bad;
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return bad;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return bad;
  if (!parsed.hostname) return bad;
  return { ok: true, url: text };
}
