import type { Partner, PartnerReport } from "@workspace/api-client-react";

/** What each number on the sponsor report means, in the order it is shown. */
export const MEASURES = [
  { key: "listingViews", label: "Listing views", meaning: "Times attendees opened the company's listing in the app." },
  { key: "linkTaps", label: "Link taps", meaning: "Times attendees tapped the company's website, phone or email in the app." },
  { key: "passportScans", label: "Booth passport scans", meaning: "Attendees who checked in at the booth with the exhibit hall passport (each attendee counts once per booth)." },
  { key: "leads", label: "Leads scanned", meaning: "Attendee badges the company's staff saved with the app's lead scanner." },
] as const;
export type MeasureKey = (typeof MEASURES)[number]["key"];

/** Average over the companies a number applies to (e.g. only those with a booth), or null. */
export function averageOf(report: Pick<PartnerReport, "partners">, key: MeasureKey): number | null {
  const values = report.partners.map((p) => p[key]).filter((n): n is number => n !== null);
  return values.length ? Math.round((values.reduce((sum, n) => sum + n, 0) / values.length) * 10) / 10 : null;
}

export function shown(value: number | null): string {
  return value === null ? "n/a" : value.toLocaleString("en-US");
}

/** "2027-06-11" -> "June 11, 2027" (a calendar day, so no time zone math). */
export function dayLabel(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
}
export function periodLabel(from: string | null, to: string | null): string {
  if (from && to) return from === to ? dayLabel(from) : `${dayLabel(from)} to ${dayLabel(to)}`;
  if (from) return `From ${dayLabel(from)}`;
  return to ? `Through ${dayLabel(to)}` : "All activity to date";
}

export function boothLabel(partner: Pick<Partner, "records">): string {
  const numbers = partner.records.filter((r) => r.kind === "booth" && r.detail).map((r) => r.detail);
  return numbers.length ? `Booth ${numbers.join(", ")}` : "";
}
export function tierLabel(tier: string | null): string {
  return tier ? `${tier.charAt(0).toUpperCase()}${tier.slice(1)} sponsor` : "Exhibitor";
}

export function safeFileName(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9 _-]/g, " ").trim().replace(/\s+/g, "-") || "company";
}

/** One row per company plus the conference totals. */
export function reportCsvRows(report: PartnerReport): unknown[][] {
  const t = report.totals;
  return [
    ["Company", "Type", "Booth", ...MEASURES.map((m) => m.label)],
    ...report.partners.map((p) => [p.name, tierLabel(p.tier), boothLabel(p).replace("Booth ", ""), ...MEASURES.map((m) => p[m.key] ?? "n/a")]),
    ["CONFERENCE TOTAL", `${t.companies} companies`, "", ...MEASURES.map((m) => t[m.key] ?? "n/a")],
  ];
}
