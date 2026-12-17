import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  LEAD_AGREEMENT_CHECKBOX,
  LEAD_AGREEMENT_INTRO,
  LEAD_AGREEMENT_ITEMS,
  LEAD_AGREEMENT_SUBTITLE,
  LEAD_AGREEMENT_TITLE,
} from "../lib/leadAgreement";
import { RETENTION_SCHEDULES, exhibitorExportOpen, exhibitorScanningOpen, exportDeadlineLabel } from "../lib/retentionSchedule";

test("lead-use agreement text is exactly SPEC section 6.5", () => {
  // test.mjs runs from artifacts/api-server
  const spec = readFileSync(path.resolve(process.cwd(), "../../docs/RELEASE2_SPEC.md"), "utf8");
  const section = spec.slice(spec.indexOf("> **Exhibitor Lead-Use Agreement**"), spec.indexOf("Note: UOA may have its attorney"));
  const lines = section.split("\n").map((l) => l.replace(/^>\s?/, "").trim()).filter(Boolean);
  const plain = (s: string) => s.replace(/\*\*/g, "");
  assert.equal(plain(lines[0]), LEAD_AGREEMENT_TITLE);
  assert.equal(plain(lines[1]), LEAD_AGREEMENT_SUBTITLE);
  assert.equal(lines[2], LEAD_AGREEMENT_INTRO);
  const items = lines.slice(3);
  assert.equal(items.length, LEAD_AGREEMENT_ITEMS.length);
  items.forEach((line, i) => {
    assert.equal(plain(line), `${i + 1}. ${LEAD_AGREEMENT_ITEMS[i].heading} ${LEAD_AGREEMENT_ITEMS[i].text}`);
  });
  assert.ok(spec.includes(`"${LEAD_AGREEMENT_CHECKBOX}"`));
  assert.ok(!JSON.stringify(LEAD_AGREEMENT_ITEMS).includes("gmail"), "privacy contact is uoa@utaheyedoc.org only");
});

test("exhibitor date gates follow the approved schedule (Mountain Time)", () => {
  const at = (iso: string) => new Date(iso);
  assert.equal(exhibitorScanningOpen(1, at("2027-06-20T23:59:00-06:00")), true);
  assert.equal(exhibitorScanningOpen(1, at("2027-06-21T00:00:00-06:00")), false);
  assert.equal(exhibitorExportOpen(1, at("2027-06-27T23:59:00-06:00")), true);
  assert.equal(exhibitorExportOpen(1, at("2027-06-28T00:00:00-06:00")), false);
  assert.equal(exportDeadlineLabel(1), "June 27, 2027");
  assert.equal(exhibitorScanningOpen(99, at("2030-01-01T00:00:00Z")), true, "no schedule, no gate");
  assert.equal(exportDeadlineLabel(99), null);
  const r = RETENTION_SCHEDULES[1].rules;
  assert.equal(r.contact_details_cleared, "2027-07-13T03:00:00-06:00");
  assert.equal(r.rating_rater_keys_dropped, "2027-09-11T03:00:00-06:00");
  assert.equal(r.push_tokens_deleted, "2027-08-12T03:00:00-06:00");
  assert.ok(!Object.keys(r).some((k) => /vote|ballot|community/.test(k)), "no rule touches ballots or Community");
});
