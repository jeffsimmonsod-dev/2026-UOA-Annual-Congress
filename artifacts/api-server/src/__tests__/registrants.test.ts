import { test } from "node:test";
import assert from "node:assert/strict";
import { matchKey, normalizeRegistrantRow, sharedCard, type RegistrantRecord } from "../lib/registrants";
import { planImport, type ExistingRegistrant } from "../lib/registrantImport";

test("only a name is required; full name is split on the last space", () => {
  const a = normalizeRegistrantRow({ fullName: "Mary Ann  Smith" });
  assert.ok(a.ok);
  assert.equal(a.row.firstName, "Mary Ann");
  assert.equal(a.row.lastName, "Smith");
  const b = normalizeRegistrantRow({ firstName: "Cher" });
  assert.ok(b.ok && b.row.lastName === "");
  assert.equal(normalizeRegistrantRow({ email: "a@b.co" }).ok, false);
  assert.equal(normalizeRegistrantRow({ firstName: "  ", lastName: "" }).ok, false);
  assert.equal(normalizeRegistrantRow(null).ok, false);
  assert.equal(normalizeRegistrantRow([]).ok, false);
});

test("fields are cleaned and validated; missing columns are not 'provided'", () => {
  const r = normalizeRegistrantRow({
    firstName: " José ", lastName: "Núñez", email: " Jose@Example.COM ", phone: "(801) 555-0100",
    practice: "=cmd|calc", city: "", unknown: "x",
  });
  assert.ok(r.ok);
  assert.equal(r.row.firstName, "José");
  assert.equal(r.row.email, "jose@example.com");
  assert.equal(r.row.practice, "=cmd|calc", "stored as plain text; CSV exports neutralize it");
  assert.equal(r.row.city, null);
  assert.equal(r.provided.city, undefined, "empty cell never wipes a stored value");
  assert.equal(r.provided.state, undefined, "missing column");
  assert.equal(r.provided.email, true);
  assert.equal(normalizeRegistrantRow({ firstName: "A", email: "not-an-email" }).ok, false);
  assert.equal(normalizeRegistrantRow({ firstName: "A", phone: "call me" }).ok, false);
  assert.equal(normalizeRegistrantRow({ firstName: "x".repeat(101) }).ok, false);
});

test("match key: email first, else name + practice", () => {
  assert.equal(matchKey({ firstName: "A", lastName: "B", practice: "P", email: "X@Y.Z" }), "e:x@y.z");
  assert.equal(matchKey({ firstName: " Ann ", lastName: "Lee", practice: "Eye  Care", email: null }), "n:ann|lee|eye care");
});

const base: RegistrantRecord = {
  first_name: "Ann", last_name: "Lee", credentials: "OD", practice: "Clear Eyes", city: "Provo",
  email: "ann@example.com", phone: "801-555-0100", privacy_level: "name",
};

test("privacy filter: exactly the allowed fields per level", () => {
  assert.deepEqual(sharedCard({ ...base, privacy_level: "hidden" }), { sharing: false });
  assert.deepEqual(sharedCard({ ...base, privacy_level: "bogus" }), { sharing: false });
  const name = sharedCard(base);
  assert.deepEqual(Object.keys(name).sort(), ["city", "credentials", "firstName", "lastName", "level", "practice", "sharing"]);
  assert.ok(!JSON.stringify(name).includes("ann@example.com"));
  assert.ok(!JSON.stringify(name).includes("555"));
  const full = sharedCard({ ...base, privacy_level: "full" });
  assert.deepEqual(Object.keys(full).sort(), ["city", "credentials", "email", "firstName", "lastName", "level", "phone", "practice", "sharing"]);
});

function existing(over: Partial<ExistingRegistrant> & { id: number }): ExistingRegistrant {
  return {
    first_name: "Ann", last_name: "Lee", credentials: null, practice: "Clear Eyes", city: "Provo", state: "UT",
    email: null, phone: null, attendee_type: "Attendee", claimed_at: null, details_deleted_at: null, voided_at: null,
    ...over,
  };
}

test("import plan: new, update, unchanged, skipped, duplicates", () => {
  const db = [
    existing({ id: 1, email: "ann@example.com" }),
    existing({ id: 2, first_name: "Bob", last_name: "Ray", practice: "Vision Co", email: null }),
    existing({ id: 3, first_name: "Cy", last_name: "Old", email: "cy@example.com", voided_at: new Date() }),
    existing({ id: 4, first_name: "Dee", last_name: "Kay", email: "dee@example.com", claimed_at: new Date() }),
  ];
  const plan = planImport(db, [
    { firstName: "Ann", lastName: "Lee", email: "ANN@example.com", practice: "Clear Eyes", city: "Provo" }, // unchanged
    { firstName: "Bob", lastName: "Ray", practice: "Vision Co", email: "bob@example.com" }, // name+practice match, adds email
    { firstName: "Cy", lastName: "Old", email: "cy@example.com" }, // voided -> skipped
    { firstName: "Dee", lastName: "Kay", email: "dee@example.com", phone: "801-555-0199", credentials: "OD" }, // claimed: phone ignored
    { lastName: "" }, // no name -> skipped
    { firstName: "Eve", lastName: "New", email: "eve@example.com" }, // new
    { firstName: "Eve", lastName: "New", email: "eve@example.com", city: "Ogden" }, // same person twice in file
    { firstName: "Ann", lastName: "Lee", practice: "Other Practice" }, // new but same name as #1 -> possible duplicate
  ]);
  const s = plan.rows.map((r) => r.status);
  assert.deepEqual(s, ["unchanged", "update", "skipped", "update", "skipped", "new", "duplicate_in_file", "new"]);
  assert.equal(plan.rows[1].matchId, 2);
  assert.deepEqual(plan.rows[1].changes, ["email"]);
  assert.deepEqual(plan.rows[3].changes, ["credentials"], "claimed person's contact fields belong to them");
  assert.equal(plan.rows[6].mergesInto, 5);
  assert.deepEqual(plan.rows[6].changes, ["city"]);
  assert.deepEqual(plan.rows[7].possibleDuplicateOf, [1]);
  assert.deepEqual(plan.counts, { total: 8, new: 2, update: 2, unchanged: 1, skipped: 2, duplicate_in_file: 1, possibleDuplicates: 1 });
});

test("import plan: an email list never merges two people who only share a name", () => {
  const db = [existing({ id: 1, email: "ann1@example.com" })];
  const plan = planImport(db, [{ firstName: "Ann", lastName: "Lee", practice: "Clear Eyes", email: "ann2@example.com" }]);
  assert.equal(plan.rows[0].status, "new");
  assert.deepEqual(plan.rows[0].possibleDuplicateOf, [1]);
});

test("import plan: ambiguous name + practice is skipped, not guessed", () => {
  const db = [existing({ id: 1 }), existing({ id: 2 })];
  const plan = planImport(db, [{ firstName: "Ann", lastName: "Lee", practice: "Clear Eyes" }]);
  assert.equal(plan.rows[0].status, "skipped");
});

test("import plan: same file twice is all unchanged (codes never change)", () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({ firstName: `F${i}`, lastName: `L${i}`, email: `p${i}@example.com`, city: "Provo" }));
  const first = planImport([], rows);
  assert.equal(first.counts.new, 300);
  const db = first.rows.map((r, i) => existing({
    id: i + 1, first_name: r.row!.firstName, last_name: r.row!.lastName, email: r.row!.email, practice: null, city: "Provo", state: null,
  }));
  const again = planImport(db, rows);
  assert.equal(again.counts.unchanged, 300);
  assert.equal(again.counts.new, 0);
});
