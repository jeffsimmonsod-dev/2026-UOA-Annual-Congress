// DB-backed: exhibitor accounts, sign-in, lead-use agreement, lead scans, isolation, export.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { claimAs, codeOf, importRows, startServer } from "../badges/harness.mjs";

let t;
const ex = (token) => ({ "x-exhibitor-token": token });
const att = (token) => ({ "x-attendee-token": token });
const tok = {};
let acme, beta;

before(async () => {
  t = await startServer({ routes: ["registrants", "attendee", "exhibitors"], env: { BADGE_CLAIM_FAILURE_DELAY_MS: "1" } });
  await importRows(t.api, ["hidden", "name", "full"].map((who) => ({
    firstName: who, lastName: "Smith, Jr.", email: `${who}@example.com`, phone: "801-555-0100",
    practice: `${who} "Eye" Care, Inc.`, city: "Salt Lake City", state: "UT",
  })));
  for (const level of ["hidden", "name", "full"]) tok[level] = await claimAs(t.api, await codeOf(t.pool, `${level}@example.com`), level);
  acme = (await t.api("/exhibitors", { method: "POST", admin: true, body: { companyName: "Acme Optics", contactEmail: "rep@acme.test" } })).data;
  beta = (await t.api("/exhibitors", { method: "POST", admin: true, body: { companyName: "Beta Lenses" } })).data;
});
after(async () => {
  await t?.stop();
});

