/*
 * "My People" (Release 2 spec 4.4 and 5.5): snapshots of cards this person
 * chose to save, kept on this phone only. Pure helpers (no imports) so
 * `node --test` can run them; storage is in services/myPeople.ts.
 */

/** Only what was shown at that moment (a Hidden person can't be saved). */
export interface SavedPerson {
  key: string;
  savedAt: number;
  firstName: string;
  lastName: string;
  credentials: string | null;
  practice: string | null;
  city: string | null;
  email: string | null;
  phone: string | null;
  level: "name" | "full";
}

type SharingCard = {
  sharing: true;
  level: "name" | "full";
  firstName: string;
  lastName: string;
  credentials?: string | null;
  practice?: string | null;
  city?: string | null;
  email?: string | null;
  phone?: string | null;
};

const norm = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Same person = same name and practice (the card has no id when scanned). */
export function personKey(card: { firstName: string; lastName: string; practice?: string | null }): string {
  return [card.firstName, card.lastName, card.practice ?? ""].map((v) => norm(v).toLowerCase()).join("|");
}

/** Snapshot of exactly what the card showed. Email/phone only for a Full profile. */
export function snapshot(card: SharingCard, now: number): SavedPerson {
  const full = card.level === "full";
  return {
    key: personKey(card),
    savedAt: now,
    firstName: norm(card.firstName),
    lastName: norm(card.lastName),
    credentials: norm(card.credentials) || null,
    practice: norm(card.practice) || null,
    city: norm(card.city) || null,
    email: full ? norm(card.email) || null : null,
    phone: full ? norm(card.phone) || null : null,
    level: card.level,
  };
}

/** Adds or replaces (same person), newest first. */
export function upsertPerson(list: readonly SavedPerson[], person: SavedPerson): SavedPerson[] {
  return [person, ...list.filter((p) => p.key !== person.key)];
}

export function removePerson(list: readonly SavedPerson[], key: string): SavedPerson[] {
  return list.filter((p) => p.key !== key);
}

/** Text for the share sheet (only the fields that were shared). */
export function shareText(p: SavedPerson): string {
  const name = [p.firstName, p.lastName].filter(Boolean).join(" ") + (p.credentials ? `, ${p.credentials}` : "");
  return [name, p.practice, p.city, p.email, p.phone].filter(Boolean).join("\n");
}
