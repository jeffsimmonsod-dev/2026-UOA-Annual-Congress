// An already-created ratings table with the earlier PR #6 layout
// (device_token NOT NULL, unique on device_token) must keep working.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startRatingsServer } from "./harness.mjs";

let t;
before(async () => {
  t = await startRatingsServer({
    async prepare(pool) {
      await pool.query(`
        CREATE TABLE conference_session_ratings (
          id SERIAL PRIMARY KEY,
          conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
          session_external_id TEXT NOT NULL,
          device_token TEXT NOT NULL,
          rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
          comment TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (conference_id, session_external_id, device_token)
        )`);
      // An old, unverified rating made with a made-up device id.
      await pool.query(
        `INSERT INTO conference_session_ratings (conference_id, session_external_id, device_token, rating, comment)
         VALUES (1, 's1', 'made-up-device-id', 1, 'old unverified')`,
      );
    },
  });
});
after(async () => {
  await t?.stop();
});

test("legacy table: new ratings save and upsert; old unverified rows are left out of the summary", async () => {
  const tok = await t.token(1);
  assert.equal((await t.rate("s1", tok, { rating: 5, comment: "new" })).status, 200);
  assert.equal((await t.rate("s1", tok, { rating: 4, comment: "newer" })).status, 200);
  const { rows } = await t.pool.query(`SELECT device_token, rater_key, rating FROM conference_session_ratings ORDER BY id`);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].device_token, "made-up-device-id", "old row kept, not deleted");
  assert.equal(rows[1].device_token, null);
  assert.ok(rows[1].rater_key);
  assert.equal(rows[1].rating, 4);
  const res = await t.api("/session-ratings/admin", { admin: true });
  const s1 = res.data.sessions.find((s) => s.sessionId === "s1");
  assert.equal(s1.ratingCount, 1);
  assert.equal(s1.averageRating, 4);
  assert.deepEqual(s1.comments.map((c) => c.comment), ["newer"]);
});
