import { create } from "qrcode/lib/core/qrcode.js";

/*
 * QR modules for "My QR", drawn with react-native-svg (components/QrCode.tsx).
 * Uses the same plain-JavaScript `qrcode` library (same version) the server
 * uses for printed badges, so phone and paper QRs encode identically. No
 * native code. Error correction M, as on the printed badges (spec 3.5).
 */

export interface QrMatrix {
  size: number;
  /** true = dark module, row by row */
  isDark(row: number, col: number): boolean;
}

export function qrMatrix(text: string, errorCorrectionLevel: "L" | "M" | "Q" | "H" = "M"): QrMatrix {
  const qr = create(text, { errorCorrectionLevel });
  const size = qr.modules.size;
  const data = qr.modules.data;
  return { size, isDark: (row, col) => data[row * size + col] === 1 };
}

/**
 * One SVG path for all dark modules (one small square each), in module units.
 * Drawing one path is much faster on a phone than hundreds of <Rect>s.
 */
export function qrPath(matrix: QrMatrix, offset = 0): string {
  let d = "";
  for (let r = 0; r < matrix.size; r++) {
    for (let c = 0; c < matrix.size; c++) {
      if (matrix.isDark(r, c)) d += `M${c + offset} ${r + offset}h1v1h-1z`;
    }
  }
  return d;
}
