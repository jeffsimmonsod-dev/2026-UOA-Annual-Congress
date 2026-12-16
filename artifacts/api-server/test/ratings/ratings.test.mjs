// DB-backed suite for course ratings (signed token, secret-ballot safety,
// limits, admin summary). Run: DATABASE_URL=<throwaway> pnpm run test:ratings
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startRatingsServer } from "./harness.mjs";

let t;
before(async () => {
  t = await startRatingsServer();
});
after(async () => {
  await t?.stop();
});

// Conferences are used to keep each test's rate-limit counters separate:
// conference 1 = functional checks, 2 = per-token limit, 3 = room-scale test.

test("missing or made-up tokens get 401 and save nothing", async () => {
  for (const bad of [undefined, "", "device-1234567890", "v1.aaaaaaaaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"]) {
    const res = await t.rate("s1", bad, { rating: 5 });
    assert.equal(res.status, 401, String(bad));
    assert.equal(res.data.code, "invalid_device_token");
    const get = await t.api("/session-ratings/s1", { headers: bad === undefined ? {} : { "X-Device-Token": bad } });
    assert.equal(get.status, 401);
  }
  // A real token for another conference is not valid here.
  const other = await t.token(4);
  assert.equal((await t.rate("s1", other, { rating: 5 }, 1)).status, 401);
  // Rejected before any database work: the ratings table was not even created.
  const { rows } = await t.pool.query(`SELECT to_regclass('conference_session_ratings') AS t`);
  assert.equal(rows[0].t, null);
});

test("a valid token saves; the same token upserts instead of adding a row", async () => {
  const tok = await t.token(1);
  let res = await t.rate("s1", tok, { rating: 4, comment: "  good  " });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data, { rating: 4, comment: "good" });
  res = await t.rate("s1", tok, { rating: 2, comment: null });
  assert.deepEqual(res.data, { rating: 2, comment: null });
  const get = await t.api("/session-ratings/s1", { headers: { "X-Device-Token": tok } });
  assert.deepEqual(get.data, { rating: 2, comment: null });
  const { rows } = await t.pool.query(`SELECT COUNT(*)::int AS n FROM conference_session_ratings WHERE session_external_id = 's1'`);
  assert.equal(rows[0].n, 1);
  // Validation still applies.
  assert.equal((await t.rate("s1", tok, { rating: 6 })).status, 400);
  assert.equal((await t.rate("s1", tok, { rating: 3, comment: "x".repeat(1001) })).status, 400);
  assert.equal((await t.rate("nope", tok, { rating: 3 })).status, 404);
});

test("the rater key is not the voting token id and cannot be matched to a ballot", async () => {
  const tok = await t.token(1);
  const id = tok.split(".")[1];
  await t.api("/voting/open", { method: "POST", admin: true });
  const vote = await t.api("/voting/submit", { method: "POST", body: { votingToken: tok, slateVote: "approve", trusteeVotes: [] } });
  assert.equal(vote.status, 200, JSON.stringify(vote.data));
  await t.api("/voting/close", { method: "POST", admin: true });
  assert.equal((await t.rate("s2", tok, { rating: 5 })).status, 200);

  const { rows: votes } = await t.pool.query(`SELECT device_id FROM congress_votes`);
  const { rows: ratings } = await t.pool.query(`SELECT * FROM conference_session_ratings`);
  assert.ok(votes.some((v) => v.device_id === `t:${id}`), "voting stores t:<id>");
  const voteIds = new Set(votes.map((v) => v.device_id));
  for (const r of ratings) {
    for (const value of Object.values(r)) {
      const text = String(value);
      assert.ok(!text.includes(id), "no rating column contains the token id");
      assert.ok(!voteIds.has(text), "no rating column equals a congress_votes.device_id");
    }
    assert.ok(!("device_token" in r), "fresh table has no device_token column");
    assert.match(r.rater_key, /^[A-Za-z0-9_-]{43}$/);
  }
});

test("admin summary counts and averages ratings and lists comments", async () => {
  const a = await t.token(1);
  const b = await t.token(1);
  await t.rate("s3", a, { rating: 5, comment: "=HYPERLINK(\"x\")" });
  await t.rate("s3", b, { rating: 2 });
  assert.equal((await t.api("/session-ratings/admin")).status, 403);
  const res = await t.api("/session-ratings/admin", { admin: true });
  assert.equal(res.status, 200);
  const s3 = res.data.sessions.find((s) => s.sessionId === "s3");
  assert.equal(s3.ratingCount, 2);
  assert.equal(s3.averageRating, 3.5);
  assert.equal(s3.comments.length, 1);
  assert.equal(s3.comments[0].comment, "=HYPERLINK(\"x\")", "stored as typed; the CSV export neutralizes it");
  const s5 = res.data.sessions.find((s) => s.sessionId === "s5");
  assert.equal(s5.ratingCount, 0);
  assert.equal(s5.averageRating, null);
  // Other conferences' sessions are not included.
  assert.equal(res.data.sessions.length, 5);
});

test("one token is limited after 60 submissions an hour (429); others are not", async () => {
  const tok = await t.token(2);
  const statuses = [];
  for (let i = 0; i < 100; i++) {
    statuses.push((await t.rate(`s${(i % 5) + 1}`, tok, { rating: (i % 5) + 1 }, 2)).status);
  }
  assert.equal(statuses.filter((s) => s === 200).length, 60);
  assert.ok(statuses.slice(0, 60).every((s) => s === 200));
  assert.ok(statuses.slice(60).every((s) => s === 429));
  const other = await t.token(2);
  assert.equal((await t.rate("s1", other, { rating: 3 }, 2)).status, 200);
});

test("room scale: 300 tokens on one IP, 5 ratings each within a minute, all succeed", async () => {
  const tokens = [];
  for (let i = 0; i < 300; i++) tokens.push(await t.token(3));
  const started = Date.now();
  const results = await Promise.all(tokens.map(async (tok) => {
    const out = [];
    for (const s of ["s1", "s2", "s3", "s4", "s5"]) out.push((await t.rate(s, tok, { rating: 4 }, 3)).status);
    return out;
  }));
  const elapsed = Date.now() - started;
  const flat = results.flat();
  assert.equal(flat.length, 1500);
  assert.equal(flat.filter((s) => s === 200).length, 1500, `statuses: ${JSON.stringify(Object.groupBy?.(flat, (s) => s) ?? {})}`);
  assert.ok(elapsed < 60_000, `took ${elapsed} ms`);
  const { rows } = await t.pool.query(`SELECT COUNT(*)::int AS n FROM conference_session_ratings WHERE conference_id = 3`);
  assert.equal(rows[0].n, 1500);
  // The per-IP backstop (1500 saves) is now full: the next save is refused
  // with the friendly message, and the refusal itself did not save anything.
  const extra = await t.rate("s1", await t.token(3), { rating: 1 }, 3);
  assert.equal(extra.status, 429);
  assert.match(extra.data.error, /Lots of people are rating right now/);
  console.log(`# room-scale: 1500 ratings from 300 tokens on one IP in ${elapsed} ms`);
});
