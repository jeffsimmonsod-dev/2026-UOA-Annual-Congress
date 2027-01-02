import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Partner, PartnerReport } from "@workspace/api-client-react";
import { MEASURES, averageOf, boothLabel, periodLabel, shown, tierLabel } from "./partnerReport.ts";

/*
 * One company's report as a one-page Letter PDF, made in the browser. Download
 * and Print both use this file, so what is emailed is what was printed.
 */
const BLUE = rgb(0x11 / 255, 0x7d / 255, 0xab / 255); // the UOA logo's blue
const INK = rgb(0.09, 0.13, 0.17);
const SOFT = rgb(0.34, 0.4, 0.46);
const LINE = rgb(0.83, 0.87, 0.9);
const TINT = rgb(0.945, 0.97, 0.98);
const WIDTH = 612;
const HEIGHT = 792;
const MARGIN = 54;
const INNER = WIDTH - MARGIN * 2;

/** The built-in PDF fonts hold Western characters only; anything else is replaced, never an error. */
function printable(font: PDFFont, text: string): string {
  const allowed = new Set(font.getCharacterSet());
  return Array.from(text.replace(/\s+/g, " ")).map((c) => {
    if (allowed.has(c.codePointAt(0)!)) return c;
    const plain = c.normalize("NFKD").replace(/\p{M}/gu, "");
    return plain && Array.from(plain).every((p) => allowed.has(p.codePointAt(0)!)) ? plain : "?";
  }).join("");
}

