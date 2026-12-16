import type { PoolClient } from "pg";
import {
  matchKey,
  matchText,
  nameKey,
  normalizeRegistrantRow,
  type ProvidedFields,
  type RegistrantInput,
} from "./registrants";

/*
 * Registration-list import plan (Release 2 spec 3.4). The same plan is used for
 * the preview and, recomputed inside the commit transaction, for the commit, so
 * the preview never promises something the commit does not do.
 *
 * Match rules: email first; otherwise first + last name + practice, but only
 * against someone whose stored email is empty or the same (so two different
 * people with the same name never merge because one list has emails).
 * Re-imports never change a badge code and never delete anyone.
 * For claimed people and anyone who used "Delete my details", contact fields
 * (email, phone, practice, city, state) belong to the attendee and are not
 * overwritten by an import.
 */

/** A whole registration file is previewed and saved in one request / one transaction. */
export const IMPORT_MAX_ROWS = 5000;

export interface ExistingRegistrant {
  id: number;
  first_name: string;
  last_name: string;
  credentials: string | null;
  practice: string | null;
  city: string | null;
  state: string | null;
  email: string | null;
  phone: string | null;
  attendee_type: string;
  claimed_at: Date | null;
  details_deleted_at: Date | null;
  voided_at: Date | null;
}

export type RowStatus = "new" | "update" | "unchanged" | "skipped" | "duplicate_in_file";

export interface RowPlan {
  index: number;
  status: RowStatus;
  matchKey?: string;
  error?: string;
  matchId?: number;
  changes?: string[];
  possibleDuplicateOf?: number[];
  /** Earlier rows in this upload (0-based indexes) with the same first + last name. */
  possibleDuplicateRows?: number[];
  /** For commit: the normalized row and which fields it carried. */
  row?: RegistrantInput;
  provided?: ProvidedFields;
  /** For duplicate_in_file: index of the earlier row in this batch it merges into. */
  mergesInto?: number;
}

export interface ImportPlan {
  rows: RowPlan[];
  counts: Record<RowStatus, number> & { total: number; possibleDuplicates: number };
}

const COLUMN: Record<keyof RegistrantInput, keyof ExistingRegistrant> = {
  firstName: "first_name",
  lastName: "last_name",
  credentials: "credentials",
  practice: "practice",
  city: "city",
  state: "state",
  email: "email",
  phone: "phone",
  attendeeType: "attendee_type",
};
const CONTACT_FIELDS = new Set<keyof RegistrantInput>(["email", "phone", "practice", "city", "state"]);

/** Fields this row would change on an existing person (respecting attendee-owned fields). */
export function changedFields(existing: ExistingRegistrant, row: RegistrantInput, provided: ProvidedFields): string[] {
  const attendeeOwned = existing.claimed_at !== null || existing.details_deleted_at !== null;
  const changes: string[] = [];
  for (const key of Object.keys(COLUMN) as Array<keyof RegistrantInput>) {
    if (!provided[key]) continue;
    if (attendeeOwned && CONTACT_FIELDS.has(key)) continue;
    const next = row[key];
    if (next === null || next === "") continue;
    const cur = existing[COLUMN[key]] as string | null;
    const same = key === "email" ? matchText(cur) === matchText(next) : (cur ?? "") === next;
    if (!same) changes.push(key);
  }
  return changes;
}

/** Applies a row's changes to an in-memory record (used for in-file duplicates). */
function applyChanges(target: ExistingRegistrant, row: RegistrantInput, changes: string[]): void {
  for (const key of changes as Array<keyof RegistrantInput>) {
    (target as unknown as Record<string, unknown>)[COLUMN[key]] = row[key];
  }
}

