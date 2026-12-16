// DB-backed: scheduled data cleanup with a test clock. Throwaway database only.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { ADMIN_PIN, claimAs, codeOf, importRows, startServer } from "../badges/harness.mjs";

let t;
let runDue;
const at = (iso) => new Date(iso);

before(async () => {
  t = await startServer({
    routes: ["registrants", "attendee", "exhibitors", "retention"],
    env: { BADGE_CLAIM_FAILURE_DELAY_MS: "1", RETENTION_SCHEDULER_IN_PROCESS: "false" },
    async prepare(pool) {
      // Tables owned by other features, in the shape the cleanup expects. Ballots and
      // Community must never be touched.
      await pool.query(`
        CREATE TABLE congress_votes (id SERIAL PRIMARY KEY, device_id TEXT NOT NULL, slate_vote TEXT NOT NULL,
          trustee_votes TEXT[] NOT NULL DEFAULT '{}', conference_id INTEGER NOT NULL DEFAULT 1);
        INSERT INTO congress_votes (device_id, slate_vote) VALUES ('t:a', 'approve'), ('t:b', 'abstain');
        CREATE TABLE community_discussions (id SERIAL PRIMARY KEY, conference_id INTEGER NOT NULL, title TEXT NOT NULL);
        INSERT INTO community_discussions (conference_id, title) VALUES (1, 'Lunch plans');
        CREATE TABLE congress_push_tokens (token TEXT NOT NULL, conference_id INTEGER NOT NULL DEFAULT 1);
        INSERT INTO congress_push_tokens VALUES ('ExponentPushToken[a]', 1), ('ExponentPushToken[b]', 1), ('ExponentPushToken[c]', 2);
        CREATE TABLE congress_push_tickets (id SERIAL PRIMARY KEY, conference_id INTEGER NOT NULL, token TEXT NOT NULL);
        INSERT INTO congress_push_tickets (conference_id, token) VALUES (1, 'ExponentPushToken[a]');
        CREATE TABLE conference_session_ratings (id SERIAL PRIMARY KEY, conference_id INTEGER NOT NULL,
          session_external_id TEXT NOT NULL, rater_key TEXT NOT NULL, rating INTEGER NOT NULL, comment TEXT,
          UNIQUE (conference_id, session_external_id, rater_key));
        INSERT INTO conference_session_ratings (conference_id, session_external_id, rater_key, rating, comment)
          VALUES (1, 's1', 'key-one', 5, 'Great'), (1, 's1', 'key-two', 3, NULL), (2, 's1', 'key-x', 4, NULL);
      `);
    },
  });
  runDue = t.modules.retention.runDueRetention;
  await importRows(t.api, ["a", "b", "c"].map((x) => ({ firstName: x, lastName: "Lee", email: `${x}@example.com`, phone: "801-555-0100", practice: "P", city: "Provo", state: "UT", credentials: "OD", attendeeType: "Speaker" })));
  await importRows(t.api, [{ firstName: "z", lastName: "Other" }], 2);
  await claimAs(t.api, await codeOf(t.pool, "a@example.com"), "full");
  // Exhibitor data straight into the throwaway DB (the exhibitor API is tested in its own suite).
  await t.api("/exhibitors", { admin: true });
  const { rows } = await t.pool.query(`INSERT INTO conference_exhibitors (conference_id, company_name, code_hash, code_hint)
    VALUES (1, 'Acme', 'h1', 'AAA') RETURNING id`);
  await t.pool.query(`INSERT INTO conference_exhibitor_sessions (id, conference_id, exhibitor_id, code_generation, expires_at)
    VALUES ('s1', 1, $1, 1, NOW() + interval '4 days')`, [rows[0].id]);
  const reg = (await t.pool.query(`SELECT id FROM conference_registrants WHERE email = 'a@example.com'`)).rows[0].id;
  await t.pool.query(`INSERT INTO conference_exhibitor_leads (conference_id, exhibitor_id, registrant_id, first_name, last_name, privacy_level_at_scan)
    VALUES (1, $1, $2, 'a', 'Lee', 'name')`, [rows[0].id, reg]);
  await t.pool.query(`INSERT INTO conference_badge_scans (conference_id, scanned_registrant_id, scanner_key, exhibitor_id) VALUES (1, $1, $2, $3)`,
    [reg, `e:${rows[0].id}`, rows[0].id]);
});
after(async () => {
  await t?.stop();
});

