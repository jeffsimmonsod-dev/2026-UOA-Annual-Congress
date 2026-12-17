/** Plain-words helpers for the Data cleanup page (unit-tested). */
const COUNT_LABELS: Record<string, [string, string]> = {
  people: ["person", "people"],
  leads: ["exhibitor lead", "exhibitor leads"],
  exhibitorAccounts: ["exhibitor account", "exhibitor accounts"],
  sessionsSignedOut: ["exhibitor phone signed out", "exhibitor phones signed out"],
  sessions: ["exhibitor sign-in record", "exhibitor sign-in records"],
  scans: ["badge scan record", "badge scan records"],
  badges: ["badge code", "badge codes"],
  pushTokens: ["push notification token", "push notification tokens"],
  deliveryRecords: ["push delivery record", "push delivery records"],
  ratings: ["course rating", "course ratings"],
};

/** {people: 287, leads: 1} -> "287 people, 1 exhibitor lead" */
export function countsInWords(counts: Record<string, number> | undefined | null): string {
  if (!counts) return "";
  const parts = Object.entries(counts).map(([k, n]) => {
    const [one, many] = COUNT_LABELS[k] ?? [k, k];
    return `${n} ${n === 1 ? one : many}`;
  });
  return parts.length ? parts.join(", ") : "nothing";
}

/** Date and time in Mountain Time, the way the schedule was approved. */
export function mountainTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/Denver", weekday: "short", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  }) + " Mountain";
}

/** Calendar date in Mountain Time, e.g. "July 1, 2027". */
export function mountainDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { timeZone: "America/Denver", month: "long", day: "numeric", year: "numeric" });
}
