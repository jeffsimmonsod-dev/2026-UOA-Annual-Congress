import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatCode, normalizeCode, parseScannedCode, scanProblemMessage } from "../utils/badgeCode.ts";
import {
  CONSENT_COPIES_NOTE,
  CONSENT_FOOTER,
  CONSENT_HEADING,
  DEFAULT_PRIVACY_LEVEL,
  NOT_SHARING_MESSAGE,
  PRIVACY_OPTIONS,
  cardLines,
  isPrivacyLevel,
  levelInWords,
} from "../utils/privacy.ts";
import { qrMatrix, qrPath } from "../utils/qr.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const BOOTH = "uoa2026";

test("QR payload UOA1:<conferenceId>:<CODE> is a badge for this event only", () => {
  assert.deepEqual(parseScannedCode("UOA1:1:ABCD2345", 1, BOOTH), { kind: "badge", code: "ABCD2345", payload: "UOA1:1:ABCD2345" });
  assert.deepEqual(parseScannedCode("  UOA1:1:abcd-2345 \n", 1, BOOTH), { kind: "badge", code: "ABCD2345", payload: "UOA1:1:ABCD2345" });
  assert.deepEqual(parseScannedCode("UOA1:7:ABCD2345", 1, BOOTH), { kind: "wrong-event" });
  for (const bad of ["UOA1:1:ABCD234", "UOA1:1:ABCD23450", "UOA1:1:ABCD234O", "UOA1:0:ABCD2345", "UOA1::ABCD2345",
    "UOA1:1:ABCD2345:extra", "uoa1:1:ABCD2345", "ABCD2345", "https://example.com", "", null, 42]) {
    assert.equal(parseScannedCode(bad, 1, BOOTH).kind, "unknown", String(bad));
  }
});

test("booth QR codes are recognized as booth codes, never as badges (exhibit hall scanner unchanged)", () => {
  assert.deepEqual(parseScannedCode("uoa2026:booth:12:s3cr3t", 1, BOOTH), { kind: "booth" });
  assert.deepEqual(parseScannedCode("uoa2026:boothcode:12:483920", 1, BOOTH), { kind: "booth" });
  assert.equal(parseScannedCode("other:boothcode:12:4839", 1, BOOTH).kind, "unknown");
  assert.match(scanProblemMessage("booth"), /booth code/);
  assert.match(scanProblemMessage("unknown"), /isn't a UOA Congress badge/);
});

test("typed codes: case, dashes and spaces ignored; look-alikes and wrong lengths refused", () => {
  assert.equal(normalizeCode("abcd-2345"), "ABCD2345");
  assert.equal(normalizeCode(" ab cd 23 45 "), "ABCD2345");
  for (const bad of ["ABCD234", "ABCD-23450", "ABCD 2340", "ABCD-234I", "ABCD-234L", "ABCD-234O", "ABCD-2341", "", "x".repeat(65), null]) {
    assert.equal(normalizeCode(bad), null, String(bad));
  }
  assert.equal(normalizeCode("ABCDE-23456", 10), "ABCDE23456", "exhibitor codes are 10 long");
  assert.equal(formatCode("ABCD2345"), "ABCD-2345");
  assert.equal(formatCode("ABCDE23456"), "ABCDE-23456");
});

test("consent wording is exactly the spec 5.4 text (including the decided Full profile sentence)", () => {
  const spec = fs.readFileSync(path.join(repo, "docs/RELEASE2_SPEC.md"), "utf8");
  const quoted = spec.split("\n").filter((l) => l.startsWith("> ")).map((l) => l.slice(2).replace(/^"|"$/g, "")).join("\n");
  assert.ok(quoted.includes(CONSENT_HEADING));
  for (const o of PRIVACY_OPTIONS) assert.ok(quoted.includes(`${o.title}: ${o.description}`), `${o.title} matches the spec`);
  assert.ok(quoted.includes(CONSENT_FOOTER));
  assert.ok(spec.includes("Changing to Hidden later does **not** erase copies already captured by exhibitors or saved on someone's phone"));
  assert.match(CONSENT_COPIES_NOTE, /does not erase copies/);
  assert.deepEqual(PRIVACY_OPTIONS.map((o) => o.level), ["hidden", "name", "full"]);
  assert.equal(DEFAULT_PRIVACY_LEVEL, "name");
});

test("privacy-level rendering: Hidden shows nothing; Name only never shows email or phone; Full adds them", () => {
  const person = { firstName: "Ana", lastName: "Lee", credentials: "OD", practice: "Lee Eye Care", city: "Provo", email: "ana@example.com", phone: "801-555-0100" };
  assert.deepEqual(cardLines({ sharing: false }), { sharing: false, title: NOT_SHARING_MESSAGE, lines: [], email: null, phone: null });
  const nameOnly = cardLines({ sharing: true, level: "name", ...person });
  assert.deepEqual(nameOnly, { sharing: true, title: "Ana Lee, OD", lines: ["Lee Eye Care", "Provo"], email: null, phone: null },
    "even if email/phone arrived for a Name-only card, they are not shown");
  const full = cardLines({ sharing: true, level: "full", ...person });
  assert.deepEqual([full.email, full.phone], ["ana@example.com", "801-555-0100"]);
  const sparse = cardLines({ sharing: true, level: "full", firstName: "Bo", lastName: "", practice: " ", city: null });
  assert.deepEqual(sparse, { sharing: true, title: "Bo", lines: [], email: null, phone: null }, "missing fields are just left out");
  assert.match(levelInWords("hidden"), /^Hidden/);
  assert.match(levelInWords("name"), /^Name only/);
  assert.match(levelInWords("full"), /email and phone/);
  assert.ok(isPrivacyLevel("full") && !isPrivacyLevel("public"));
});

test("My QR: same QR modules as the server's printed badges (same library), level M", async () => {
  const payload = "UOA1:1:ABCD2345";
  const m = qrMatrix(payload);
  const { create } = await import(path.join(repo, "artifacts/api-server/node_modules/qrcode/lib/core/qrcode.js"));
  const server = create(payload, { errorCorrectionLevel: "M" });
  assert.equal(m.size, server.modules.size);
  for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) {
    assert.equal(m.isDark(r, c), server.modules.data[r * m.size + c] === 1);
  }
  // Finder pattern corners are dark (sanity check of orientation).
  assert.ok(m.isDark(0, 0) && m.isDark(0, m.size - 1) && m.isDark(m.size - 1, 0));
  const d = qrPath(m, 2);
  assert.ok(d.startsWith("M2 2h1v1h-1z"), "quiet-zone offset applied");
  assert.equal((d.match(/M/g) ?? []).length, server.modules.data.filter((x) => x === 1).length);
});