const runs = async () => (await t.pool.query(`SELECT rule_id, trigger, counts FROM conference_retention_runs ORDER BY id`)).rows;
const overview = async () => (await t.api("/retention", { admin: true })).data;

test("admin page: approved schedule, preview counts, nothing run yet", async () => {
  const o = await overview();
  assert.equal(o.scheduled, true);
  assert.equal(o.enabled, true);
  assert.match(o.approvedBy, /Dec 16, 2026/);
  const byId = Object.fromEntries(o.rules.map((r) => [r.id, r]));
  assert.equal(byId.contact_details_cleared.runsAt, "2027-07-13T03:00:00-06:00");
  assert.equal(byId.contact_details_cleared.status, "upcoming");
  assert.deepEqual(byId.contact_details_cleared.preview, { people: 3 });
  assert.deepEqual(byId.exhibitor_leads_deleted.preview, { leads: 1 });
  assert.deepEqual(byId.push_tokens_deleted.preview, { pushTokens: 2 });
  assert.deepEqual(byId.rating_rater_keys_dropped.preview, { ratings: 2 });
  assert.ok(!JSON.stringify(o).includes("@example.com"), "counts only");
  assert.equal((await t.api("/retention")).status, 401);
  assert.equal((await t.api("/retention", { conferenceId: 2, admin: true })).data.scheduled, false);
});

test("nothing runs before its date; on the first date only that rule runs", async () => {
  assert.deepEqual(await runDue(at("2027-06-28T02:59:00-06:00")), []);
  const ran = await runDue(at("2027-06-28T03:00:00-06:00"));
  assert.deepEqual(ran.map((r) => r.ruleId), ["exhibitor_access_closed"]);
  assert.deepEqual(ran[0].counts, { exhibitorAccounts: 1, sessionsSignedOut: 1 });
  const { rows } = await t.pool.query(`SELECT email FROM conference_registrants WHERE email = 'a@example.com'`);
  assert.equal(rows.length, 1, "contact details untouched before July 13");
  assert.deepEqual(await runDue(at("2027-07-01T12:00:00-06:00")), [], "each rule runs once");
});

test("paused: nothing is removed; a paused rule whose date passed runs after it is resumed", async () => {
  await t.api("/retention/pause", { method: "POST", admin: true, body: {} });
  assert.equal((await overview()).paused, true);
  assert.deepEqual(await runDue(at("2027-07-14T09:00:00-06:00")), [], "whole schedule paused");
  await t.api("/retention/pause", { method: "POST", admin: true, body: { ruleId: "contact_details_cleared" } });
  await t.api("/retention/resume", { method: "POST", admin: true, body: {} });
  const ran = await runDue(at("2027-07-14T09:00:00-06:00")); // missed July 13: catches up
  assert.deepEqual(ran.map((r) => r.ruleId).sort(), ["badge_codes_voided", "badge_scans_deleted", "exhibitor_accounts_deleted", "exhibitor_leads_deleted"]);
  const contact = (await overview()).rules.find((r) => r.id === "contact_details_cleared");
  assert.equal(contact.status, "paused");
  assert.deepEqual(contact.preview, { people: 3 });
  assert.equal((await t.pool.query(`SELECT COUNT(*)::int AS n FROM conference_registrants WHERE email IS NOT NULL AND conference_id = 1`)).rows[0].n, 3);

  await t.api("/retention/resume", { method: "POST", admin: true, body: { ruleId: "contact_details_cleared" } });
  const late = await runDue(at("2027-07-20T09:00:00-06:00"));
  assert.deepEqual(late.map((r) => r.ruleId), ["contact_details_cleared"]);
  assert.deepEqual(late[0].counts, { people: 3 });
});