async function login(code) {
  const res = await t.api("/exhibitor/login", { method: "POST", body: { code } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.exhibitorToken;
}
const lead = async (token, who, extra = {}) =>
  t.api("/exhibitor/leads", { method: "POST", headers: ex(token), body: { code: `UOA1:1:${await codeOf(t.pool, `${who}@example.com`)}`, ...extra } });
const accept = (token) => t.api("/exhibitor/agreement/accept", { method: "POST", headers: ex(token), body: { version: "2026-12-16", agreed: true } });

test("access code is shown once and stored only as a hash", async () => {
  assert.match(acme.accessCode, /^[2-9A-Z]{5}-[2-9A-Z]{5}$/);
  const { rows } = await t.pool.query(`SELECT * FROM conference_exhibitors WHERE id = $1`, [acme.exhibitor.id]);
  const plain = acme.accessCode.replace("-", "");
  assert.ok(!JSON.stringify(rows[0]).includes(plain), "no plain code in the database");
  const list = await t.api("/exhibitors", { admin: true });
  assert.ok(!JSON.stringify(list.data).includes(plain), "never returned again");
  assert.equal((await t.api("/exhibitors", { method: "POST", body: { companyName: "X" } })).status, 401, "admin PIN required");
});

test("scans and exports are refused until the agreement is accepted; acceptance time and version are stored", async () => {
  const token = await login(acme.accessCode.toLowerCase());
  const before = await lead(token, "name");
  assert.equal(before.status, 403);
  assert.equal(before.data.code, "agreement_required");
  assert.equal((await t.api("/exhibitor/leads/export", { headers: ex(token), raw: true })).status, 403);
  const text = await t.api("/exhibitor/agreement");
  assert.equal(text.data.items.length, 7);
  assert.match(text.data.items[6].text, /uoa@utaheyedoc\.org/);
  assert.equal((await t.api("/exhibitor/agreement/accept", { method: "POST", headers: ex(token), body: { version: "old", agreed: true } })).status, 400);
  assert.equal((await t.api("/exhibitor/agreement/accept", { method: "POST", headers: ex(token), body: { version: "2026-12-16" } })).status, 400, "checkbox required");
  assert.equal((await accept(token)).status, 200);
  const { rows } = await t.pool.query(`SELECT agreement_version, agreement_accepted_at FROM conference_exhibitors WHERE id = $1`, [acme.exhibitor.id]);
  assert.equal(rows[0].agreement_version, "2026-12-16");
  assert.ok(rows[0].agreement_accepted_at instanceof Date);
  tok.acme = token;
});

test("Hidden creates no lead; Name only has empty email/phone; Full has them", async () => {
  const hidden = await lead(tok.acme, "hidden");
  assert.deepEqual(hidden.data, { saved: false, card: { sharing: false } });
  const name = await lead(tok.acme, "name", { note: "Asked about scleral lenses", rating: "Hot" });
  assert.equal(name.data.saved, true);
  assert.equal(name.data.lead.email, null);
  assert.equal(name.data.lead.phone, null);
  assert.equal(name.data.lead.rating, "hot");
  const full = await lead(tok.acme, "full");
  assert.equal(full.data.lead.email, "full@example.com");
  const { rows } = await t.pool.query(`SELECT first_name, email, phone, privacy_level_at_scan FROM conference_exhibitor_leads ORDER BY id`);
  assert.deepEqual(rows, [
    { first_name: "name", email: null, phone: null, privacy_level_at_scan: "name" },
    { first_name: "full", email: "full@example.com", phone: "801-555-0100", privacy_level_at_scan: "full" },
  ]);
  // The attendee sees the company under "People who scanned me".
  const seen = await t.api("/attendee/scanned-me", { headers: att(tok.name) });
  assert.deepEqual(seen.data.scans.map((s) => [s.kind, s.name]), [["exhibitor", "Acme Optics"]]);
  const hiddenSeen = await t.api("/attendee/scanned-me", { headers: att(tok.hidden) });
  assert.equal(hiddenSeen.data.scans.length, 0);
});

test("rescanning updates instead of duplicating; snapshot unchanged when the attendee later changes level", async () => {
  const again = await lead(tok.acme, "name", { rating: "warm" });
  assert.equal(again.data.lead.note, "Asked about scleral lenses", "note kept");
  assert.equal(again.data.lead.rating, "warm");
  await t.api("/attendee/privacy", { method: "PUT", headers: att(tok.full), body: { level: "hidden" } });
  const { rows } = await t.pool.query(`SELECT email, privacy_level_at_scan FROM conference_exhibitor_leads WHERE first_name = 'full'`);
  assert.deepEqual(rows[0], { email: "full@example.com", privacy_level_at_scan: "full" }, "no recall (spec 5.5 default)");
  // A new scan while Hidden records nothing and leaves the old copy alone.
  assert.deepEqual((await lead(tok.acme, "full")).data, { saved: false, card: { sharing: false } });
  const { rows: count } = await t.pool.query(`SELECT COUNT(*)::int AS n FROM conference_exhibitor_leads`);
  assert.equal(count[0].n, 2);
  await t.api("/attendee/privacy", { method: "PUT", headers: att(tok.full), body: { level: "full" } });
});

test("two exhibitors cannot see each other's leads, even with forged ids", async () => {
  const betaToken = await login(beta.accessCode);
  await accept(betaToken);
  const mine = await t.api("/exhibitor/leads", { headers: ex(betaToken) });
  assert.equal(mine.data.leads.length, 0);
  const acmeLeads = (await t.api("/exhibitor/leads", { headers: ex(tok.acme) })).data.leads;
  const forged = await t.api(`/exhibitor/leads/${acmeLeads[0].id}`, {
    method: "PATCH", headers: { ...ex(betaToken), "x-exhibitor-id": String(acme.exhibitor.id) }, body: { note: "hijack", exhibitorId: acme.exhibitor.id },
  });
  assert.equal(forged.status, 404);
  const csv = await t.api(`/exhibitor/leads/export?exhibitorId=${acme.exhibitor.id}`, { headers: ex(betaToken), raw: true });
  assert.equal(csv.text.trim().split("\r\n").length, 1, "header only");
  // Beta scanning the same person gets its own copy.
  await lead(betaToken, "name");
  assert.equal((await t.api("/exhibitor/leads", { headers: ex(betaToken) })).data.leads.length, 1);
  assert.equal((await t.api("/exhibitor/leads", { headers: ex(tok.acme) })).data.leads.length, 2);
  const totals = await t.api("/exhibitors/scan-totals", { admin: true });
  assert.equal(totals.data.totalLeads, 3);
  assert.equal(totals.data.attendeesScannedByExhibitors, 2);
  assert.ok(!JSON.stringify(totals.data).includes("@example.com"), "counts only");
});

test("CSV export: columns, commas/quotes/accents, empty email for Name only, formula-safe", async () => {
  await t.api(`/exhibitor/leads/${(await t.api("/exhibitor/leads", { headers: ex(tok.acme) })).data.leads[1].id}`, {
    method: "PATCH", headers: ex(tok.acme), body: { note: "=HYPERLINK(\"http://x\") café" },
  });
  const csv = await t.api("/exhibitor/leads/export", { headers: ex(tok.acme), raw: true });
  assert.equal(csv.status, 200);
  const lines = csv.text.replace(/^\uFEFF/, "").trim().split("\r\n");
  assert.equal(lines[0], '"scanned_at","first_name","last_name","practice","city","email","phone","rating","note","privacy_level_at_scan"');
  assert.ok(lines.some((l) => l.includes('"name","Smith, Jr.","name ""Eye"" Care, Inc.","Salt Lake City","",""')));
  assert.ok(csv.text.includes(`"'=HYPERLINK(""http://x"") café"`));
  const admin = await t.api(`/exhibitors/${acme.exhibitor.id}/leads/export`, { admin: true, raw: true });
  assert.equal(admin.text, csv.text);
});

test("disable, regenerate and log out end sessions on the next call; wrong codes are limited per IP", async () => {
  const a2 = await login(acme.accessCode);
  await t.api(`/exhibitors/${acme.exhibitor.id}/disable`, { method: "POST", admin: true });
  assert.equal((await t.api("/exhibitor/me", { headers: ex(a2) })).status, 401);
  assert.equal((await t.api("/exhibitor/login", { method: "POST", body: { code: acme.accessCode } })).status, 401);
  await t.api(`/exhibitors/${acme.exhibitor.id}/enable`, { method: "POST", admin: true });
  assert.equal((await t.api("/exhibitor/me", { headers: ex(a2) })).status, 401, "disable signed the phone out; enable does not bring it back");
  const { rows: rev } = await t.pool.query(`SELECT COUNT(*)::int AS open FROM conference_exhibitor_sessions WHERE exhibitor_id = $1 AND revoked_at IS NULL`, [acme.exhibitor.id]);
  assert.equal(rev[0].open, 0, "every session of the company was revoked on disable");
  const a3 = await login(acme.accessCode);
  const regen = await t.api(`/exhibitors/${acme.exhibitor.id}/regenerate`, { method: "POST", admin: true });
  assert.notEqual(regen.data.accessCode, acme.accessCode);
  assert.equal((await t.api("/exhibitor/me", { headers: ex(a3) })).status, 401, "old sessions revoked");
  assert.equal((await t.api("/exhibitor/login", { method: "POST", body: { code: acme.accessCode } })).status, 401, "old code dead");
  const a4 = await login(regen.data.accessCode);
  assert.equal((await t.api("/exhibitor/me", { headers: ex(a4) })).data.agreementAccepted, true, "acceptance belongs to the company account");
  await t.api("/exhibitor/logout", { method: "POST", headers: ex(a4) });
  assert.equal((await t.api("/exhibitor/me", { headers: ex(a4) })).status, 401);
  // An attendee or admin token is not an exhibitor session.
  assert.equal((await t.api("/exhibitor/leads", { headers: ex(tok.name) })).status, 401);

  const ip = "203.0.113.50";
  const statuses = [];
  for (let i = 0; i < 65; i++) statuses.push((await t.api("/exhibitor/login", { method: "POST", ip, body: { code: "ZZZZZ-ZZZZZ" } })).status);
  assert.deepEqual([statuses.filter((s) => s === 401).length, statuses.filter((s) => s === 429).length], [60, 5]);
  assert.equal((await t.api("/exhibitor/login", { method: "POST", ip: "198.51.100.9", body: { code: regen.data.accessCode } })).status, 200);
});

test("2,000 leads export in under 10 seconds", async () => {
  const rows = Array.from({ length: 2000 }, (_, i) => ({ firstName: `Zoë ${i}`, lastName: `O'Neil, ${i}`, email: `bulk${i}@example.com`, practice: "Vision, \"Plus\"", city: "Provo" }));
  for (let i = 0; i < rows.length; i += 500) await importRows(t.api, rows.slice(i, i + 500));
  const fresh = await t.api("/exhibitors", { method: "POST", admin: true, body: { companyName: "Bulk Co" } });
  // Seed leads directly in the throwaway DB (2,000 scans through the API would hit the per-session hourly cap by design).
  await t.pool.query(
    `INSERT INTO conference_exhibitor_leads (conference_id, exhibitor_id, registrant_id, first_name, last_name, practice, city, privacy_level_at_scan)
     SELECT 1, $1, id, first_name, last_name, practice, city, 'name' FROM conference_registrants WHERE email LIKE 'bulk%'`,
    [fresh.data.exhibitor.id],
  );
  const token = await login(fresh.data.accessCode);
  await accept(token);
  const started = Date.now();
  const csv = await t.api("/exhibitor/leads/export", { headers: ex(token), raw: true });
  const ms = Date.now() - started;
  assert.equal(csv.text.trim().split("\r\n").length, 2001);
  assert.ok(ms < 10_000, `${ms} ms`);
  console.log(`# 2,000-lead export: ${ms} ms, ${csv.text.length} bytes`);
});
