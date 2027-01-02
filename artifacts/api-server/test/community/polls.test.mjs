// Polls in the Community feed (app 2.4.0). Same harness and rules as
// community.test.mjs (throwaway DATABASE_URL only).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { api, register, startHarness, stopHarness } from "./harness.mjs";

let context;
let pool;
before(async () => {
  context = await startHarness();
  pool = context.integrationPool;
  for (const who of ["ann", "ben", "cal", "dee", "eve", "fay"]) await register(pool, 101, who, `Name ${who}`);
  await register(pool, 202, "other", "Other");
});
after(async () => { await stopHarness(context); });

const LUNCH = { question: "Lunch on Saturday?", options: ["Tacos", "Salad", "Skip it"] };
const post = (token, body, more = {}) => api(context, "/community/posts", { method: "POST", body: { sessionToken: token, name: `Name ${token}`, ...body }, ...more });
const newPoll = async (token, poll = LUNCH) => (await post(token, { poll })).data.post;
const inFeed = async (token, id) => (await api(context, `/community/feed?sessionToken=${token}`)).data.posts.find((p) => p.id === id);
const vote = (token, poll, index, conferenceId) => api(context, `/community/polls/${poll.id}/vote`, { conferenceId, method: "POST", body: { sessionToken: token, optionId: poll.options[index].id } });
const close = (token, poll) => api(context, `/community/polls/${poll.id}/close`, { method: "POST", body: { sessionToken: token } });
const votesOf = (poll) => poll.options.map((o) => o.votes);

test("a poll needs a question and 2 to 6 different options", async () => {
  const bad = [
    { question: "", options: ["a", "b"] }, { question: "x".repeat(201), options: ["a", "b"] }, { question: "Q", options: ["a"] },
    { question: "Q", options: ["1", "2", "3", "4", "5", "6", "7"] }, { question: "Q", options: ["a", " "] }, { question: "Q", options: ["Yes", "yes "] },
    { question: "Q", options: ["a", "x".repeat(81)] }, { question: "Q", options: "ab" }, { ...LUNCH, closesInMinutes: 1 }, { ...LUNCH, closesInMinutes: 50000 }, "poll", [],
  ];
  const before = (await pool.query("SELECT COUNT(*)::int AS n FROM community_discussions")).rows[0].n;
  for (const poll of bad) assert.equal((await post("ann", { body: "Hi", poll })).status, 400, JSON.stringify(poll));
  assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM community_discussions")).rows[0].n, before, "no half-made posts");
  const made = await newPoll("ann", { question: " Six? ", options: ["1", "2", "3", "4", "5", "6"] });
  assert.deepEqual([made.poll.question, made.poll.options.map((o) => o.label)], ["Six?", ["1", "2", "3", "4", "5", "6"]]);
});

test("one vote each, can be changed; results only after voting", async () => {
  const made = await newPoll("ann");
  assert.deepEqual([made.poll.closed, made.poll.canClose, made.poll.myOptionId, votesOf(made.poll)], [false, true, null, [null, null, null]]);
  assert.deepEqual(votesOf((await vote("ben", made.poll, 0)).data.poll), [1, 0, 0]);
  await vote("cal", made.poll, 0);
  const unseen = (await inFeed("dee", made.id)).poll;
  assert.deepEqual([unseen.totalVotes, votesOf(unseen), unseen.canClose], [null, [null, null, null], false], "not voted yet: no results or total, even in the data");
  assert.equal((await inFeed("ann", made.id)).poll.totalVotes, null, "nor for its creator");
  const changed = (await vote("ben", made.poll, 2)).data.poll;
  assert.deepEqual([votesOf(changed), changed.totalVotes, changed.myOptionId], [[1, 0, 1], 2, made.poll.options[2].id]);
  await Promise.all([0, 1, 2, 1].map((i) => vote("dee", made.poll, i)));
  assert.equal((await inFeed("dee", made.id)).poll.totalVotes, 3, "four quick taps are still one vote");
});

test("only this poll's options, this event's attendees and visible posts", async () => {
  const one = await newPoll("ann"); const two = await newPoll("ann");
  assert.equal((await vote("ben", { id: one.poll.id, options: two.poll.options }, 0)).status, 400);
  assert.equal((await vote("other", one.poll, 0, 202)).status, 404);
  assert.equal((await vote("other", one.poll, 0)).status, 403);
  assert.equal((await api(context, `/community/polls/${one.poll.id}/vote`, { method: "POST", body: { sessionToken: "ben" } })).status, 400);
  await api(context, "/community/admin/content", { admin: true, method: "PATCH", body: { type: "discussion", id: one.id, hidden: true } });
  assert.equal((await vote("ben", one.poll, 0)).status, 404, "hidden like any other post");
  assert.equal(await inFeed("ben", one.id), undefined);
  await pool.query("UPDATE community_profiles SET restricted = true WHERE session_token = 'eve'");
  assert.equal((await vote("eve", two.poll, 0)).status, 403);
});

