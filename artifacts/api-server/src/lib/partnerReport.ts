import type { Pool } from "pg";

/*
 * Sponsor and exhibitor report (app 2.4.0).
 *
 * One company can be in three lists: conference_sponsors (the sponsor page),
 * congress_booths (exhibit hall passport) and conference_exhibitors (lead
 * scanning accounts). The report shows one row per company. Records are joined
 * by company name, and by the booth set on the exhibitor account; staff can join
 * or separate records by hand when names differ ("VSP" / "VSP Vision").
 *
 * Counting is anonymous: conference_partner_stats holds a daily total per record
 * and nothing about who looked.
 */
export type StatMetric = "view" | "link";

export async function ensurePartnerTables(pool: Pick<Pool, "query">): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS conference_partner_stats (
      conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
      record_key    TEXT NOT NULL,
      metric        TEXT NOT NULL CHECK (metric IN ('view', 'link')),
      day           DATE NOT NULL,
      count         INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (conference_id, record_key, metric, day)
    );
    CREATE TABLE IF NOT EXISTS conference_partner_links (
      conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
      record_key    TEXT NOT NULL,
      joined_to     TEXT NOT NULL,
      PRIMARY KEY (conference_id, record_key)
    );
  `);
}

const COMPANY_ENDINGS = new Set(["inc", "incorporated", "llc", "ltd", "corp", "corporation", "co", "company"]);

/** "Bausch + Lomb" and "Bausch+Lomb, Inc." -> "bausch lomb". */
export function companyKey(name: string): string {
  const words = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").replace(/\band\b/g, " ")
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  while (words.length > 1 && COMPANY_ENDINGS.has(words[words.length - 1]!)) words.pop();
  return words.join(" ");
}

/** Booth numbers compare without leading zeros ("098" = "98"). */
export function boothNumberKey(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/^0+(?=.)/, "");
}

export interface SponsorRow { id: string; name: string; tier: string }
export interface BoothRow { id: number; company: string; boothNumber: string | null }
export interface ExhibitorRow { id: number; name: string; boothId: number | null }
export interface PartnerRecord { key: string; kind: "sponsor" | "booth" | "exhibitor"; name: string; detail: string | null; joinedByHand: boolean }
export interface PartnerGroup { key: string; name: string; tier: string | null; records: PartnerRecord[] }

const firstWord = (name: string) => companyKey(name).replace(/^the /, "").split(" ")[0] ?? "";

/**
 * The booth an exhibitor account points to. Staff may have typed the booth's
 * record id or its printed number, which can be two different companies, so the
 * names must also start alike ("VSP Vision", "VSP"). Otherwise nothing is joined:
 * a report must never show one company another company's numbers.
 */
function boothOf(exhibitor: ExhibitorRow, booths: BoothRow[]): BoothRow | undefined {
  if (exhibitor.boothId === null) return undefined;
  const named = booths.filter((b) => (b.id === exhibitor.boothId || boothNumberKey(b.boothNumber) === String(exhibitor.boothId))
    && firstWord(b.company) === firstWord(exhibitor.name));
  return named.length === 1 ? named[0] : undefined;
}

export function groupPartners(
  sponsors: SponsorRow[], booths: BoothRow[], exhibitors: ExhibitorRow[], links: { key: string; joinedTo: string }[],
): PartnerGroup[] {
  const records: (PartnerRecord & { tier: string | null })[] = [
    ...sponsors.map((s) => ({ key: `sponsor:${s.id}`, kind: "sponsor" as const, name: s.name, detail: s.tier, tier: s.tier, joinedByHand: false })),
    ...booths.map((b) => ({ key: `booth:${b.id}`, kind: "booth" as const, name: b.company, detail: b.boothNumber, tier: null, joinedByHand: false })),
    ...exhibitors.map((e) => ({ key: `exhibitor:${e.id}`, kind: "exhibitor" as const, name: e.name, detail: null, tier: null, joinedByHand: false })),
  ];
  const parent = new Map<string, string>();
  const byName = new Map<string, string>();
  const rootOf = (key: string): string => {
    const seen = new Set<string>();
    let at = key;
    while (parent.has(at) && !seen.has(at)) { seen.add(at); at = parent.get(at)!; }
    // A loop (A joined to B, B to A): the same member is chosen from every side.
    if (!seen.has(at)) return at;
    const loop = [at];
    for (let next = parent.get(at)!; next !== at; next = parent.get(next)!) loop.push(next);
    return loop.sort()[0]!;
  };
  for (const record of records) {
    const name = companyKey(record.name);
    const same = name ? byName.get(name) : undefined;
    if (same) parent.set(record.key, same);
    else if (name) byName.set(name, record.key);
  }
  for (const exhibitor of exhibitors) {
    const booth = boothOf(exhibitor, booths);
    if (!booth) continue;
    const mine = rootOf(`exhibitor:${exhibitor.id}`);
    const boothRoot = rootOf(`booth:${booth.id}`);
    if (mine !== boothRoot) parent.set(boothRoot, mine);
  }
  // By hand wins. Joined to itself = kept separate.
  const known = new Map(records.map((record) => [record.key, record]));
  for (const { key, joinedTo } of links) {
    const record = known.get(key);
    if (!record || !known.has(joinedTo)) continue;
    record.joinedByHand = true;
    if (joinedTo === key) parent.delete(key);
    else parent.set(key, joinedTo);
  }
  const groups = new Map<string, PartnerGroup>();
  for (const { tier, ...record } of records) {
    const root = rootOf(record.key);
    const group = groups.get(root) ?? { key: root, name: known.get(root)!.name, tier: null, records: [] };
    group.records.push(record);
    // The sponsor list has the name the company wants to be seen under.
    if (tier && !group.tier) { group.tier = tier; group.name = record.name; }
    groups.set(root, group);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The record a phone's "listing opened" belongs to, or null if it isn't one of ours. */
export function findListing(
  listing: { sponsorId?: unknown; company?: unknown; booth?: unknown }, sponsors: { id: string }[], booths: BoothRow[],
): string | null {
  if (typeof listing.sponsorId === "string") {
    return sponsors.some((s) => s.id === listing.sponsorId) ? `sponsor:${listing.sponsorId}` : null;
  }
  if (typeof listing.company !== "string") return null;
  // The name is what the attendee saw, so it decides. The map in the app can be
  // older than the booth list: a number alone could credit another company.
  const name = companyKey(listing.company);
  const sameName = booths.filter((b) => name && companyKey(b.company) === name);
  const number = boothNumberKey(listing.booth);
  const match = sameName.find((b) => boothNumberKey(b.boothNumber) === number) ?? sameName[0]
    ?? booths.find((b) => number && boothNumberKey(b.boothNumber) === number && firstWord(b.company) === firstWord(listing.company as string));
  return match ? `booth:${match.id}` : null;
}