test("results: contact details cleared, names + type kept, other event untouched, ballots and Community untouched", async () => {
  const { rows } = await t.pool.query(`SELECT * FROM conference_registrants WHERE conference_id = 1 ORDER BY id`);
  for (const r of rows) {
    for (const f of ["email", "phone", "practice", "city", "state", "credentials", "claimed_at", "claim_session_id", "privacy_confirmed_at"]) assert.equal(r[f], null, f);
    assert.equal(r.privacy_level, "hidden");
    assert.ok(r.first_name && r.last_name === "Lee", "name kept until July 2028");
    assert.equal(r.attendee_type, "Speaker");
    assert.ok(r.voided_at, "badge codes turned off");
  }
  const other = (await t.pool.query(`SELECT voided_at, first_name FROM conference_registrants WHERE conference_id = 2`)).rows[0];
  assert.deepEqual(other, { voided_at: null, first_name: "z" });
  for (const table of ["conference_exhibitor_leads", "conference_exhibitors", "conference_exhibitor_sessions", "conference_badge_scans"]) {
    assert.equal((await t.pool.query(`SELECT COUNT(*)::int AS n FROM ${table}`)).rows[0].n, 0, table);
  }
  assert.equal((await t.pool.query(`SELECT COUNT(*)::int AS n FROM congress_votes`)).rows[0].n, 2, "ballots untouched");
  assert.equal((await t.pool.query(`SELECT COUNT(*)::int AS n FROM community_discussions`)).rows[0].n, 1, "Community untouched");
  const audit = await runs();
  assert.ok(audit.every((r) => r.trigger === "scheduled"));
  assert.ok(!JSON.stringify(audit).match(/@|Lee|Provo/), "audit holds counts only");
});

test("later rules: push tokens, rater keys (ratings stay), ratings at 12 months, names in July 2028", async () => {
  const aug = await runDue(at("2027-08-12T03:00:00-06:00"));
  assert.deepEqual(aug.map((r) => r.ruleId), ["push_tokens_deleted"]);
  assert.deepEqual(aug[0].counts, { deliveryRecords: 1, pushTokens: 2 });
  assert.equal((await t.pool.query(`SELECT COUNT(*)::int AS n FROM congress_push_tokens`)).rows[0].n, 1, "other event's token kept");

  await runDue(at("2027-09-11T03:00:00-06:00"));
  const ratings = (await t.pool.query(`SELECT conference_id, rater_key, comment FROM conference_session_ratings ORDER BY id`)).rows;
  assert.ok(ratings.filter((r) => r.conference_id === 1).every((r) => r.rater_key.startsWith("dropped:")));
  assert.equal(ratings[0].comment, "Great", "ratings and comments stay");
  assert.equal(ratings[2].rater_key, "key-x");

  await runDue(at("2028-06-13T03:00:00-06:00"));
  assert.equal((await t.pool.query(`SELECT COUNT(*)::int AS n FROM conference_session_ratings WHERE conference_id = 1`)).rows[0].n, 0);
  await runDue(at("2028-07-13T03:00:00-06:00"));
  const names = (await t.pool.query(`SELECT first_name, last_name, attendee_type FROM conference_registrants WHERE conference_id = 1`)).rows;
  assert.ok(names.every((n) => n.first_name === "" && n.last_name === "" && n.attendee_type === "Speaker"));
  const o = await overview();
  assert.ok(o.rules.every((r) => r.status === "done"));
  assert.equal((await t.pool.query(`SELECT COUNT(*)::int AS n FROM congress_votes`)).rows[0].n, 2, "ballots still untouched");
});

test("manual run needs CLEAR and the PIN typed again, and only for a rule whose date has come", async () => {
  const body = { ruleId: "contact_details_cleared", confirm: "CLEAR", pin: ADMIN_PIN };
  assert.equal((await t.api("/retention/run", { method: "POST", admin: true, body: { ...body, confirm: "clear" } })).status, 400);
  assert.equal((await t.api("/retention/run", { method: "POST", admin: true, body: { ...body, pin: "wrong-pin-value" } })).status, 401);
  assert.equal((await t.api("/retention/run", { method: "POST", admin: true, body: { ...body, ruleId: "drop_ballots" } })).status, 400);
  // The real clock is before every 2027 date.
  assert.equal((await t.api("/retention/run", { method: "POST", admin: true, body })).status, 409);
  assert.equal((await t.api("/retention/run", { method: "POST", body })).status, 401, "admin PIN header required");
});

test("emergency off switch and the cron endpoint", async () => {
  process.env.RETENTION_TOOL_ENABLED = "false";
  await t.pool.query(`DELETE FROM conference_retention_runs WHERE rule_id = 'badge_scans_deleted'`); // throwaway DB: pretend it never ran
  assert.deepEqual(await runDue(at("2027-07-20T09:00:00-06:00")), []);
  delete process.env.RETENTION_TOOL_ENABLED;
  const cron = await t.api("/retention/run-scheduled", { method: "POST", admin: true });
  assert.equal(cron.status, 200);
  assert.deepEqual(cron.data.ran, [], "real clock: nothing due in 2026");
  assert.equal((await t.api("/retention/run-scheduled", { method: "POST" })).status, 401);
});
