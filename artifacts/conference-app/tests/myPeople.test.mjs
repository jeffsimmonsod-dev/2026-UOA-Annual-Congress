import { test } from "node:test";
import assert from "node:assert/strict";
import { personKey, removePerson, shareText, snapshot, upsertPerson } from "../utils/myPeople.ts";

const full = { sharing: true, level: "full", firstName: " Ana ", lastName: "Lee", credentials: "OD", practice: "Lee Eye Care", city: "Provo", email: "ana@example.com", phone: "801-555-0100" };

test("a snapshot keeps exactly what was shown: Name only never stores email or phone", () => {
  const nameOnly = snapshot({ ...full, level: "name" }, 1000);
  assert.deepEqual([nameOnly.email, nameOnly.phone, nameOnly.level], [null, null, "name"]);
  const f = snapshot(full, 1000);
  assert.deepEqual([f.firstName, f.email, f.phone, f.savedAt], ["Ana", "ana@example.com", "801-555-0100", 1000]);
});

test("saving the same person again replaces the old snapshot; newest first; remove one by one", () => {
  const a = snapshot(full, 1), b = snapshot({ ...full, firstName: "Bo", practice: "Bo Optical" }, 2);
  let list = upsertPerson(upsertPerson([], a), b);
  assert.deepEqual(list.map((p) => p.firstName), ["Bo", "Ana"]);
  list = upsertPerson(list, snapshot({ ...full, level: "name" }, 3));
  assert.deepEqual(list.map((p) => [p.firstName, p.level]), [["Ana", "name"], ["Bo", "full"]], "Ana's newer snapshot replaced the old one");
  assert.deepEqual(removePerson(list, personKey({ firstName: "BO", lastName: "lee", practice: "bo optical" })).map((p) => p.firstName), ["Ana"]);
});

test("share text has only the shared fields", () => {
  assert.equal(shareText(snapshot({ ...full, level: "name" }, 1)), "Ana Lee, OD\nLee Eye Care\nProvo");
  assert.equal(shareText(snapshot(full, 1)), "Ana Lee, OD\nLee Eye Care\nProvo\nana@example.com\n801-555-0100");
});
