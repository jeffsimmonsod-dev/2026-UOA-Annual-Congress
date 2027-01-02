/*
 * "Privacy and data" screen content for the UOA Annual Congress 2027
 * (Release 2 spec 9). Dates approved by Jarf on Dec 16, 2026; exhibitor dates
 * decided the same day (new scans stop after June 20, export open through
 * June 27). A unit test checks every date here against the server's cleanup
 * schedule (artifacts/api-server/src/lib/retentionSchedule.ts), so the app
 * never promises a date the server doesn't keep.
 *
 * Privacy contact: uoa@utaheyedoc.org (decided by Jarf, Dec 16, 2026).
 * Pure (no imports) so `node --test` can read it.
 */

export const PRIVACY_CONTACT_EMAIL = "uoa@utaheyedoc.org";

/** The moments the text below refers to (Mountain Time), as the server schedules them. */
export const PRIVACY_DATES = {
  congressEnds: "2027-06-13",
  exhibitorScanningEnds: "2027-06-20", // last day new lead scans are accepted
  exhibitorExportEnds: "2027-06-27", // last day exhibitors can sign in and export
  exhibitorAccessOff: "2027-06-28",
  contactDetailsCleared: "2027-07-13",
  pushTokensDeleted: "2027-08-12",
  ratingLinksRemoved: "2027-09-11",
  ratingsDeleted: "2028-06-13",
  namesCleared: "2028-07-13",
} as const;

export type PrivacyDateKey = keyof typeof PRIVACY_DATES;

/** "2027-07-13" -> "July 13, 2027" (no time zone math: these are calendar dates). */
export function formatPrivacyDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${months[m - 1]} ${d}, ${y}`;
}

const D = (k: PrivacyDateKey) => formatPrivacyDate(PRIVACY_DATES[k]);

export const PRIVACY_AND_DATA = {
  contactEmail: PRIVACY_CONTACT_EMAIL,
  intro: `The UOA Congress app keeps personal information only as long as it is needed, then deletes it on this schedule. The congress ends ${D("congressEnds")}.`,
  rows: [
    {
      what: "Your email and phone from registration, plus your practice, city, privacy choice and badge claim",
      when: `Cleared on ${D("contactDetailsCleared")}. Your name and attendee type are kept until ${D("namesCleared")} for UOA's attendance counts; then your name is cleared too.`,
    },
    {
      what: "Exhibitor lead copies (what you shared when an exhibitor scanned your badge)",
      when: `Exhibitors can scan new leads through ${D("exhibitorScanningEnds")} and export them through ${D("exhibitorExportEnds")}. The copies in the app are deleted on ${D("contactDetailsCleared")}.`,
    },
    {
      what: "Exhibitor access codes",
      when: `Turned off on ${D("exhibitorAccessOff")}; deleted on ${D("contactDetailsCleared")}.`,
    },
    {
      what: "\"People who scanned me\" history",
      when: `Deleted on ${D("contactDetailsCleared")}.`,
    },
    {
      what: "Printed badge codes",
      when: `Stop working on ${D("contactDetailsCleared")}.`,
    },
    {
      what: "Push notification addresses for this phone",
      when: `Deleted on ${D("pushTokensDeleted")}.`,
    },
    {
      what: "Course ratings and comments (they contain no names)",
      when: `The link to the phone that sent them is removed on ${D("ratingLinksRemoved")}; the ratings are deleted on ${D("ratingsDeleted")}.`,
    },
    {
      what: "Business meeting voting ballots",
      when: "Not deleted by any automatic rule. UOA's board and bylaws decide.",
    },
    {
      what: "Community posts and photos",
      when: "Not part of this schedule. UOA decides when to remove them.",
    },
    {
      what: "Questions you ask in a course, your upvotes and your poll votes (attendees and presenters never see who sent them)",
      when: "Not part of this schedule. UOA decides when to remove them. You can delete your own question on the course's page.",
    },
    {
      what: "How often sponsor and exhibitor listings are opened",
      when: "Counted only as anonymous totals. Nothing about you or your phone is saved.",
    },
  ],
  copies:
    "Exhibitors agree to use leads only for follow-up, never to sell or share them, and to delete exported copies once they no longer need them. Changing to Hidden later does not erase copies exhibitors already captured or that someone saved on their phone.",
  backups:
    "The database host keeps short-term backups (about 7 days). Deleted information can remain in those backups until that window passes.",
  howToDelete:
    "You can delete your own details at any time: tap the round button in the middle of the bottom bar, then Privacy, then Delete my details. You become Hidden and your email, phone, practice and city are cleared; your name stays so your badge still works.",
} as const;
