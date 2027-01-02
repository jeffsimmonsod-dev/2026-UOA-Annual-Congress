/*
 * Small word check for course questions. Community posts rely on reports and
 * hiding after the fact; questions can be on a projector seconds after they are
 * sent, so clearly abusive words are refused up front as well.
 *
 * Whole words only, and only words with no clinical or everyday meaning, so a
 * normal question is never refused. Everything else is handled the same way as
 * in Community: Report, Hide, Restrict.
 */
const STEMS = [
  "fuck\\w*", "motherfuck\\w*", "shit", "shits", "shitty", "bullshit", "bitch", "bitches", "asshole\\w*",
  "cunt\\w*", "whore\\w*", "slut\\w*", "dickhead\\w*", "jackass\\w*", "wank\\w*", "bastard\\w*",
  "nigger\\w*", "nigga\\w*", "faggot\\w*", "fag", "fags", "retard", "retards", "retarded", "kike\\w*",
  "wetback\\w*", "tranny", "trannies",
];
const BLOCKED = new RegExp(`(^|[^\\p{L}\\p{N}])(${STEMS.join("|")})(?=$|[^\\p{L}\\p{N}])`, "iu");
const LOOKALIKES: Record<string, string> = { "@": "a", "4": "a", "3": "e", "1": "i", "!": "i", "0": "o", $: "s", "5": "s" };

export function hasBlockedWord(text: string): boolean {
  const plain = text.normalize("NFKD").replace(/\p{M}/gu, "");
  if (BLOCKED.test(plain)) return true;
  // "sh1t", "a$$hole": only words that mix letters with look-alike characters.
  const unmasked = plain.replace(/\S+/g, (word) =>
    /\p{L}/u.test(word) ? word.replace(/[@431!0$5](?=.*\p{L})/gu, (c) => LOOKALIKES[c] ?? c) : word);
  return BLOCKED.test(unmasked);
}
