import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BADGE_CODE_LENGTH,
  CODE_ALPHABET,
  EXHIBITOR_CODE_LENGTH,
  badgePayload,
  formatCode,
  generateCode,
  normalizeCode,
  parseBadgeInput,
} from "../lib/badgeCode";
import { csvCell, toCsv } from "../lib/csv";

test("alphabet is the 31 safe symbols with no look-alikes", () => {
  assert.equal(CODE_ALPHABET.length, 31);
  assert.equal(new Set(CODE_ALPHABET).size, 31);
  for (const bad of "01OIL") assert.ok(!CODE_ALPHABET.includes(bad), bad);
});

test("100,000 generated codes: right length, only safe symbols, all unique", () => {
  const seen = new Set<string>();
  const counts = new Map<string, number>();
  for (let i = 0; i < 100_000; i++) {
    const c = generateCode();
    assert.equal(c.length, BADGE_CODE_LENGTH);
    for (const ch of c) {
      assert.ok(CODE_ALPHABET.includes(ch));
      counts.set(ch, (counts.get(ch) ?? 0) + 1);
    }
    seen.add(c);
  }
  assert.equal(seen.size, 100_000);
  // Every symbol is used, roughly evenly (expected about 25,806 each).
  assert.equal(counts.size, 31);
  for (const n of counts.values()) assert.ok(n > 24_000 && n < 27_600, String(n));
  assert.equal(generateCode(EXHIBITOR_CODE_LENGTH).length, 10);
});

test("typed codes ignore case, dashes and spaces; look-alikes are rejected", () => {
  assert.equal(formatCode("ABCD2345"), "ABCD-2345");
  assert.equal(formatCode("ABCDE23456"), "ABCDE-23456");
  assert.equal(normalizeCode("abcd-2345"), "ABCD2345");
  assert.equal(normalizeCode(" ab cd 23 45 "), "ABCD2345");
  assert.equal(normalizeCode("ABCD-234"), null);
  assert.equal(normalizeCode("ABCD-23450"), null); // 0 is not in the alphabet
  assert.equal(normalizeCode("OBCD-2345"), null);
  assert.equal(normalizeCode("ABCDE-23456", 10), "ABCDE23456");
  assert.equal(normalizeCode(12345678), null);
});

test("QR payload is UOA1:<conference>:<CODE> and holds no personal data", () => {
  assert.equal(badgePayload(1, "ABCD2345"), "UOA1:1:ABCD2345");
  assert.deepEqual(parseBadgeInput("UOA1:1:ABCD2345"), { conferenceId: 1, code: "ABCD2345" });
  assert.deepEqual(parseBadgeInput("abcd-2345"), { conferenceId: null, code: "ABCD2345" });
  for (const bad of [
    "uoa2026:boothcode:12:ABCDEF", // booth codes belong to the exhibit-hall scanner
    "UOA1:0:ABCD2345",
    "UOA1:x:ABCD2345",
    "UOA1:1:ABCD2345:extra",
    "UOA2:1:ABCD2345",
    "https://example.com/UOA1:1:ABCD2345",
    "uoa1:1:ABCD2345",
    "",
    "UOA1:1:",
  ]) {
    assert.equal(parseBadgeInput(bad), null, bad);
  }
});

test("server CSV helper neutralizes formulas", () => {
  assert.equal(csvCell("=cmd|' /C calc'!A0"), `"'=cmd|' /C calc'!A0"`);
  assert.equal(csvCell("O'Brien, \"Doc\""), `"O'Brien, ""Doc"""`);
  assert.equal(toCsv([["a", "-1"]]), `\uFEFF"a","'-1"\r\n`);
});
