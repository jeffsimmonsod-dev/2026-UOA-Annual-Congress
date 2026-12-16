// Run with: pnpm --filter @workspace/admin-dashboard run test:unit
import { test } from "node:test";
import assert from "node:assert/strict";
import { csvCell, toCsv } from "./csv.ts";

test("formula-looking text is neutralized", () => {
  assert.equal(csvCell("=HYPERLINK(\"http://x\",\"click\")"), `"'=HYPERLINK(""http://x"",""click"")"`);
  assert.equal(csvCell("+1+1"), `"'+1+1"`);
  assert.equal(csvCell("-2+3"), `"'-2+3"`);
  assert.equal(csvCell("@SUM(A1)"), `"'@SUM(A1)"`);
  assert.equal(csvCell("  =1+1"), `"'  =1+1"`);
  assert.equal(csvCell("\t=1"), `"'\t=1"`);
  assert.equal(csvCell("\r=1"), `"'\r=1"`);
});

test("ordinary text, numbers and empties are unchanged apart from quoting", () => {
  assert.equal(csvCell("Great course"), `"Great course"`);
  assert.equal(csvCell('He said "wow", twice'), `"He said ""wow"", twice"`);
  assert.equal(csvCell("line1\nline2"), `"line1\nline2"`);
  assert.equal(csvCell("a = b"), `"a = b"`);
  assert.equal(csvCell(4.5), `"4.5"`);
  assert.equal(csvCell(null), `""`);
  assert.equal(csvCell(undefined), `""`);
});

test("toCsv adds a BOM and CRLF line endings", () => {
  assert.equal(toCsv([["a", "=b"], [1, null]]), `\uFEFF"a","'=b"\r\n"1",""`);
});
