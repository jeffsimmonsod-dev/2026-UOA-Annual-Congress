// DB-backed: claiming, the one-phone rule, release / new code / void, sessions.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { claimAs, codeOf, importRows, startServer } from "./harness.mjs";

let t;
const auth = (token) => ({ "x-attendee-token": token });
before(async () => {
  t = await startServer({ routes: ["registrants", "attendee"], env: { BADGE_CLAIM_FAILURE_DELAY_MS: "1" } });
  await importRows(t.api, people(30));
});
after(async () => {
  await t?.stop();
});

const people = (n, start = 0) =>
  Array.from({ length: n }, (_, i) => ({
    firstName: `First${start + i}`, lastName: `Last${start + i}`, email: `p${start + i}@example.com`,
    practice: `Practice ${(start + i) % 7}`, city: "Provo", state: "UT", credentials: "OD", attendeeType: "Attendee",
  }));

test("two phones claiming the same badge at the same instant: exactly one wins", async () => {
  const code = await codeOf(t.pool, "p10@example.com");
  for (let round = 0; round < 5; round++) {
    const results = await Promise.all([1, 2, 3, 4].map(() => t.api("/badges/claim", { method: "POST", body: { code } })));
    const ok = results.filter((r) => r.status === 200);
    assert.equal(ok.length, 1, `round ${round}: ${results.map((r) => r.status)}`);
    assert.ok(results.filter((r) => r.status !== 200).every((r) => r.status === 409 && /already claimed/.test(r.data.error)));
    const { rows } = await t.pool.query(`SELECT id FROM conference_registrants WHERE badge_code = $1`, [code]);
    await t.api(`/registrants/${rows[0].id}/release`, { method: "POST", admin: true });
  }
});

test("lookup shows the name; typed codes ignore case and dashes; uniform errors", async () => {
  const code = await codeOf(t.pool, "p11@example.com");
  const typed = `${code.slice(0, 4).toLowerCase()} - ${code.slice(4)}`;
  const look = await t.api("/badges/lookup", { method: "POST", body: { code: typed } });
  assert.deepEqual(look.data, { firstName: "First11", lastName: "Last11" });
  const viaQr = await t.api("/badges/lookup", { method: "POST", body: { code: `UOA1:1:${code}` } });
  assert.equal(viaQr.status, 200);
  const otherConf = await t.api("/badges/lookup", { method: "POST", body: { code: `UOA1:2:${code}` } });
  const unknown = await t.api("/badges/lookup", { method: "POST", body: { code: "ZZZZ-ZZZZ" } });
  const booth = await t.api("/badges/lookup", { method: "POST", body: { code: "uoa2026:boothcode:3:ABC" } });
  for (const r of [otherConf, unknown, booth]) {
    assert.equal(r.status, 404);
    assert.equal(r.data.error, unknown.data.error, "same message whether or not a code exists");
  }
});

test("release and new code: the old phone loses access on its next call", async () => {
  const code = await codeOf(t.pool, "p12@example.com");
  const token = await claimAs(t.api, code);
  assert.equal((await t.api("/attendee/me", { headers: auth(token) })).status, 200);
  const { rows } = await t.pool.query(`SELECT id FROM conference_registrants WHERE badge_code = $1`, [code]);
  const id = rows[0].id;

  assert.equal((await t.api(`/registrants/${id}/release`, { method: "POST", admin: true })).status, 200);
  const revoked = await t.api("/attendee/me", { headers: auth(token) });
  assert.equal(revoked.status, 401);
  assert.equal(revoked.data.code, "attendee_session_revoked");

  const token2 = await claimAs(t.api, code);
  const renewed = await t.api(`/registrants/${id}/new-code`, { method: "POST", admin: true });
  assert.equal(renewed.status, 200);
  assert.equal((await t.api("/attendee/me", { headers: auth(token2) })).status, 401, "new code releases the claim");
  assert.equal((await t.api("/badges/lookup", { method: "POST", body: { code } })).status, 404, "old code stops working");
  const newCode = renewed.data.badgeCode.replace("-", "");
  assert.notEqual(newCode, code);
  assert.equal(renewed.data.printedAt, null, "needs printing again");
  await claimAs(t.api, newCode);

  // Void hides the person and ends the session; restore lets them claim again.
  const vcode = await codeOf(t.pool, "p13@example.com");
  const vtoken = await claimAs(t.api, vcode);
  const { rows: v } = await t.pool.query(`SELECT id FROM conference_registrants WHERE badge_code = $1`, [vcode]);
  await t.api(`/registrants/${v[0].id}/void`, { method: "POST", admin: true });
  assert.equal((await t.api("/attendee/me", { headers: auth(vtoken) })).status, 401);
  assert.equal((await t.api("/badges/lookup", { method: "POST", body: { code: vcode } })).status, 404);
  await t.api(`/registrants/${v[0].id}/restore`, { method: "POST", admin: true });
  assert.equal((await t.api("/badges/lookup", { method: "POST", body: { code: vcode } })).status, 200);

  const events = await t.api(`/registrants/${id}/events`, { admin: true });
  assert.deepEqual(events.data.events.map((e) => e.event).reverse(),
    ["imported", "claimed", "released", "claimed", "code_regenerated", "claimed"]);
  assert.ok(events.data.events.some((e) => e.event === "released"));
  assert.ok(events.data.events.some((e) => e.event === "code_regenerated"));
});

test("a voting token or a forged token is not an attendee session", async () => {
  for (const bad of ["", "v1.aaaaaaaaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "nonsense"]) {
    assert.equal((await t.api("/attendee/me", { headers: auth(bad) })).status, 401);
  }
  // A real session for conference 1 is not valid for conference 2.
  const token = await claimAs(t.api, await codeOf(t.pool, "p14@example.com"));
  assert.equal((await t.api("/attendee/me", { headers: auth(token), conferenceId: 2 })).status, 401);
});
