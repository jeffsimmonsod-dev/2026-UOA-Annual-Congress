import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { enqueueLead, leadMatches, normalizeRating, outcomeFor } from "../utils/leadQueue.ts";
import { LEAD_AGREEMENT } from "../utils/leadAgreement.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");

test("offline queue: one entry per badge, newest note and rating kept, only the QR text stored", () => {
  let q = enqueueLead([], { payload: "UOA1:1:ABCD2345", note: null, rating: null, queuedAt: 1 });
  q = enqueueLead(q, { payload: "UOA1:1:WXYZ6789", note: "demo", rating: "hot", queuedAt: 2 });
  q = enqueueLead(q, { payload: "UOA1:1:ABCD2345", note: "call in July", rating: "warm", queuedAt: 3 });
  assert.equal(q.length, 2);
  assert.deepEqual(q[0], { payload: "UOA1:1:ABCD2345", note: "call in July", rating: "warm", queuedAt: 3 });
  const again = enqueueLead(q, { payload: "UOA1:1:ABCD2345", note: null, rating: null, queuedAt: 4 });
  assert.deepEqual([again[0].note, again[0].rating], ["call in July", "warm"], "a bare rescan doesn't wipe the note");
  assert.deepEqual(Object.keys(q[0]).sort(), ["note", "payload", "queuedAt", "rating"], "no personal data in the queue");
});

test("offline queue: what happens to a queued scan after sending (mirrors the booth check-in queue)", () => {
  assert.equal(outcomeFor(200, null), "sent", "saved, or Hidden (nothing to store)");
  assert.equal(outcomeFor(404, "not_found"), "drop");
  assert.equal(outcomeFor(400, null), "drop");
  assert.equal(outcomeFor(403, "scanning_closed"), "drop");
  assert.equal(outcomeFor(403, "exhibitor_access_closed"), "drop");
  assert.equal(outcomeFor(403, "agreement_required"), "keep");
  assert.equal(outcomeFor(401, "exhibitor_session_invalid"), "keep", "kept for after signing in again");
  assert.equal(outcomeFor(429, null), "keep");
  assert.equal(outcomeFor(500, null), "keep");
  assert.equal(outcomeFor(0, "offline"), "keep");
});

test("lead search and ratings", () => {
  const lead = { firstName: "Ana", lastName: "Lee", practice: "Lee Eye Care", city: "Provo", note: "wants demo" };
  for (const q of ["", "ana lee", "EYE", "provo", "demo"]) assert.ok(leadMatches(lead, q), q);
  assert.ok(!leadMatches(lead, "ogden"));
  assert.equal(normalizeRating("hot"), "hot");
  assert.equal(normalizeRating("HOT"), null);
});

test("the bundled lead-use agreement is the spec 6.5 text and the server's version", () => {
  const spec = fs.readFileSync(path.join(repo, "docs/RELEASE2_SPEC.md"), "utf8");
  const plain = (s) => s.replace(/\*\*/g, "");
  assert.ok(plain(spec).includes(LEAD_AGREEMENT.intro));
  for (const [i, item] of LEAD_AGREEMENT.items.entries()) {
    assert.ok(plain(spec).includes(`${i + 1}. ${item.heading} ${item.text}`), item.heading);
  }
  assert.ok(spec.includes(LEAD_AGREEMENT.checkboxLabel));
  assert.match(LEAD_AGREEMENT.items[6].text, /uoa@utaheyedoc\.org/);
  const server = fs.readFileSync(path.join(repo, "artifacts/api-server/src/lib/leadAgreement.ts"), "utf8");
  assert.ok(server.includes(`LEAD_AGREEMENT_VERSION = "${LEAD_AGREEMENT.version}"`), "same version as the server");
});
