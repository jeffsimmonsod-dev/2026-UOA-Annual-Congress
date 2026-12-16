// DB-backed: registration import, admin list/add/edit/export, print data.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import QRCode from "qrcode";
import { importRows, startServer } from "./harness.mjs";

let t;
before(async () => {
  t = await startServer({ routes: ["registrants"], env: { BADGE_CLAIM_FAILURE_DELAY_MS: "1" } });
});
after(async () => {
  await t?.stop();
});

const people = (n, start = 0) =>
  Array.from({ length: n }, (_, i) => ({
    firstName: `First${start + i}`, lastName: `Last${start + i}`, email: `p${start + i}@example.com`,
    practice: `Practice ${(start + i) % 7}`, city: "Provo", state: "UT", credentials: "OD", attendeeType: "Attendee",
  }));

test("preview writes nothing; 300-row import creates 300 badges; the same file again creates 0 and changes 0 codes", async () => {
  const rows = people(300);
  const preview = await t.api("/registrants/import/preview", { method: "POST", admin: true, body: { rows: rows.slice(0, 300) } });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.counts.new, 300);
  const { rows: none } = await t.pool.query(`SELECT to_regclass('conference_registrants') AS t`);
  if (none[0].t) {
    const { rows: c } = await t.pool.query(`SELECT COUNT(*)::int AS n FROM conference_registrants`);
    assert.equal(c[0].n, 0, "preview wrote nothing");
  }
  const first = await importRows(t.api, rows);
  assert.equal(first.counts.new, 300);
  const { rows: codes1 } = await t.pool.query(`SELECT id, badge_code FROM conference_registrants WHERE conference_id = 1 ORDER BY id`);
  assert.equal(codes1.length, 300);
  assert.equal(new Set(codes1.map((r) => r.badge_code)).size, 300);
  for (const r of codes1) assert.match(r.badge_code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);

  const again = await importRows(t.api, rows);
  assert.equal(again.counts.new, 0);
  assert.equal(again.counts.unchanged, 300);
  const { rows: codes2 } = await t.pool.query(`SELECT id, badge_code FROM conference_registrants WHERE conference_id = 1 ORDER BY id`);
  assert.deepEqual(codes2, codes1, "no code changed");

  // An updated list: one city change, one new person, rows missing from the file are left alone.
  const updated = [{ ...rows[0], city: "Ogden" }, ...people(1, 300)];
  const third = await importRows(t.api, updated);
  assert.deepEqual([third.counts.update, third.counts.new], [1, 1]);
  const { rows: count } = await t.pool.query(`SELECT COUNT(*)::int AS n FROM conference_registrants WHERE conference_id = 1`);
  assert.equal(count[0].n, 301, "nobody deleted");
});

test("messy rows are reported per row; nothing in a rejected batch is written", async () => {
  const res = await t.api("/registrants/import/preview", {
    method: "POST", admin: true,
    body: { rows: [{ lastName: "" }, { fullName: "Zed \"Q\" O'Neil, Jr" }, { firstName: "=cmd|calc", email: "bad" }, { firstName: "Ok", practice: "=HYPERLINK(\"x\")" }] },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.rows.map((r) => r.status), ["skipped", "new", "skipped", "new"]);
  assert.match(res.data.rows[0].error, /No name/);
  assert.match(res.data.rows[2].error, /Email/);
  assert.equal((await t.api("/registrants/import/commit", { method: "POST", admin: true, body: { rows: Array(501).fill({ firstName: "x" }) } })).status, 400);
  assert.equal((await t.api("/registrants/import/commit", { method: "POST", admin: true, body: { rows: "nope" } })).status, 400);
  assert.equal((await t.api("/registrants/import/commit", { method: "POST", body: { rows: [{ firstName: "x" }] } })).status, 401, "admin PIN required");
});

test("desk add: duplicate warnings, then add; list, search and counts; edit; export has no codes", async () => {
  const dupe = await t.api("/registrants", { method: "POST", admin: true, body: { firstName: "First20", lastName: "Last20" } });
  assert.equal(dupe.status, 409);
  assert.equal(dupe.data.code, "possible_duplicate");
  const emailTaken = await t.api("/registrants", { method: "POST", admin: true, body: { firstName: "X", lastName: "Y", email: "P20@example.com" } });
  assert.equal(emailTaken.data.code, "email_exists");
  const added = await t.api("/registrants", { method: "POST", admin: true, body: { firstName: "First20", lastName: "Last20", practice: "Late Co", attendeeType: "Speaker", force: true } });
  assert.equal(added.status, 201);
  assert.equal(added.data.source, "late_add");
  assert.match(added.data.badgeCode, /^[2-9A-Z]{4}-[2-9A-Z]{4}$/);

  const list = await t.api("/registrants?q=late%20co&status=all", { admin: true });
  assert.equal(list.data.people.length, 1);
  const byCode = await t.api(`/registrants?q=${encodeURIComponent(added.data.badgeCode.toLowerCase())}`, { admin: true });
  assert.equal(byCode.data.people[0].id, added.data.id);
  const speakers = await t.api("/registrants?type=speaker", { admin: true });
  assert.ok(speakers.data.people.every((p) => p.attendeeType === "Speaker"));
  assert.ok(list.data.counts.total >= 302);

  const edit = await t.api(`/registrants/${added.data.id}`, { method: "PATCH", admin: true, body: { lastName: "Last-Twenty", email: "late@example.com" } });
  assert.equal(edit.data.lastName, "Last-Twenty");
  assert.equal((await t.api(`/registrants/${added.data.id}`, { method: "PATCH", admin: true, body: { email: "p1@example.com" } })).status, 409);

  const csv = await t.api("/registrants/export", { admin: true, raw: true });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type"), /text\/csv/);
  assert.ok(csv.text.includes("Last-Twenty"));
  assert.ok(!csv.text.includes(added.data.badgeCode) && !csv.text.includes(added.data.badgeCode.replace("-", "")), "no badge codes in the export");
});

test("print data: QR SVG encodes exactly UOA1:<conference>:<CODE>; printed only after 'Printed OK'", async () => {
  const res = await t.api("/registrants/print", { method: "POST", admin: true, body: { filter: "ids", ids: [1, 2] } });
  assert.equal(res.status, 200);
  assert.equal(res.data.badges.length, 2);
  for (const b of res.data.badges) {
    const code = b.code.replace("-", "");
    const expected = await QRCode.toString(`UOA1:1:${code}`, { type: "svg", errorCorrectionLevel: "M", margin: 0 });
    assert.equal(b.qrSvg, expected, "QR holds only the payload: no name, no email");
    assert.equal(b.printedAt, null);
  }
  const unprinted = await t.api("/registrants/print", { method: "POST", admin: true, body: { filter: "unprinted" } });
  assert.ok(unprinted.data.badges.length > 100);
  assert.equal((await t.api("/registrants/mark-printed", { method: "POST", admin: true, body: { ids: [1, 2] } })).data.marked, 2);
  const after = await t.api("/registrants?status=unprinted&pageSize=200", { admin: true });
  assert.ok(!after.data.people.some((p) => p.id === 1 || p.id === 2));
});
