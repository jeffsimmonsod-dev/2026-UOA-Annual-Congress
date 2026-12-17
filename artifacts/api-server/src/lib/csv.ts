/**
 * One CSV cell, safe to open in Excel / Google Sheets / Numbers: text that
 * starts with =, +, - or @ (or a tab / line break) gets a leading single quote
 * so it is never run as a formula. Every cell is quoted.
 */
export function csvCell(value: unknown): string {
  let text = value == null ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (/^\s*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Rows to CSV text with a BOM (so Excel reads UTF-8 accents) and CRLF line ends. */
export function toCsv(rows: unknown[][]): string {
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
