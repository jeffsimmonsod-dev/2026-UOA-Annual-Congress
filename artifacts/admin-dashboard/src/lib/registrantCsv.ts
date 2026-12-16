/*
 * Registration-list CSV for the Badges tab (Release 2 spec 3.4). Pure code, no
 * React, so it is unit-tested with node --test.
 *
 * - Full CSV rules: quoted cells with commas, doubled quotes and line breaks,
 *   Excel's BOM, CRLF or LF, ragged rows (missing cells are blank).
 * - Columns are matched by common names; staff can change any mapping.
 * - Only a name is required (first + last, or one "full name" column).
 *   Every other column is optional and may be missing from the file.
 * - Values are sent as typed. A cell like "=cmd" is stored as plain text;
 *   every CSV the system makes neutralizes it.
 */

export type RegistrantField =
  | "firstName" | "lastName" | "fullName" | "email" | "phone" | "practice"
  | "city" | "state" | "credentials" | "attendeeType";

export const FIELD_LABELS: Record<RegistrantField, string> = {
  firstName: "First name",
  lastName: "Last name",
  fullName: "Full name (one column)",
  email: "Email",
  phone: "Phone",
  practice: "Practice / company",
  city: "City",
  state: "State",
  credentials: "Credentials (OD, DO...)",
  attendeeType: "Registration type",
};

const SYNONYMS: Record<RegistrantField, string[]> = {
  firstName: ["first name", "firstname", "first", "given name", "fname", "preferred name"],
  lastName: ["last name", "lastname", "last", "surname", "family name", "lname"],
  fullName: ["full name", "fullname", "name", "attendee name", "registrant name", "attendee"],
  email: ["email", "e-mail", "email address", "e-mail address", "attendee email"],
  phone: ["phone", "phone number", "mobile", "cell", "cell phone", "mobile phone", "telephone"],
  practice: ["practice", "company", "organization", "organisation", "practice name", "employer", "business", "clinic", "office"],
  city: ["city", "town", "practice city"],
  state: ["state", "st", "province", "practice state"],
  credentials: ["credentials", "credential", "degree", "degrees", "suffix", "designation", "title"],
  attendeeType: ["type", "registration type", "attendee type", "reg type", "category", "registrant type", "badge type", "ticket type"],
};

export const MAX_ROWS = 5000;

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

const norm = (s: string) => s.toLowerCase().replace(/[_\-.:#*()]/g, " ").replace(/\s+/g, " ").trim();

/** Parses CSV text. Returns an error message in plain words when it cannot be used. */
export function parseCsv(text: string): { ok: true; csv: ParsedCsv } | { ok: false; error: string } {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const records: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell.trim() === "") { quoted = true; cell = ""; }
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      records.push(row); row = [];
    } else cell += ch;
  }
  if (quoted) return { ok: false, error: "The file has a quote (\") that is never closed. Open it in Excel and save it again as CSV." };
  if (cell !== "" || row.length) { row.push(cell); records.push(row); }
  const nonEmpty = records.filter((r) => r.some((c) => c.trim() !== ""));
  if (nonEmpty.length === 0) return { ok: false, error: "The file is empty." };
  const headers = nonEmpty[0].map((h) => h.trim());
  if (!headers.some((h) => h !== "")) return { ok: false, error: "The first row must be column names (for example First name, Last name, Email)." };
  const rows = nonEmpty.slice(1).map((r) => headers.map((_, i) => (r[i] ?? "").trim()));
  if (rows.length === 0) return { ok: false, error: "The file has column names but no people." };
  if (rows.length > MAX_ROWS) return { ok: false, error: `The file has ${rows.length} rows; the most we take at once is ${MAX_ROWS}. Split it into smaller files.` };
  const looksLikeData = headers.filter((h) => h.includes("@") || /^\d[\d\s()+.-]{6,}$/.test(h)).length;
  if (looksLikeData > 0 && autoMap(headers).filter(Boolean).length === 0) {
    return { ok: false, error: "The first row looks like a person, not column names. Add a header row (First name, Last name, Email...)." };
  }
  return { ok: true, csv: { headers, rows } };
}

/** Best guess for each column (null = ignore). Each field is used at most once. */
export function autoMap(headers: string[]): Array<RegistrantField | null> {
  const used = new Set<RegistrantField>();
  const out: Array<RegistrantField | null> = headers.map(() => null);
  // Exact synonym matches first, then "contains" matches.
  for (const pass of ["exact", "contains"] as const) {
    headers.forEach((h, i) => {
      if (out[i]) return;
      const n = norm(h);
      if (!n) return;
      for (const field of Object.keys(SYNONYMS) as RegistrantField[]) {
        if (used.has(field)) continue;
        const hit = SYNONYMS[field].some((s) => (pass === "exact" ? n === s : s.length > 3 && n.includes(s)));
        if (hit) { out[i] = field; used.add(field); return; }
      }
    });
  }
  // A lone "name" column only counts as full name when there are no first/last columns.
  if (used.has("fullName") && (used.has("firstName") || used.has("lastName"))) {
    out[out.indexOf("fullName")] = null;
  }
  return out;
}

export function mappingProblem(mapping: Array<RegistrantField | null>): string | null {
  const fields = mapping.filter(Boolean) as RegistrantField[];
  const dupes = fields.filter((f, i) => fields.indexOf(f) !== i);
  if (dupes.length) return `"${FIELD_LABELS[dupes[0]]}" is chosen for two columns. Pick it for one column only.`;
  if (!fields.includes("firstName") && !fields.includes("lastName") && !fields.includes("fullName")) {
    return "Choose which column has the names (First name and Last name, or Full name).";
  }
  return null;
}

/** Turns the file into rows for the server. Blank cells are left out (they never wipe stored values). */
export function toImportRows(csv: ParsedCsv, mapping: Array<RegistrantField | null>): Array<Partial<Record<RegistrantField, string>>> {
  return csv.rows.map((cells) => {
    const row: Partial<Record<RegistrantField, string>> = {};
    mapping.forEach((field, i) => {
      if (field && cells[i] !== undefined && cells[i] !== "") row[field] = cells[i];
    });
    return row;
  });
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
