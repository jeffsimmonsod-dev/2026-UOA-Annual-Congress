import type { BadgePrintItem } from "@workspace/api-client-react";
import { LAYOUTS, PAGE, perPage, qrSize, slotPosition, type LayoutId } from "@/lib/badgeLayout";

/*
 * Print-ready badge sheets (Release 2 spec 3.5): US Letter portrait, positioned
 * in inches so the browser prints them at true size. Black and white friendly,
 * light dashed cut marks, QR as the server's SVG (sharp at any size).
 * Used by the Print badges screen and by the PDF check script.
 */

export const PRINT_CSS = `
@page { size: letter portrait; margin: 0; }
@media print {
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  /* Only the badge sheets print: the dashboard behind them is not printed at all. */
  body > *:not(.badge-print-overlay):not(.badge-print-root) { display: none !important; }
  .badge-print-overlay { position: static !important; overflow: visible !important; inset: auto !important; background: #fff !important; }
  .badge-print-toolbar { display: none !important; }
  .badge-print-pages { display: block !important; padding: 0 !important; }
  .badge-sheet { box-shadow: none !important; margin: 0 !important; }
}
@media screen { .badge-print-pages .badge-sheet { margin: 0 auto 24px; box-shadow: 0 2px 12px rgba(0,0,0,.25); } }
.badge-sheet { position: relative; width: ${PAGE.width}in; height: ${PAGE.height}in; background: #fff; color: #000;
  overflow: hidden; break-after: page; page-break-after: always; box-sizing: border-box; }
.badge-sheet:last-child { break-after: auto; page-break-after: auto; }
.badge { position: absolute; box-sizing: border-box; border: 0.5pt dashed #9a9a9a; padding: 0.15in 0.18in;
  display: flex; gap: 0.15in; font-family: Arial, Helvetica, sans-serif; }
.badge-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.badge-first { font-weight: 800; line-height: 1.02; overflow-wrap: break-word; }
.badge-last { font-weight: 600; margin-top: 0.04in; overflow-wrap: anywhere; }
.badge-small { font-size: 10pt; margin-top: 0.03in; overflow-wrap: anywhere; }
.badge-type { margin-top: auto; align-self: flex-start; border: 1.2pt solid #000; padding: 0.02in 0.08in;
  font-weight: 800; letter-spacing: 0.06em; font-size: 10pt; text-transform: uppercase; }
.badge-qr-col { display: flex; flex-direction: column; align-items: center; justify-content: center; }
.badge-qr svg { width: 100%; height: 100%; display: block; }
.badge-code { font-family: "Courier New", Courier, monospace; font-weight: 700; letter-spacing: 0.04em; margin-top: 0.04in; white-space: nowrap; }
.badge-hint { font-size: 6.5pt; margin-top: 0.01in; white-space: nowrap; }
.badge-cut { position: absolute; background: #9a9a9a; }
`;

/**
 * Font sizes in points. The first name is as large as it can be without
 * breaking a word: the longest word must fit the text column (Arial bold
 * averages about 0.62 em per character).
 */
export function fontSizes(layoutId: LayoutId, firstName: string) {
  const layout = LAYOUTS[layoutId];
  const base = layoutId === "6up" ? 34 : layoutId === "8up" ? 30 : 24;
  const textColumnPt = (layout.badgeWidth - 0.36 - 0.15 - qrSize(layout)) * 72;
  const longestWord = Math.max(1, ...firstName.split(/\s+/).map((w) => w.length));
  const first = Math.max(12, Math.min(base, Math.floor(textColumnPt / (longestWord * 0.62))));
  return { first, last: layoutId === "10up" ? 12 : 14, code: layoutId === "10up" ? 10.5 : 12 };
}

