/*
 * Pure helpers for Release 2 registrants (badge identity). No database here,
 * so everything is unit-testable.
 */

export type PrivacyLevel = "hidden" | "name" | "full";
export const PRIVACY_LEVELS: readonly PrivacyLevel[] = ["hidden", "name", "full"];

export function isPrivacyLevel(v: unknown): v is PrivacyLevel {
  return typeof v === "string" && (PRIVACY_LEVELS as readonly string[]).includes(v);
}

/** Field limits (characters). */
const MAX = { name: 100, credentials: 40, practice: 200, city: 100, state: 40, email: 254, phone: 40, type: 40 };

export const DEFAULT_ATTENDEE_TYPE = "Attendee";

/** A registrant row as accepted from an import or the admin "Add person" form. */
export interface RegistrantInput {
  firstName: string;
  lastName: string;
  credentials: string | null;
  practice: string | null;
  city: string | null;
  state: string | null;
  email: string | null;
  phone: string | null;
  attendeeType: string | null;
}

/** Which optional fields the row actually carried (a missing column is left alone on update). */
export type ProvidedFields = Partial<Record<keyof RegistrantInput, true>>;

function clean(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" && typeof v !== "number") return null;
  // Collapse whitespace and drop control characters; keep accents and punctuation.
  const s = String(v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return s || null;
}

const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

/**
 * Validates and normalizes one incoming row. Only a name is required: either
 * firstName/lastName, or fullName (split on the last space: "Mary Ann Smith"
 * -> "Mary Ann" + "Smith"). Unknown keys are ignored.
 */
export function normalizeRegistrantRow(raw: unknown):
  | { ok: true; row: RegistrantInput; provided: ProvidedFields }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Row must be an object" };
  const r = raw as Record<string, unknown>;
  let firstName = clean(r["firstName"]);
  let lastName = clean(r["lastName"]);
  const fullName = clean(r["fullName"]);
  if (!firstName && !lastName && fullName) {
    const i = fullName.lastIndexOf(" ");
    if (i > 0) {
      firstName = fullName.slice(0, i).trim();
      lastName = fullName.slice(i + 1).trim();
    } else {
      firstName = fullName;
    }
  }
  if (!firstName && !lastName) return { ok: false, error: "No name" };

  const provided: ProvidedFields = {};
  const field = (key: keyof RegistrantInput, src: string, max: number): string | null | { error: string } => {
    if (!Object.prototype.hasOwnProperty.call(r, src)) return null;
    const v = clean(r[src]);
    if (v === null) return null; // empty cell: treated as "not given", never wipes a stored value
    if (v.length > max) return { error: `${src} is longer than ${max} characters` };
    provided[key] = true;
    return v;
  };
  const out: Partial<Record<keyof RegistrantInput, string | null>> = {};
  const specs: Array<[keyof RegistrantInput, string, number]> = [
    ["credentials", "credentials", MAX.credentials],
    ["practice", "practice", MAX.practice],
    ["city", "city", MAX.city],
    ["state", "state", MAX.state],
    ["email", "email", MAX.email],
    ["phone", "phone", MAX.phone],
    ["attendeeType", "attendeeType", MAX.type],
  ];
  for (const [key, src, max] of specs) {
    const v = field(key, src, max);
    if (v && typeof v === "object") return { ok: false, error: v.error };
    out[key] = v as string | null;
  }
  if ((firstName ?? "").length > MAX.name || (lastName ?? "").length > MAX.name) {
    return { ok: false, error: `Name is longer than ${MAX.name} characters` };
  }
  if (out.email) {
    out.email = out.email.toLowerCase();
    if (!EMAIL_RE.test(out.email)) return { ok: false, error: "Email does not look like an email address" };
  }
  if (out.phone && !/^[0-9+().\-\s xXext]{7,40}$/.test(out.phone)) {
    return { ok: false, error: "Phone has characters a phone number cannot have" };
  }
  provided.firstName = true;
  provided.lastName = true;
  return {
    ok: true,
    provided,
    row: {
      firstName: firstName ?? "",
      lastName: lastName ?? "",
      credentials: out.credentials ?? null,
      practice: out.practice ?? null,
      city: out.city ?? null,
      state: out.state ?? null,
      email: out.email ?? null,
      phone: out.phone ?? null,
      attendeeType: out.attendeeType ?? null,
    },
  };
}

/** Lowercase, accents kept, single spaces. Used for matching only. */
export function matchText(s: string | null | undefined): string {
  return (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * The key a re-import matches on (spec 3.4): email if present, else
 * first + last name + practice. The dashboard uses these keys to spot the
 * same person twice in one file.
 */
export function matchKey(row: Pick<RegistrantInput, "firstName" | "lastName" | "practice" | "email">): string {
  if (row.email) return `e:${matchText(row.email)}`;
  return `n:${matchText(row.firstName)}|${matchText(row.lastName)}|${matchText(row.practice)}`;
}

/** Name-only key for "possible duplicate" warnings. */
export function nameKey(row: Pick<RegistrantInput, "firstName" | "lastName">): string {
  return `${matchText(row.firstName)}|${matchText(row.lastName)}`;
}

/** Stored registrant columns the privacy filter reads. */
export interface RegistrantRecord {
  first_name: string;
  last_name: string;
  credentials: string | null;
  practice: string | null;
  city: string | null;
  email: string | null;
  phone: string | null;
  privacy_level: string;
}

/** What another attendee or an exhibitor may see (spec 5.1). */
export type SharedCard =
  | { sharing: false }
  | {
      sharing: true;
      level: "name" | "full";
      firstName: string;
      lastName: string;
      credentials: string | null;
      practice: string | null;
      city: string | null;
      email?: string | null;
      phone?: string | null;
    };

/**
 * Builds the card for someone else to see, from the stored level only.
 * Hidden (or an unknown level) shares nothing. Name only never includes email
 * or phone. Field lists are built here, so a request cannot ask for more.
 */
export function sharedCard(r: RegistrantRecord): SharedCard {
  const level = r.privacy_level;
  if (level !== "name" && level !== "full") return { sharing: false };
  const base = {
    sharing: true as const,
    level: level as "name" | "full",
    firstName: r.first_name,
    lastName: r.last_name,
    credentials: r.credentials,
    practice: r.practice,
    city: r.city,
  };
  if (level === "full") return { ...base, email: r.email, phone: r.phone };
  return base;
}
