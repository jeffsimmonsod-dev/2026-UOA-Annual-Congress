// Load check on a local server: shared venue Wi-Fi (one IP) and wrong-code protection.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { importRows, startServer } from "./harness.mjs";

let t;
before(async () => {
  t = await startServer({ routes: ["registrants", "attendee"], env: { BADGE_CLAIM_FAILURE_DELAY_MS: "300" } });
  const rows = Array.from({ length: 310 }, (_, i) => ({ firstName: `F${i}`, lastName: `L${i}`, email: `load${i}@example.com` }));
  await importRows(t.api, rows.slice(0, 300));
  await importRows(t.api, rows.slice(300));
});
after(async () => {
  await t?.stop();
});

const VENUE = "203.0.113.10";

test("300 successful claims from one IP (venue Wi-Fi) all succeed", async () => {
  const { rows } = await t.pool.query(`SELECT badge_code FROM conference_registrants ORDER BY id LIMIT 300`);
  const started = Date.now();
  const results = [];
  for (let i = 0; i < rows.length; i += 30) {
    // 30 phones at a time, all behind the same IP.
    results.push(...(await Promise.all(rows.slice(i, i + 30).map((r) =>
      t.api("/badges/claim", { method: "POST", ip: VENUE, body: { code: `UOA1:1:${r.badge_code}` } })))));
  }
  const elapsed = Date.now() - started;
  assert.equal(results.filter((r) => r.status === 200).length, 300, JSON.stringify(results.find((r) => r.status !== 200)));
  assert.ok(elapsed < 10 * 60 * 1000);
  console.log(`# 300 claims from one IP: all succeeded in ${elapsed} ms`);
});

test("200 wrong codes from one IP: the first 150 fail normally, the rest get 429; other networks are unaffected", async () => {
  const wrong = Array.from({ length: 200 }, (_, i) => `ZZZZ${String(i).padStart(4, "Z").replace(/[01]/g, "Z")}`);
  const statuses = [];
  for (let i = 0; i < wrong.length; i += 20) {
    statuses.push(...(await Promise.all(wrong.slice(i, i + 20).map((code) =>
      t.api("/badges/claim", { method: "POST", ip: VENUE, body: { code } })).map((p) => p.then((r) => r.status)))));
  }
  const notFound = statuses.filter((s) => s === 404).length;
  const blocked = statuses.filter((s) => s === 429).length;
  assert.ok(notFound >= 150 && notFound <= 170, `404s: ${notFound}`); // concurrent requests can overshoot the ceiling a little
  assert.equal(notFound + blocked, 200);
  assert.ok(blocked >= 30);

  const { rows } = await t.pool.query(`SELECT badge_code FROM conference_registrants WHERE claimed_at IS NULL ORDER BY id LIMIT 2`);
  // Chosen behavior: while the venue IP is over the failure ceiling, a correct
  // code from that IP is also held back (at most 10 minutes, see badgeClaimLimits.ts).
  const sameIp = await t.api("/badges/claim", { method: "POST", ip: VENUE, body: { code: rows[0].badge_code } });
  assert.equal(sameIp.status, 429);
  assert.match(sameIp.data.error, /wait a few minutes/);
  assert.equal(sameIp.headers?.get?.("retry-after") ?? "600", "600");
  // Another network is not affected; and the held-back badge is still unclaimed.
  const otherIp = await t.api("/badges/claim", { method: "POST", ip: "198.51.100.7", body: { code: rows[0].badge_code } });
  assert.equal(otherIp.status, 200);
  // Lookups are held back too, so the block cannot be dodged by switching endpoints.
  assert.equal((await t.api("/badges/lookup", { method: "POST", ip: VENUE, body: { code: rows[1].badge_code } })).status, 429);
});
