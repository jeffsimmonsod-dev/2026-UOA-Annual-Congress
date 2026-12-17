/**
 * One CSV cell, safe to open in Excel / Google Sheets / Numbers.
 *
 * Text that starts with =, +, - or @ (or a tab / line break, even after
 * leading spaces) can be run as a spreadsheet formula when the file is
 * opened, even inside quotes. Such cells get a leading single quote so they
 * show as plain text. Every cell is quoted, with inner quotes doubled.
 */
export function csvCell(value: unknown): string {
  let text = value == null ? "" : String(value);
  if (/^\s*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Rows to CSV text (Windows line endings, BOM so Excel reads UTF-8). */
export function toCsv(rows: unknown[][]): string {
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
