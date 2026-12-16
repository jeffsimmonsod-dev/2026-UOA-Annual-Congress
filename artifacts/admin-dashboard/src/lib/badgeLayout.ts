/*
 * Badge sheet layouts (Release 2 spec 3.5). All sizes in inches, US Letter
 * portrait. 6-up 4 x 3 in is the default: UOA's badge holders take 4 x 3 inch
 * inserts, printed six per page on Letter cardstock (Jarf, Dec 16, 2026).
 */
export const PAGE = { width: 8.5, height: 11 };

export type LayoutId = "6up" | "8up" | "10up";

export interface BadgeLayout {
  id: LayoutId;
  label: string;
  cols: number;
  rows: number;
  badgeWidth: number;
  badgeHeight: number;
  marginLeft: number;
  marginTop: number;
  gapX: number;
  gapY: number;
}

export const LAYOUTS: Record<LayoutId, BadgeLayout> = {
  "6up": { id: "6up", label: "6 per page, 4 x 3 in (UOA badge holders)", cols: 2, rows: 3, badgeWidth: 4, badgeHeight: 3, marginLeft: 0.25, marginTop: 1, gapX: 0, gapY: 0 },
  "8up": { id: "8up", label: "8 per page, 4 x 2.5 in", cols: 2, rows: 4, badgeWidth: 4, badgeHeight: 2.5, marginLeft: 0.25, marginTop: 0.5, gapX: 0, gapY: 0 },
  // Matches Avery 5163-style 4 x 2 in label sheets (0.5 in top, 0.19 in between columns).
  "10up": { id: "10up", label: "10 per page, 4 x 2 in (Avery-style labels)", cols: 2, rows: 5, badgeWidth: 4, badgeHeight: 2, marginLeft: 0.15625, marginTop: 0.5, gapX: 0.1875, gapY: 0 },
};

export const MIN_QR_INCHES = 1.4;

/** QR side length: as big as fits (max 1.6 in), never under 1.4 in. */
export function qrSize(layout: BadgeLayout): number {
  return Math.max(MIN_QR_INCHES, Math.min(1.6, layout.badgeHeight - 0.6));
}

export function perPage(layout: BadgeLayout): number {
  return layout.cols * layout.rows;
}

/** Top-left corner of badge slot `i` on its page. */
export function slotPosition(layout: BadgeLayout, i: number): { left: number; top: number } {
  const slot = i % perPage(layout);
  const col = slot % layout.cols;
  const row = Math.floor(slot / layout.cols);
  return {
    left: layout.marginLeft + col * (layout.badgeWidth + layout.gapX),
    top: layout.marginTop + row * (layout.badgeHeight + layout.gapY),
  };
}

export function pageCount(layout: BadgeLayout, badges: number): number {
  return Math.max(1, Math.ceil(badges / perPage(layout)));
}

/** Everything fits on the page with at least 0.15 in to every edge. */
export function fitsOnPage(layout: BadgeLayout): boolean {
  const right = layout.marginLeft + layout.cols * layout.badgeWidth + (layout.cols - 1) * layout.gapX;
  const bottom = layout.marginTop + layout.rows * layout.badgeHeight + (layout.rows - 1) * layout.gapY;
  return layout.marginLeft >= 0.15 && layout.marginTop >= 0.15 && PAGE.width - right >= 0.15 - 1e-9 && PAGE.height - bottom >= 0.15 - 1e-9;
}

/** "1 badge", "3 badges" */
export function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}
