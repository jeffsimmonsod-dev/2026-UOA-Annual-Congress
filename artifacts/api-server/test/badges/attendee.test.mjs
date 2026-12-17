// DB-backed: privacy levels, directory, scans, "who scanned me", delete my details.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { claimAs, codeOf, importRows, startServer } from "./harness.mjs";

let t;
const tok = {};
const auth = (token) => ({ "x-attendee-token": token });
const NAME_KEYS = ["city", "credentials", "firstName", "lastName", "level", "practice", "sharing"];
const FULL_KEYS = [...NAME_KEYS, "email", "phone"].sort();

before(async () => {
  t = await startServer({ routes: ["registrants", "attendee"], env: { BADGE_CLAIM_FAILURE_DELAY_MS: "1" } });
  await importRows(t.api, ["hidden", "name", "full", "scanner", "unclaimed", "noconsent"].map((who) => ({
    firstName: who, lastName: "Person", email: `${who}@example.com`, phone: "801-555-0100",
    practice: `${who} Eye Care`, city: "Provo", state: "UT",
  })));
  for (const level of ["hidden", "name", "full"]) tok[level] = await claimAs(t.api, await codeOf(t.pool, `${level}@example.com`), level);
  tok.scanner = await claimAs(t.api, await codeOf(t.pool, "scanner@example.com"), "name");
  // Claimed but never saw the consent screen.
  const c = await t.api("/badges/claim", { method: "POST", body: { code: await codeOf(t.pool, "noconsent@example.com") } });
  tok.noconsent = c.data.attendeeToken;
});
after(async () => {
  await t?.stop();
});

const codes = {};
const scan = async (who, extra = {}) => {
  codes[who] ??= await codeOf(t.pool, `${who}@example.com`);
  return t.api("/attendee/scan", { method: "POST", headers: auth(tok.scanner), body: { code: `UOA1:1:${codes[who]}`, ...extra } });
};

test("default level after claiming is Name only; my own record comes back in full", async () => {
  const me = await t.api("/attendee/me", { headers: auth(tok.noconsent) });
  assert.equal(me.data.privacyLevel, "name");
  assert.equal(me.data.privacyConfirmed, false);
  assert.equal(me.data.email, "noconsent@example.com");
  assert.match(me.data.qrPayload, /^UOA1:1:[2-9A-Z]{8}$/);
});

test("scans return exactly the allowed fields per level, even for a hand-built request asking for more", async () => {
  const forged = { fields: ["email", "phone"], level: "full", include: "email", privacyLevel: "full" };
  const hidden = await scan("hidden", forged);
  assert.deepEqual(hidden.data, { sharing: false });
  const name = await scan("name", forged);
  assert.deepEqual(Object.keys(name.data).sort(), NAME_KEYS);
  assert.ok(!JSON.stringify(name.data).includes("@example.com"));
  const full = await scan("full", forged);
  assert.deepEqual(Object.keys(full.data).sort(), FULL_KEYS);
  assert.equal(full.data.email, "full@example.com");
  // Printed badge of someone who never claimed: what the badge already shows (name level).
  const unclaimed = await scan("unclaimed");
  assert.deepEqual(Object.keys(unclaimed.data).sort(), NAME_KEYS);
});

test("directory: claimed + consented + Name only/Full only; same field rules; rejects bad sessions", async () => {
  const res = await t.api("/attendee/directory?fields=email,phone&level=full&include=all", { headers: auth(tok.scanner) });
  assert.equal(res.status, 200);
  const names = res.data.people.map((p) => p.firstName).sort();
  assert.deepEqual(names, ["full", "name", "scanner"], "no hidden, unclaimed or not-yet-consented people");
  for (const p of res.data.people) {
    const keys = Object.keys(p).filter((k) => k !== "id").sort();
    assert.deepEqual(keys, p.level === "full" ? FULL_KEYS : NAME_KEYS);
  }
  const search = await t.api(`/attendee/directory?q=${encodeURIComponent("FULL eye")}`, { headers: auth(tok.scanner) });
  assert.deepEqual(search.data.people.map((p) => p.firstName), ["full"]);
  const wild = await t.api(`/attendee/directory?q=${encodeURIComponent("%")}`, { headers: auth(tok.scanner) });
  assert.equal(wild.data.people.length, 0, "% is searched literally");
  assert.equal((await t.api("/attendee/directory")).status, 401);
  assert.equal((await t.api("/attendee/directory", { headers: auth("v1.x.y") })).status, 401);
});

test("people who scanned me: name unless the scanner is Hidden; Hidden people are never recorded", async () => {
  const seen = await t.api("/attendee/scanned-me", { headers: auth(tok.name) });
  assert.deepEqual(seen.data.scans.map((s) => s.name), ["scanner Person"]);
  const { rows } = await t.pool.query(
    `SELECT COUNT(*)::int AS n FROM conference_badge_scans s JOIN conference_registrants r ON r.id = s.scanned_registrant_id WHERE r.first_name = 'hidden'`,
  );
  assert.equal(rows[0].n, 0);
  await t.api("/attendee/privacy", { method: "PUT", headers: auth(tok.scanner), body: { level: "hidden" } });
  const later = await t.api("/attendee/scanned-me", { headers: auth(tok.name) });
  assert.deepEqual(later.data.scans.map((s) => s.name), ["An attendee"]);
  await t.api("/attendee/privacy", { method: "PUT", headers: auth(tok.scanner), body: { level: "name" } });
});

test("profile edit and Delete my details (clears the four fields, sets Hidden, nothing else)", async () => {
  const edit = await t.api("/attendee/profile", { method: "PATCH", headers: auth(tok.full), body: { city: "Logan", firstName: "Hacker" } });
  assert.equal(edit.data.city, "Logan");
  assert.equal(edit.data.firstName, "full", "name is set by registration");
  assert.equal((await t.api("/attendee/profile", { method: "PATCH", headers: auth(tok.full), body: { email: "name@example.com" } })).status, 409);
  assert.equal((await t.api("/attendee/privacy", { method: "PUT", headers: auth(tok.full), body: { level: "public" } })).status, 400);

  const before = (await t.pool.query(`SELECT * FROM conference_registrants WHERE email = 'full@example.com'`)).rows[0];
  const del = await t.api("/attendee/delete-details", { method: "POST", headers: auth(tok.full) });
  assert.equal(del.status, 200);
  const after = (await t.pool.query(`SELECT * FROM conference_registrants WHERE id = $1`, [before.id])).rows[0];
  for (const f of ["email", "phone", "practice", "city"]) assert.equal(after[f], null, f);
  assert.equal(after.privacy_level, "hidden");
  for (const f of ["first_name", "last_name", "state", "badge_code", "attendee_type", "claimed_at", "claim_session_id"]) {
    assert.deepEqual(after[f], before[f], `${f} unchanged`);
  }
  assert.deepEqual((await scan("full")).data, { sharing: false }, "scan now shares nothing");
  // A re-import does not refill the deleted details.
  await importRows(t.api, [{ firstName: "full", lastName: "Person", practice: "full Eye Care", phone: "801-555-0100", city: "Provo" }]);
  const again = (await t.pool.query(`SELECT phone, city FROM conference_registrants WHERE id = $1`, [before.id])).rows[0];
  assert.deepEqual(again, { phone: null, city: null });
});
