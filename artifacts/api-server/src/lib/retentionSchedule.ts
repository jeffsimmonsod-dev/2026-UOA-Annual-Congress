/*
 * Data retention schedule (Release 2 spec section 9).
 *
 * APPROVED BY JARF (Jeff Simmons, OD) ON DEC 16, 2026 for the UOA Annual
 * Congress 2027 (June 10-13, 2027). Times are America/Denver; in June-September
 * 2027 that is MDT (UTC-6), written here as -06:00.
 *
 * This is configuration, keyed by conference id. A conference with no entry
 * has no automatic cleanup and no exhibitor date gates. To schedule another
 * event, add an entry here (reviewed in a PR); the cleanup runner, the admin
 * preview and the exhibitor gates all read from this one table.
 *
 * Exhibitor dates (spec conflict resolved by Jarf on Dec 16, 2026): the spec
 * table said exhibitor access is "disabled June 20" but exhibitors "may export
 * until June 27", as the lead-use agreement promises. Decided: new lead scans
 * stop after June 20; sign-in and export stay open through June 27; the codes
 * are disabled when the export window closes.
 */

export type RetentionRuleId =
  | "exhibitor_access_closed"
  | "contact_details_cleared"
  | "exhibitor_leads_deleted"
  | "exhibitor_accounts_deleted"
  | "badge_scans_deleted"
  | "badge_codes_voided"
  | "rating_rater_keys_dropped"
  | "push_tokens_deleted"
  | "ratings_deleted"
  | "registrant_names_cleared";

export interface ConferenceSchedule {
  label: string;
  approvedBy: string;
  /**
   * Every cleanup rule (preview and run) touches only rows created before this
   * time. Conference ids can be reused for the next year's event, so this keeps
   * one year's rules from wiping the next year's data.
   */
  dataCreatedBefore: string;
  /** Exhibitors cannot save new leads at or after this time. */
  exhibitorScanningClosesAt: string;
  /** Exhibitors cannot sign in or export at or after this time (agreement section 5). */
  exhibitorExportClosesAt: string;
  /** Each cleanup rule runs once, at or after its time (early morning Mountain Time). */
  rules: Record<RetentionRuleId, string>;
}

export const RETENTION_SCHEDULES: Record<number, ConferenceSchedule> = {
  1: {
    label: "UOA Annual Congress 2027 (June 10-13, 2027)",
    approvedBy: "Approved by Jarf (Jeff Simmons, OD) on Dec 16, 2026",
    // Data from the 2027 event only (Gerald's review, Dec 16, 2026): anything
    // created on or after July 1, 2027 Mountain Time is left alone.
    dataCreatedBefore: "2027-07-01T00:00:00-06:00",
    exhibitorScanningClosesAt: "2027-06-21T00:00:00-06:00", // after Sunday June 20
    exhibitorExportClosesAt: "2027-06-28T00:00:00-06:00", // after Sunday June 27
    rules: {
      exhibitor_access_closed: "2027-06-28T03:00:00-06:00",
      contact_details_cleared: "2027-07-13T03:00:00-06:00",
      exhibitor_leads_deleted: "2027-07-13T03:00:00-06:00",
      exhibitor_accounts_deleted: "2027-07-13T03:00:00-06:00",
      badge_scans_deleted: "2027-07-13T03:00:00-06:00",
      badge_codes_voided: "2027-07-13T03:00:00-06:00",
      push_tokens_deleted: "2027-08-12T03:00:00-06:00",
      rating_rater_keys_dropped: "2027-09-11T03:00:00-06:00",
      ratings_deleted: "2028-06-13T03:00:00-06:00",
      registrant_names_cleared: "2028-07-13T03:00:00-06:00",
    },
  },
};

export function scheduleFor(conferenceId: number): ConferenceSchedule | null {
  return RETENTION_SCHEDULES[conferenceId] ?? null;
}

export function exhibitorScanningOpen(conferenceId: number, now: Date = new Date()): boolean {
  const s = scheduleFor(conferenceId);
  return !s || now.getTime() < Date.parse(s.exhibitorScanningClosesAt);
}

export function exhibitorExportOpen(conferenceId: number, now: Date = new Date()): boolean {
  const s = scheduleFor(conferenceId);
  return !s || now.getTime() < Date.parse(s.exhibitorExportClosesAt);
}

/** Last day of the export window as a plain date, for the app ("June 27, 2027"), or null. */
export function exportDeadlineLabel(conferenceId: number): string | null {
  const s = scheduleFor(conferenceId);
  if (!s) return null;
  const lastDay = new Date(Date.parse(s.exhibitorExportClosesAt) - 1);
  return lastDay.toLocaleDateString("en-US", { timeZone: "America/Denver", month: "long", day: "numeric", year: "numeric" });
}
