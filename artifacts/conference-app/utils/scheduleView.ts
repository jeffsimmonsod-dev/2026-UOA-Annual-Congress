/*
 * Schedule screen: "All sessions | My Schedule" toggle (Release 2 spec 4.2).
 * Pure helpers (no React, no imports) so they can be unit tested with
 * `node --test` (tests/scheduleView.test.mjs).
 */

export type ScheduleView = "all" | "mine";

export const SCHEDULE_VIEWS: ReadonlyArray<{ key: ScheduleView; label: string }> = [
  { key: "all", label: "All sessions" },
  { key: "mine", label: "My Schedule" },
];

/** Default when the Schedule tab opens normally. */
export const DEFAULT_SCHEDULE_VIEW: ScheduleView = "all";

/**
 * Reads the `view` route parameter (set by the /my-schedule redirect, or a
 * link). Returns null when the parameter doesn't ask for a view, so the
 * screen keeps whatever the person picked.
 */
export function scheduleViewFromParam(param: unknown): ScheduleView | null {
  const value = Array.isArray(param) ? param[0] : param;
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (v === "mine" || v === "my" || v === "my-schedule" || v === "saved") return "mine";
  if (v === "all") return "all";
  return null;
}

/**
 * Saved (bookmarked) sessions grouped by day, in the order the sessions are
 * listed (the same order My Schedule has always used).
 */
export function groupSavedByDay<T extends { id: string; day: string }>(
  sessions: readonly T[],
  savedIds: ReadonlySet<string>,
): Array<{ day: string; sessions: T[] }> {
  const groups = new Map<string, T[]>();
  for (const s of sessions) {
    if (!savedIds.has(s.id)) continue;
    const list = groups.get(s.day);
    if (list) list.push(s);
    else groups.set(s.day, [s]);
  }
  return [...groups.entries()].map(([day, list]) => ({ day, sessions: list }));
}

/**
 * Bookmarks whose session is no longer in the schedule (shown as "missing"
 * cards so nothing silently disappears). Empty until the data has loaded.
 */
export function missingSavedIds(
  savedIds: ReadonlySet<string>,
  activeIds: ReadonlySet<string>,
  isLoaded: boolean,
): string[] {
  if (!isLoaded) return [];
  return [...savedIds].filter((id) => !activeIds.has(id));
}
