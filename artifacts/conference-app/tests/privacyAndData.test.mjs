import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PRIVACY_AND_DATA, PRIVACY_CONTACT_EMAIL, PRIVACY_DATES, formatPrivacyDate } from "../events/uoa-2026/privacyAndData.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const day = (iso) => iso.slice(0, 10);

test("every date on the Privacy and data screen is the date the server's cleanup uses", () => {
  const src = fs.readFileSync(path.join(repo, "artifacts/api-server/src/lib/retentionSchedule.ts"), "utf8");
  const at = (key) => {
    const m = new RegExp(`${key}: "([^"]+)"`).exec(src);
    assert.ok(m, `${key} in retentionSchedule.ts`);
    return m[1];
  };
  assert.equal(PRIVACY_DATES.exhibitorAccessOff, day(at("exhibitor_access_closed")));
  assert.equal(PRIVACY_DATES.contactDetailsCleared, day(at("contact_details_cleared")));
  assert.equal(PRIVACY_DATES.contactDetailsCleared, day(at("exhibitor_leads_deleted")));
  assert.equal(PRIVACY_DATES.contactDetailsCleared, day(at("exhibitor_accounts_deleted")));
  assert.equal(PRIVACY_DATES.contactDetailsCleared, day(at("badge_scans_deleted")));
  assert.equal(PRIVACY_DATES.contactDetailsCleared, day(at("badge_codes_voided")));
  assert.equal(PRIVACY_DATES.pushTokensDeleted, day(at("push_tokens_deleted")));
  assert.equal(PRIVACY_DATES.ratingLinksRemoved, day(at("rating_rater_keys_dropped")));
  assert.equal(PRIVACY_DATES.ratingsDeleted, day(at("ratings_deleted")));
  assert.equal(PRIVACY_DATES.namesCleared, day(at("registrant_names_cleared")));
  // Scanning closes at the start of June 21 (so June 20 is the last day); export at the start of June 28.
  assert.equal(at("exhibitorScanningClosesAt"), "2027-06-21T00:00:00-06:00");
  assert.equal(PRIVACY_DATES.exhibitorScanningEnds, "2027-06-20");
  assert.equal(at("exhibitorExportClosesAt"), "2027-06-28T00:00:00-06:00");
  assert.equal(PRIVACY_DATES.exhibitorExportEnds, "2027-06-27");
});

test("plain words: dates as people say them; ballots never auto-deleted; Community not in the schedule", () => {
  assert.equal(formatPrivacyDate("2027-07-13"), "July 13, 2027");
  const text = JSON.stringify(PRIVACY_AND_DATA);
  for (const d of ["June 13, 2027", "June 20, 2027", "June 27, 2027", "July 13, 2027", "August 12, 2027", "September 11, 2027", "June 13, 2028", "July 13, 2028"]) {
    assert.ok(text.includes(d), d);
  }
  assert.ok(PRIVACY_AND_DATA.rows.some((r) => /ballots/.test(r.what) && /Not deleted by any automatic rule/.test(r.when)));
  assert.ok(PRIVACY_AND_DATA.rows.some((r) => /Community/.test(r.what) && /Not part of this schedule/.test(r.when)));
  assert.match(PRIVACY_AND_DATA.howToDelete, /Delete my details/);
  assert.match(PRIVACY_AND_DATA.backups, /backups/);
});

test("privacy contact is uoa@utaheyedoc.org, and the forbidden personal address appears nowhere in the app", () => {
  assert.equal(PRIVACY_CONTACT_EMAIL, "uoa@utaheyedoc.org");
  assert.equal(PRIVACY_AND_DATA.contactEmail, "uoa@utaheyedoc.org");
  const appDir = path.resolve(here, "..");
  const forbidden = "jeffsimmonsod@" + "gmail.com";
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", ".expo", "static-build", "dist"].includes(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx|json|js|mjs)$/.test(e.name) && fs.readFileSync(p, "utf8").includes(forbidden)) hits.push(path.relative(appDir, p));
    }
  };
  walk(appDir);
  assert.deepEqual(hits, []);
});
