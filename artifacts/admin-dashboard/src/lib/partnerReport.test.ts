import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { averageOf, periodLabel, reportCsvRows, safeFileName } from "./partnerReport.ts";
import { buildSponsorReportPdf } from "./sponsorReportPdf.ts";
import { presenterLinkRows, presenterLinkText } from "./presenterLinks.ts";
import { toCsv } from "./csv.ts";

const partner = (name: string, more = {}) => ({ key: name, name, tier: null, records: [], listingViews: 0, linkTaps: 0, passportScans: null, leads: null, ...more });
const report = (partners: any[]) => ({
  conference: { name: "UOA Annual Congress", dates: "June 10–13" }, from: null, to: null, partners,
  totals: { companies: partners.length, listingViews: 30, linkTaps: 4, passportScans: 12, attendeesInExhibitHall: 9, leads: 5 }, leadsDeletedAt: null, leadsDeleteOn: null,
}) as any;

test("the average leaves out companies a number does not apply to", () => {
  const r = report([partner("A", { passportScans: 10 }), partner("B", { passportScans: 5 }), partner("C")]);
  assert.equal(averageOf(r, "passportScans"), 7.5);
  assert.equal(averageOf(r, "leads"), null);
});

test("periods, file names and the CSV of all companies", () => {
  assert.equal(periodLabel("2027-06-10", "2027-06-13"), "June 10, 2027 to June 13, 2027");
  assert.equal(periodLabel(null, null), "All activity to date");
  assert.equal(safeFileName("Dompé & Co. / US"), "Dompe-Co-US");
  const rows = reportCsvRows(report([partner("=HYPERLINK()", { tier: "gold", records: [{ key: "booth:1", kind: "booth", name: "x", detail: "98", joinedByHand: false }], passportScans: 3 })]));
  assert.deepEqual(rows[1], ["=HYPERLINK()", "Gold sponsor", "98", 0, 0, 3, "n/a"]);
  assert.deepEqual(rows[2], ["CONFERENCE TOTAL", "1 companies", "", 30, 4, 12, 5]);
  assert.ok(toCsv(rows).includes(`"'=HYPERLINK()"`), "a name can't run as a spreadsheet formula");
});

test("the PDF is one page for short, long and non-Western names", async () => {
  for (const name of ["Dompé", "A very long company name that goes on and on International Ophthalmic Instruments and Supplies of North America", "眼科 Łódź 🙂", "W".repeat(90)]) {
    const p = partner(name, { tier: "platinum", listingViews: 1234 });
    const bytes = await buildSponsorReportPdf(report([p]), p as any, { organizationName: "Utah Optometric Association", contactEmail: "uoa@example.org", generatedOn: new Date("2027-06-14T18:00:00Z") });
    const pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getPageCount(), 1, name);
  }
});

test("presenter links for email: full address, course and speakers", () => {
  const courses = [{ sessionId: "a", title: "Dry Eye", day: "Fri, June 11", startTime: "1:30 PM", room: "Room A", isPara: false, speakers: ["Dr. Ruiz", "Dr. Lee"], presenterPath: "/api/present/abc" }];
  assert.deepEqual(presenterLinkRows(courses, "https://x.org")[1], ["Dry Eye", "Dr. Ruiz, Dr. Lee", "Fri, June 11 1:30 PM", "Room A", "https://x.org/api/present/abc"]);
  assert.equal(presenterLinkText(courses, "https://x.org"), "Dry Eye (Dr. Ruiz, Dr. Lee)\nFri, June 11 1:30 PM\nhttps://x.org/api/present/abc");
});
