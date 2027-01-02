// DB-backed: sponsor and exhibitor report, anonymous counting, joining records by
// hand, and the membership / PAC settings. THROWAWAY DATABASE_URL only.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { claimAs, codeOf, importRows, startServer } from "../badges/harness.mjs";

let t;
let exhibitor;
before(async () => {
  t = await startServer({
    routes: ["registrants", "attendee", "exhibitors", "partners", "conferences", "booths"],
    env: { LISTING_COUNTS_PER_IP_PER_10_MIN: "40", BADGE_CLAIM_FAILURE_DELAY_MS: "1" },
    prepare: (pool) => pool.query(`
      ALTER TABLE conferences ADD COLUMN organization TEXT NOT NULL DEFAULT 'UOA', ADD COLUMN dates TEXT, ADD COLUMN location TEXT, ADD COLUMN primary_color TEXT,
        ADD COLUMN primary_dark_color TEXT, ADD COLUMN secondary_color TEXT, ADD COLUMN secondary_dark_color TEXT, ADD COLUMN accent_color TEXT,
        ADD COLUMN accent_foreground_color TEXT, ADD COLUMN logo_url TEXT, ADD COLUMN feature_voting BOOLEAN DEFAULT FALSE, ADD COLUMN feature_photos BOOLEAN DEFAULT FALSE,
        ADD COLUMN feature_exhibit_hall BOOLEAN DEFAULT FALSE, ADD COLUMN published BOOLEAN DEFAULT TRUE, ADD COLUMN created_at TIMESTAMPTZ DEFAULT NOW();
      SELECT setval(pg_get_serial_sequence('conferences', 'id'), 50)`),
  });
  // The routes create their tables when they load; wait for the last ones.
  for (let i = 0; i < 100; i += 1) {
    const { rows } = await t.pool.query(`SELECT to_regclass('conference_sponsors') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'congress_booth_visits' AND column_name = 'email_consent') AND EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'conferences' AND column_name = 'support_card_on_home') AS ok`);
    if (rows[0].ok) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await new Promise((resolve) => setTimeout(resolve, 300)); // conference 1's seed
  await t.pool.query("DELETE FROM conference_sponsors");
  await t.pool.query(`INSERT INTO conference_sponsors (conference_id, external_id, name, tier, website) VALUES
    (1, 'sp1', 'Bausch + Lomb', 'gold', 'https://example.com'), (1, 'sp2', 'VSP Vision', 'platinum', 'https://example.com'), (1, 'sp3', 'Quiet Co', 'silver', NULL), (2, 'sp1', 'Other Event', 'gold', NULL)`);
  await t.pool.query(`INSERT INTO congress_booths (id, conference_id, name, company, booth_number, secret_token) VALUES
    (11, 1, 'b', 'Bausch+Lomb, Inc.', '098', 'a'), (12, 1, 'v', 'VSP', '207', 'b'), (13, 1, 'x', 'Alcon', '312', 'c')`);
  await t.pool.query(`INSERT INTO congress_attendees (id, conference_id, token) VALUES (1, 1, 'a1'), (2, 1, 'a2')`);
  await t.pool.query(`INSERT INTO congress_booth_visits (booth_id, attendee_id, visited_at) 
    SELECT b, a, at::timestamptz AT TIME ZONE current_setting('TimeZone')
    FROM (VALUES (11, 1, '2027-06-11 20:00Z'), (11, 2, '2027-06-12 20:00Z'), (12, 1, '2027-06-12 05:30Z'), (13, 1, '2027-06-12 20:00Z')) AS v(b, a, at)`);
  exhibitor = (await t.api("/exhibitors", { method: "POST", admin: true, body: { companyName: "Bausch & Lomb" } })).data;
});
after(async () => { await t?.stop(); });

const count = (body, more = {}) => t.api("/partners/count", { method: "POST", body, ...more });
const report = async (query = "") => (await t.api(`/partners/report${query}`, { admin: true })).data;
const row = (data, name) => data.partners.find((p) => p.name === name);
const numbers = (p) => [p.listingViews, p.linkTaps, p.passportScans, p.leads];

test("listing views and link taps are counted without anything about the attendee", async () => {
  for (const body of [{ event: "view", sponsorId: "sp1" }, { event: "view", sponsorId: "sp1" }, { event: "link", sponsorId: "sp1" }, { event: "view", company: "Bausch+Lomb", booth: "98" }, { event: "view", company: "Alcon", booth: "411" }]) {
    assert.equal((await count(body)).status, 204);
  }
  const columns = (await t.pool.query(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'conference_partner_stats'`)).rows.map((r) => r.c).sort();
  assert.deepEqual(columns, ["conference_id", "count", "day", "metric", "record_key"]);
  const data = await report();
  assert.deepEqual(numbers(row(data, "Bausch + Lomb")).slice(0, 2), [3, 1]);
  assert.equal(row(data, "Alcon").listingViews, 1, "the name shown decides, not an outdated booth number");
});

test("unknown listings are ignored and bad requests refused", async () => {
  const before = (await report()).totals.listingViews;
  for (const body of [{ event: "view", sponsorId: "nope" }, { event: "view", company: "Made Up", booth: "098" }, { event: "view", company: "", booth: "" }]) assert.equal((await count(body)).status, 204);
  assert.equal((await report()).totals.listingViews, before);
  for (const body of [{}, { event: "view" }, { event: "buy", sponsorId: "sp1" }, { event: "view", sponsorId: 1 }]) assert.equal((await count(body)).status, 400);
});

test("one row per company, with scans, leads and conference totals", async () => {
  await importRows(t.api, [{ firstName: "Pat", lastName: "Lee", email: "pat@example.com" }]);
  await claimAs(t.api, await codeOf(t.pool, "pat@example.com"), "full");
  const registrant = (await t.pool.query("SELECT id FROM conference_registrants LIMIT 1")).rows[0].id;
  await t.pool.query(`INSERT INTO conference_exhibitor_leads (conference_id, exhibitor_id, registrant_id, first_name, last_name, email, privacy_level_at_scan, scanned_at)
    VALUES (1, $1, $2, 'Pat', 'Lee', 'pat@example.com', 'full', '2027-06-12 20:00Z')`, [exhibitor.exhibitor.id, registrant]);
  const data = await report();
  const bausch = row(data, "Bausch + Lomb");
  assert.deepEqual([bausch.tier, bausch.records.map((r) => r.kind), ...numbers(bausch)], ["gold", ["sponsor", "booth", "exhibitor"], 3, 1, 2, 1]);
  assert.deepEqual(numbers(row(data, "Quiet Co")), [0, 0, null, null], "no booth and no lead account: not applicable, not zero");
  assert.deepEqual(data.totals, { companies: 5, listingViews: 4, linkTaps: 1, passportScans: 4, attendeesInExhibitHall: 2, leads: 1 });
  assert.equal(data.leadsDeleteOn, "2027-07-13T03:00:00-06:00");
  const text = JSON.stringify(data);
  for (const personal of ["Pat", "pat@example.com", "a1"]) assert.equal(text.includes(personal), false, personal);
});

test("dates are Mountain Time days, both ends included", async () => {
  const day = await report("?from=2027-06-12&to=2027-06-12");
  assert.deepEqual([row(day, "Bausch + Lomb").passportScans, row(day, "VSP").passportScans, day.totals.leads], [1, 0, 1], "11:30 PM on June 11 in Utah is June 11");
  assert.equal(row(await report("?to=2027-06-11"), "VSP").passportScans, 1);
  for (const bad of ["?from=2027-02-30", "?from=x", "?from=2027-06-13&to=2027-06-12"]) assert.equal((await t.api(`/partners/report${bad}`, { admin: true })).status, 400, bad);
});

test("staff can join records with different names, and undo it", async () => {
  const join = (record, joinTo) => t.api("/partners/join", { method: "PUT", admin: true, body: { record, joinTo } });
  assert.equal((await join("booth:12", "sponsor:sp2")).status, 200);
  let data = await report();
  assert.equal(row(data, "VSP"), undefined);
  assert.deepEqual([row(data, "VSP Vision").passportScans, row(data, "VSP Vision").records[1].joinedByHand], [1, true]);
  await join("booth:11", "booth:11"); // keep separate although the names match
  data = await report();
  assert.deepEqual([row(data, "Bausch + Lomb").passportScans, row(data, "Bausch+Lomb, Inc.").passportScans], [null, 2]);
  await join("booth:11", null); await join("booth:12", null);
  data = await report();
  assert.deepEqual([row(data, "Bausch + Lomb").passportScans, row(data, "VSP").passportScans], [2, 1]);
  for (const body of [{ record: "x", joinTo: null }, { record: "booth:1" }]) assert.equal((await t.api("/partners/join", { method: "PUT", admin: true, body })).status, 400);
});

test("after the scheduled cleanup, leads show as not available instead of 0", async () => {
  await t.pool.query(`CREATE TABLE IF NOT EXISTS conference_retention_runs (id SERIAL PRIMARY KEY, conference_id INT, rule_id TEXT, trigger TEXT, counts JSONB, ran_at TIMESTAMPTZ DEFAULT NOW())`);
  await t.pool.query(`INSERT INTO conference_retention_runs (conference_id, rule_id) VALUES (1, 'exhibitor_leads_deleted')`);
  await t.pool.query("DELETE FROM conference_exhibitor_leads");
  const data = await report();
  assert.ok(data.leadsDeletedAt);
  assert.deepEqual([row(data, "Bausch + Lomb").leads, data.totals.leads], [null, null]);
});

test("the report and joining need the admin PIN; other events see only their own", async () => {
  assert.equal((await t.api("/partners/report")).status, 401);
  assert.equal((await t.api("/partners/join", { method: "PUT", body: { record: "booth:1", joinTo: null } })).status, 401);
  const other = (await t.api("/partners/report", { admin: true, conferenceId: 2 })).data;
  assert.deepEqual(other.partners.map((p) => [p.name, p.listingViews]), [["Other Event", 0]]);
});

test("a script can't run the numbers up without end", async () => {
  let refused = 0;
  for (let i = 0; i < 45; i += 1) if ((await count({ event: "view", sponsorId: "sp3" }, { ip: "9.9.9.9" })).status === 429) refused += 1;
  assert.equal(refused, 5);
});

test("membership and PAC settings: saved, blank hides, only web links, kept when cloning", async () => {
  const patch = (body) => t.api("/conferences/1", { method: "PATCH", admin: true, body });
  const config = async (id = 1) => (await t.api(`/conferences/${id}/config`, { admin: true })).data;
  assert.deepEqual([(await config()).membershipUrl, (await config()).pacUrl, (await config()).supportCardOnHome], [null, null, false]);
  const settings = { membershipUrl: " https://example.org/join ", membershipButtonText: "Join UOA", membershipMessage: "Hi", pacUrl: "https://example.org/pac", supportCardOnHome: true };
  assert.equal((await patch(settings)).status, 200);
  let now = await config();
  assert.deepEqual([now.membershipUrl, now.membershipButtonText, now.pacUrl, now.pacButtonText, now.supportCardOnHome], ["https://example.org/join", "Join UOA", "https://example.org/pac", null, true]);
  for (const bad of [{ pacUrl: "javascript:alert(1)" }, { membershipUrl: "example.org" }, { pacButtonText: "x".repeat(41) }, { pacMessage: "x".repeat(301) }, { pacMessage: 5 }]) assert.equal((await patch(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await t.api("/conferences/1", { method: "PATCH", body: { pacUrl: "https://evil.example" } })).status, 401);
  await patch({ pacUrl: "  " });
  now = await config();
  assert.deepEqual([now.pacUrl, now.membershipUrl], [null, "https://example.org/join"]);
  await patch({ name: "Renamed" });
  assert.equal((await config()).membershipUrl, "https://example.org/join", "saving other settings leaves them alone");
  const clone = await t.api("/conferences/1/clone", { method: "POST", admin: true, body: { name: "Next year" } });
  assert.equal(clone.status, 201, JSON.stringify(clone.data));
  assert.deepEqual([(await config(clone.data.conference.id)).membershipUrl, (await config(clone.data.conference.id)).supportCardOnHome], ["https://example.org/join", true]);
});