export function planImport(existing: ExistingRegistrant[], rawRows: unknown[]): ImportPlan {
  const byEmail = new Map<string, ExistingRegistrant>();
  const byNamePractice = new Map<string, ExistingRegistrant[]>();
  const byName = new Map<string, ExistingRegistrant[]>();
  const push = <T>(m: Map<string, T[]>, k: string, v: T) => m.set(k, [...(m.get(k) ?? []), v]);
  for (const e of existing) {
    if (e.email) byEmail.set(matchText(e.email), e);
    push(byNamePractice, matchKey({ ...rowFrom(e), email: null }), e);
    if (!e.voided_at) push(byName, nameKey(rowFrom(e)), e);
  }
  // Rows added earlier in this batch, keyed the same way, with negative ids.
  const pendingIndex = new Map<ExistingRegistrant, number>();

  const plans: RowPlan[] = rawRows.map((raw, index): RowPlan => {
    const n = normalizeRegistrantRow(raw);
    if (!n.ok) return { index, status: "skipped", error: n.error };
    const { row, provided } = n;
    const key = matchKey(row);

    let match: ExistingRegistrant | undefined;
    if (row.email) match = byEmail.get(matchText(row.email));
    if (!match) {
      const candidates = (byNamePractice.get(matchKey({ ...row, email: null })) ?? []).filter(
        (c) => !c.email || !row.email || matchText(c.email) === matchText(row.email),
      );
      if (candidates.length > 1) {
        return { index, status: "skipped", matchKey: key, error: "Matches more than one person with this name and practice; add an email to tell them apart" };
      }
      match = candidates[0];
    }

    if (match) {
      if (match.voided_at) {
        return { index, status: "skipped", matchKey: key, matchId: match.id, error: "This person was removed (voided). Restore them in the list first." };
      }
      const changes = changedFields(match, row, provided);
      const earlier = pendingIndex.get(match);
      if (earlier !== undefined) {
        applyChanges(match, row, changes);
        if (row.email) byEmail.set(matchText(row.email), match);
        return { index, status: "duplicate_in_file", matchKey: key, mergesInto: earlier, changes, row, provided };
      }
      if (changes.length === 0) return { index, status: "unchanged", matchKey: key, matchId: match.id };
      applyChanges(match, row, changes);
      if (row.email) byEmail.set(matchText(row.email), match);
      return { index, status: "update", matchKey: key, matchId: match.id, changes, row, provided };
    }

    const sameName = byName.get(nameKey(row)) ?? [];
    const possible = sameName.map((e) => e.id).filter((id) => id > 0);
    const possibleRows = sameName.filter((e) => e.id < 0).map((e) => -e.id - 1);
    const pseudo: ExistingRegistrant = {
      id: -(index + 1),
      first_name: row.firstName,
      last_name: row.lastName,
      credentials: row.credentials,
      practice: row.practice,
      city: row.city,
      state: row.state,
      email: row.email,
      phone: row.phone,
      attendee_type: row.attendeeType ?? "Attendee",
      claimed_at: null,
      details_deleted_at: null,
      voided_at: null,
    };
    pendingIndex.set(pseudo, index);
    if (row.email) byEmail.set(matchText(row.email), pseudo);
    push(byNamePractice, matchKey({ ...row, email: null }), pseudo);
    push(byName, nameKey(row), pseudo);
    return {
      index,
      status: "new",
      matchKey: key,
      row,
      provided,
      ...(possible.length ? { possibleDuplicateOf: possible } : {}),
      ...(possibleRows.length ? { possibleDuplicateRows: possibleRows } : {}),
    };
  });

  const counts = { total: plans.length, new: 0, update: 0, unchanged: 0, skipped: 0, duplicate_in_file: 0, possibleDuplicates: 0 };
  for (const p of plans) {
    counts[p.status]++;
    if (p.possibleDuplicateOf?.length || p.possibleDuplicateRows?.length) counts.possibleDuplicates++;
  }
  return { rows: plans, counts };
}

function rowFrom(e: ExistingRegistrant): RegistrantInput {
  return {
    firstName: e.first_name,
    lastName: e.last_name,
    credentials: e.credentials,
    practice: e.practice,
    city: e.city,
    state: e.state,
    email: e.email,
    phone: e.phone,
    attendeeType: e.attendee_type,
  };
}

export async function loadExisting(client: Pick<PoolClient, "query">, conferenceId: number): Promise<ExistingRegistrant[]> {
  const { rows } = await client.query(
    `SELECT id, first_name, last_name, credentials, practice, city, state, email, phone, attendee_type,
            claimed_at, details_deleted_at, voided_at
     FROM conference_registrants WHERE conference_id = $1 ORDER BY id`,
    [conferenceId],
  );
  return rows as ExistingRegistrant[];
}

/** Strips internal fields before a plan is sent to the dashboard. */
export function publicPlan(plan: ImportPlan) {
  return {
    counts: plan.counts,
    rows: plan.rows.map(({ row: _row, provided: _provided, ...rest }) => rest),
  };
}