function wrap(font: PDFFont, text: string, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (let word of printable(font, text).split(" ")) {
    while (font.widthOfTextAtSize(word, size) > width && word.length > 1) {
      let fits = word.length;
      while (fits > 1 && font.widthOfTextAtSize(word.slice(0, fits), size) > width) fits -= 1;
      if (line) { lines.push(line); line = ""; }
      lines.push(word.slice(0, fits));
      word = word.slice(fits);
    }
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export interface ReportBranding { organizationName: string; contactEmail?: string; logoPng?: Uint8Array | ArrayBuffer | null; generatedOn: Date }

export async function buildSponsorReportPdf(report: PartnerReport, partner: Partner, brand: ReportBranding): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page: PDFPage = pdf.addPage([WIDTH, HEIGHT]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const text = (value: string, x: number, y: number, size: number, font = regular, color = INK) =>
    page.drawText(printable(font, value), { x, y, size, font, color });
  const right = (value: string, x: number, y: number, size: number, font = regular, color = INK) =>
    text(value, x - font.widthOfTextAtSize(printable(font, value), size), y, size, font, color);

  const conference = report.conference?.name ?? brand.organizationName;
  pdf.setTitle(printable(regular, `${partner.name}: ${conference}`));
  pdf.setAuthor(printable(regular, brand.organizationName));
  pdf.setLanguage("en-US");

  // Masthead
  let y = HEIGHT - MARGIN;
  if (brand.logoPng) {
    const logo = await pdf.embedPng(brand.logoPng);
    const size = logo.scaleToFit(150, 68);
    page.drawImage(logo, { x: MARGIN, y: y - size.height, ...size });
  } else text(brand.organizationName, MARGIN, y - 20, 15, bold, BLUE);
  right(conference, WIDTH - MARGIN, y - 18, 12, bold);
  if (report.conference?.dates) right(report.conference.dates, WIDTH - MARGIN, y - 34, 10.5, regular, SOFT);
  right(periodLabel(report.from, report.to), WIDTH - MARGIN, y - 49, 10.5, regular, SOFT);
  y -= 86;
  page.drawRectangle({ x: MARGIN, y, width: INNER, height: 2, color: BLUE });

  // Company
  y -= 32;
  text(partner.tier ? "Sponsor report" : "Exhibitor report", MARGIN, y, 11.5, bold, BLUE);
  y -= 32;
  const nameSize = partner.name.length > 32 ? 20 : 26;
  for (const line of wrap(bold, partner.name, nameSize, INNER).slice(0, 2)) { text(line, MARGIN, y, nameSize, bold); y -= nameSize + 4; }
  text([tierLabel(partner.tier), boothLabel(partner)].filter(Boolean).join("  |  "), MARGIN, y + 4, 11.5, regular, SOFT);

  // The four numbers
  y -= 24;
  const gap = 12;
  const tile = (INNER - gap * 3) / 4;
  const tall = 88;
  MEASURES.forEach((measure, i) => {
    const x = MARGIN + i * (tile + gap);
    const value = partner[measure.key];
    page.drawRectangle({ x, y: y - tall, width: tile, height: tall, color: TINT });
    page.drawRectangle({ x, y: y - 3, width: tile, height: 3, color: BLUE });
    text(shown(value), x + 12, y - 46, value === null ? 20 : 30, bold, value === null ? SOFT : INK);
    wrap(regular, measure.label, 10, tile - 20).forEach((line, n) => text(line, x + 12, y - 64 - n * 12, 10, regular, SOFT));
  });
  y -= tall + 36;

  // In context
  text("How that compares", MARGIN, y, 14, bold);
  y -= 24;
  const columns = [WIDTH - MARGIN - 236, WIDTH - MARGIN - 112, WIDTH - MARGIN];
  ["This company", "Average company", "Whole conference"].forEach((label, i) => right(label, columns[i]!, y, 10, bold, SOFT));
  y -= 9;
  for (const measure of MEASURES) {
    page.drawLine({ start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y }, thickness: 0.75, color: LINE });
    y -= 18;
    text(measure.label, MARGIN, y, 11);
    const average = averageOf(report, measure.key);
    [shown(partner[measure.key]), average === null ? "n/a" : average.toLocaleString("en-US"), shown(report.totals[measure.key])]
      .forEach((value, i) => right(value, columns[i]!, y, 11, i === 0 ? bold : regular));
    y -= 9;
  }
  page.drawLine({ start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y }, thickness: 0.75, color: LINE });
  y -= 19;
  const people = report.totals.attendeesInExhibitHall;
  text(`${report.totals.companies.toLocaleString("en-US")} sponsors and exhibitors took part. ${people.toLocaleString("en-US")} ${people === 1 ? "attendee" : "attendees"} used the exhibit hall passport.`, MARGIN, y, 10, regular, SOFT);

  // Definitions
  y -= 38;
  text("What these numbers mean", MARGIN, y, 14, bold);
  y -= 20;
  const notes = MEASURES.map((m) => [`${m.label}:`, m.meaning]);
  if (MEASURES.some((m) => partner[m.key] === null)) {
    notes.push(["n/a:", report.leadsDeletedAt && partner.leads === null
      ? "The company had no booth or lead scanner, or the leads were already deleted under the conference's privacy schedule."
      : "The company had no exhibit hall booth or no lead scanner account."]);
  }
  for (const [label, meaning] of notes) {
    text(label!, MARGIN, y, 10, bold);
    for (const line of wrap(regular, meaning!, 10, INNER - 126)) { text(line, MARGIN + 126, y, 10, regular, SOFT); y -= 13.5; }
    y -= 4;
  }
  y -= 4;
  for (const line of wrap(regular, "Views and taps are anonymous totals from the conference app. This report contains no attendee names or contact details.", 10, INNER)) { text(line, MARGIN, y, 10, regular, SOFT); y -= 13.5; }

  // Footer
  page.drawLine({ start: { x: MARGIN, y: 50 }, end: { x: WIDTH - MARGIN, y: 50 }, thickness: 0.75, color: LINE });
  text([brand.organizationName, brand.contactEmail].filter(Boolean).join("  |  "), MARGIN, 35, 9.5, regular, SOFT);
  right(`Prepared ${brand.generatedOn.toLocaleDateString("en-US", { timeZone: "America/Denver", month: "long", day: "numeric", year: "numeric" })}`, WIDTH - MARGIN, 35, 9.5, regular, SOFT);
  return pdf.save();
}
