// Types for the one file of the `qrcode` package the app uses (utils/qr.ts).
declare module "qrcode/lib/core/qrcode.js" {
  export function create(
    text: string,
    options?: { errorCorrectionLevel?: "L" | "M" | "Q" | "H"; version?: number },
  ): { modules: { size: number; data: Uint8Array | number[] }; version: number };
}