test("the creator can close early; then votes stop and everyone sees the results", async () => {
  const made = await newPoll("ann");
  await vote("ben", made.poll, 1);
  assert.equal((await close("ben", made.poll)).status, 403);
  const closed = (await close("ann", made.poll)).data.poll;
  assert.deepEqual([closed.closed, closed.canClose, votesOf(closed)], [true, false, [0, 1, 0]], "the creator never voted and still sees results");
  assert.equal((await close("ann", made.poll)).status, 200, "closing twice is harmless");
  const late = await vote("cal", made.poll, 0);
  assert.deepEqual([late.status, late.data.poll.closed, votesOf(late.data.poll)], [409, true, [0, 1, 0]]);
  assert.equal((await vote("ben", made.poll, 0)).status, 409, "no changing after it closed");
});

test("a closing time closes it on its own", async () => {
  const made = await newPoll("ann", { ...LUNCH, closesInMinutes: 60 });
  const minutes = (new Date(made.poll.closesAt) - Date.now()) / 60000;
  assert.ok(minutes > 59 && minutes < 61);
  await vote("ben", made.poll, 0);
  await pool.query("UPDATE community_polls SET closes_at = NOW() - INTERVAL '1 second' WHERE id = $1", [made.poll.id]);
  assert.equal((await vote("cal", made.poll, 0)).status, 409);
  assert.deepEqual(votesOf((await inFeed("cal", made.id)).poll), [1, 0, 0]);
});

test("a vote can never land after the poll closed, even when both happen at once", async () => {
  for (let round = 0; round < 8; round += 1) {
    const made = await newPoll("fay", { question: `Race ${round}?`, options: ["a", "b"] }).catch(() => null);
    if (!made) break;
    await Promise.all([vote("ben", made.poll, 0), close("fay", made.poll), vote("cal", made.poll, 1), vote("dee", made.poll, 0)]);
    const late = (await pool.query(
      `SELECT COUNT(*)::int AS n FROM community_poll_votes v JOIN community_polls p ON p.id = v.poll_id WHERE p.id = $1 AND v.updated_at > p.closed_at + INTERVAL '50 milliseconds'`, [made.poll.id])).rows[0].n;
    assert.equal(late, 0);
  }
});

test("admins see full results and can close any poll; the decision is recorded", async () => {
  const made = await newPoll("ben");
  await vote("cal", made.poll, 2);
  const shown = (await api(context, "/community/admin", { admin: true })).data.content.find((c) => c.type === "discussion" && c.id === made.id);
  assert.deepEqual([shown.poll.question, votesOf(shown.poll)], [LUNCH.question, [0, 0, 1]]);
  const closeAsAdmin = (id, admin = true) => api(context, `/community/admin/polls/${id}/close`, { admin, method: "POST", body: { reason: "Meeting is over" } });
  assert.equal((await closeAsAdmin(made.poll.id, false)).status, 401);
  assert.equal((await closeAsAdmin(999999)).status, 404);
  assert.equal((await api(context, `/community/admin/polls/${made.poll.id}/close`, { admin: true, method: "POST", body: {} })).status, 400);
  assert.equal((await closeAsAdmin(made.poll.id)).status, 200);
  assert.equal((await inFeed("dee", made.id)).poll.closed, true);
  const { action, previousValue, newValue } = (await api(context, "/community/admin/actions", { admin: true })).data.actions[0];
  assert.deepEqual([action, previousValue, newValue], ["close_poll", "open", "closed"]);
});

test("a retried Post tap does not make a second poll", async () => {
  const draft = { poll: LUNCH, clientKey: "poll-draft-1" };
  const [a, b] = await Promise.all([post("cal", draft), post("cal", draft)]);
  assert.equal(a.data.post.id, b.data.post.id);
  assert.equal(a.data.post.poll.id, b.data.post.poll.id);
});

test("older apps: a poll is an ordinary post whose text is the question", async () => {
  const bare = await newPoll("dee");
  const withText = (await post("dee", { body: "Vote please", poll: LUNCH })).data.post;
  assert.deepEqual([bare.type, bare.body, withText.body], ["discussion", LUNCH.question, "Vote please"]);
  // 2.2.0 reads these routes.
  const old = (await api(context, "/community/discussions?sessionToken=ann")).data.discussions.find((d) => String(d.id) === bare.id);
  assert.deepEqual([old.title, old.body], [LUNCH.question, LUNCH.question]);
  assert.equal((await api(context, `/community/discussions/${bare.id}?sessionToken=ann`)).data.discussion.body, LUNCH.question);
  // 2.3.0 reads the feed: every field it uses is there, and posts without a poll say null.
  const plain = (await post("dee", { body: "No poll here" })).data.post;
  const shown = await inFeed("ann", bare.id);
  for (const field of ["type", "id", "title", "body", "authorName", "photos", "likes", "likedByMe", "commentCount", "canDelete", "createdAt"]) assert.ok(field in shown, field);
  assert.equal((await inFeed("ann", plain.id)).poll, null);
});

test("deleting the post deletes its poll and votes", async () => {
  const made = await newPoll("eve").catch(() => null) ?? await newPoll("dee");
  await vote("ben", made.poll, 0);
  const owner = (await pool.query("SELECT session_token AS t FROM community_discussions WHERE id = $1", [made.id])).rows[0].t;
  assert.equal((await api(context, `/community/discussion/${made.id}`, { method: "DELETE", body: { sessionToken: owner } })).status, 200);
  for (const table of ["community_poll_options", "community_poll_votes"]) {
    assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE poll_id = $1`, [made.poll.id])).rows[0].n, 0);
  }
});