export function BadgeSheets({ badges, layoutId }: { badges: BadgePrintItem[]; layoutId: LayoutId }) {
  const layout = LAYOUTS[layoutId];
  const n = perPage(layout);
  const pages: BadgePrintItem[][] = [];
  for (let i = 0; i < badges.length; i += n) pages.push(badges.slice(i, i + n));
  const qr = qrSize(layout);
  return (
    <div className="badge-print-root">
      <style>{PRINT_CSS}</style>
      {pages.map((page, p) => (
        <div className="badge-sheet" key={p} data-page={p + 1}>
          {page.map((b, i) => {
            const pos = slotPosition(layout, i);
            const size = fontSizes(layoutId, b.firstName);
            const second = [b.lastName, b.credentials].filter(Boolean).join(", ");
            const place = [b.practice, b.city].filter(Boolean).join(" · ");
            return (
              <div
                className="badge"
                key={b.id}
                data-badge-id={b.id}
                style={{ left: `${pos.left}in`, top: `${pos.top}in`, width: `${layout.badgeWidth}in`, height: `${layout.badgeHeight}in` }}
              >
                <div className="badge-text">
                  <div className="badge-first" style={{ fontSize: `${size.first}pt` }}>{b.firstName}</div>
                  {second && <div className="badge-last" style={{ fontSize: `${size.last}pt` }}>{second}</div>}
                  {place && <div className="badge-small">{place}</div>}
                  {b.attendeeType && <div className="badge-type">{b.attendeeType}</div>}
                </div>
                <div className="badge-qr-col">
                  <div className="badge-qr" data-qr-inches={qr} style={{ width: `${qr}in`, height: `${qr}in` }} dangerouslySetInnerHTML={{ __html: b.qrSvg }} />
                  <div className="badge-code" style={{ fontSize: `${size.code}pt` }}>{b.code}</div>
                  <div className="badge-hint">Scan with the UOA Congress app</div>
                </div>
              </div>
            );
          })}
          <CutMarks layoutId={layoutId} />
        </div>
      ))}
    </div>
  );
}

/** Short tick marks in the page margin at every cut line (not over the badges). */
function CutMarks({ layoutId }: { layoutId: LayoutId }) {
  const l = LAYOUTS[layoutId];
  const xs = new Set<number>();
  const ys = new Set<number>();
  for (let c = 0; c < l.cols; c++) {
    const left = l.marginLeft + c * (l.badgeWidth + l.gapX);
    xs.add(left);
    xs.add(left + l.badgeWidth);
  }
  for (let r = 0; r < l.rows; r++) {
    const top = l.marginTop + r * (l.badgeHeight + l.gapY);
    ys.add(top);
    ys.add(top + l.badgeHeight);
  }
  const len = 0.12;
  const bottom = l.marginTop + l.rows * l.badgeHeight + (l.rows - 1) * l.gapY;
  const right = l.marginLeft + l.cols * l.badgeWidth + (l.cols - 1) * l.gapX;
  const marks: Array<{ left: number; top: number; w: number; h: number }> = [];
  for (const x of xs) {
    marks.push({ left: x, top: Math.max(0, l.marginTop - len - 0.03), w: 0.01, h: Math.min(len, l.marginTop - 0.03) });
    marks.push({ left: x, top: bottom + 0.03, w: 0.01, h: Math.min(len, PAGE.height - bottom - 0.03) });
  }
  for (const y of ys) {
    marks.push({ left: Math.max(0, l.marginLeft - len - 0.03), top: y, w: Math.min(len, l.marginLeft - 0.03), h: 0.01 });
    marks.push({ left: right + 0.03, top: y, w: Math.min(len, PAGE.width - right - 0.03), h: 0.01 });
  }
  return (
    <>
      {marks.filter((m) => m.w > 0 && m.h > 0).map((m, i) => (
        <div key={i} className="badge-cut" data-cut-mark style={{ left: `${m.left}in`, top: `${m.top}in`, width: `${m.w}in`, height: `${m.h}in` }} />
      ))}
    </>
  );
}
