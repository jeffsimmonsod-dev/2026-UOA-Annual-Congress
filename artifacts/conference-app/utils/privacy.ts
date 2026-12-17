/*
 * Privacy levels and the consent wording (Release 2 spec 5.1 and 5.4).
 * The wording below is copied from docs/RELEASE2_SPEC.md 5.4; the Full
 * profile sentence was decided by Jarf on Dec 16, 2026. A unit test compares
 * it with the spec file, so the two can't drift apart.
 *
 * The SERVER applies each person's level; the phone only ever receives the
 * fields that person allows. These helpers only decide how to show them.
 * Pure (no imports) so `node --test` can run it.
 */

export type PrivacyLevel = "hidden" | "name" | "full";

export const DEFAULT_PRIVACY_LEVEL: PrivacyLevel = "name";

export const CONSENT_HEADING = "Choose what other people can see.";

export const PRIVACY_OPTIONS: ReadonlyArray<{ level: PrivacyLevel; title: string; description: string }> = [
  { level: "hidden", title: "Hidden", description: "nobody can find or scan you." },
  {
    level: "name",
    title: "Name only (recommended)",
    description: "attendees and exhibitors who scan your badge see your name, practice and city.",
  },
  {
    level: "full",
    title: "Full profile",
    description:
      "also your email and phone. Choosing Full profile lets exhibitors whose badge you let them scan, or whose booth you visit, follow up with you by email or phone.",
  },
];

/** The closing paragraph of the consent screen (spec 5.4). */
export const CONSENT_FOOTER =
  "Exhibitors who scan you get a copy of what you share at that moment. You can change this any time. You can see who scanned you under 'People who scanned me'.";

/** Spec 5.5: one sentence about copies already made. */
export const CONSENT_COPIES_NOTE =
  "Changing to Hidden later does not erase copies already captured by exhibitors or saved on someone's phone.";

export function isPrivacyLevel(value: unknown): value is PrivacyLevel {
  return value === "hidden" || value === "name" || value === "full";
}

/** Short description of a level for "My QR" and the badge sheet. */
export function levelInWords(level: PrivacyLevel): string {
  switch (level) {
    case "hidden":
      return "Hidden: nobody can find or scan you";
    case "full":
      return "Full profile: name, practice, city, email and phone";
    default:
      return "Name only: name, practice and city";
  }
}

/** A person's card as the server sends it (spec 5.1). Hidden people send only { sharing: false }. */
export type SharedCard =
  | { sharing: false }
  | {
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

export const NOT_SHARING_MESSAGE = "This person is not sharing their details.";

export interface CardLines {
  sharing: boolean;
  title: string;
  lines: string[];
  email: string | null;
  phone: string | null;
}

const clean = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * What to show for a card. Email and phone appear only for a Full profile,
 * even if a field were present for another level (defence in depth; the
 * server never sends them).
 */
export function cardLines(card: SharedCard): CardLines {
  if (!card.sharing) return { sharing: false, title: NOT_SHARING_MESSAGE, lines: [], email: null, phone: null };
  const name = [clean(card.firstName), clean(card.lastName)].filter(Boolean).join(" ");
  const credentials = clean(card.credentials);
  const title = credentials ? `${name}, ${credentials}` : name;
  const lines = [clean(card.practice), clean(card.city)].filter((v): v is string => v !== null);
  const full = card.level === "full";
  return {
    sharing: true,
    title: title || "Attendee",
    lines,
    email: full ? clean(card.email) : null,
    phone: full ? clean(card.phone) : null,
  };
}
