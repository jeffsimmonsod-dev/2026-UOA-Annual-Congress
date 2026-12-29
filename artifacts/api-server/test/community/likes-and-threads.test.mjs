// "Liked by" list and one-level comment threads, for posts with photos and
// message-only posts alike. Throwaway DATABASE_URL only (see README.md).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { api, discussion, photo, points, register, startHarness, stopHarness } from "./harness.mjs";

let context;
let pool;
before(async () => { context = await startHarness(); pool = context.integrationPool; });
after(async () => { await stopHarness(context); });

const AT = "2025-06-01T10:00:00Z";
let serial = 0;
/** A post of either kind and its routes. */
async function makePost(kind, token, conferenceId = 101) {
  const id = kind === "photo" ? `post-${++serial}` : String(await discussion(pool, { conferenceId, token, at: AT }));
  if (kind === "photo") await photo(pool, { id, conferenceId, token, at: AT });
  return {
    kind, id, conferenceId,
    likes: `/community/posts/${kind}/${id}/likes`,
    like: kind === "photo" ? `/photos/${id}/like` : `/community/discussions/${id}/like`,
    write: kind === "photo" ? `/community/photos/${id}/comments` : `/community/discussions/${id}/replies`,
    read: kind === "photo" ? `/community/photos/${id}/comments` : `/community/discussions/${id}`,
    entity: kind === "photo" ? "comment" : "reply",
    table: kind === "photo" ? "community_photo_comments" : "community_replies",
  };
}
const say = async (post, token, body, parentId, conferenceId = post.conferenceId) => {
  const { status, data } = await api(context, post.write, { conferenceId, method: "POST", body: { sessionToken: token, name: token, body, parentId } });
  return { status, error: data.error, ...(data.comment ?? data.reply) };
};
const list = async (post, token, query = "") => {
  const { status, data } = await api(context, `${post.read}?sessionToken=${token}${query}`, { conferenceId: post.conferenceId });
  assert.equal(status, 200);
  return data.comments ?? data.discussion.replies;
};
const thread = async (post, token) => (await list(post, token)).map((c) => [c.body, c.parentId]);
const feedCount = async (post, token) =>
  (await api(context, `/community/feed?limit=100&sessionToken=${token}`)).data.posts.find((p) => p.type === post.kind && p.id === post.id).commentCount;
const hide = (type, id, hidden) => api(context, "/community/admin/content", { admin: true, method: "PATCH", body: { type, id, hidden } });

for (const kind of ["photo", "discussion"]) {
  test(`${kind}: liked-by list has names newest first, counts unnamed likes, and changes nothing`, async () => {
    const [author, first, second] = ["author", "first", "second"].map((n) => `${kind}-like-${n}`);
    await register(pool, 101, author);
    await register(pool, 101, first, "First Fan");
    await register(pool, 101, second, "Second Fan");
    await register(pool, 202, `${kind}-elsewhere`);
    const post = await makePost(kind, author);
    const get = (token = author, conferenceId = 101) => api(context, `${post.likes}?sessionToken=${token}`, { conferenceId });
    assert.deepEqual((await get()).data, { total: 0, likers: [] });

    for (const token of [first, second]) {
      assert.equal((await api(context, post.like, { method: "POST", body: { sessionToken: token } })).status, 200);
    }
    // Liked before having a profile; and a profile of that phone in another conference must not leak in.
    const [table, idColumn, tokenColumn] = kind === "photo"
      ? ["congress_photo_likes", "photo_id", "device_id"] : ["community_discussion_likes", "discussion_id", "session_token"];
    await pool.query(`INSERT INTO ${table} (${idColumn}, ${tokenColumn}) VALUES ($1, $2)`, [post.id, `${kind}-old-phone`]);
    await pool.query("INSERT INTO community_profiles (conference_id, session_token, name) VALUES (202, $1, 'Wrong Conference')", [`${kind}-old-phone`]);
    await pool.query(`UPDATE ${table} SET created_at = '2025-06-02T10:00:00Z' WHERE ${idColumn} = $1 AND ${tokenColumn} = $2`, [post.id, first]);
    await pool.query(`UPDATE ${table} SET created_at = '2025-06-03T10:00:00Z' WHERE ${idColumn} = $1 AND ${tokenColumn} = $2`, [post.id, second]);

    const expected = { total: 3, likers: [
      { name: "Second Fan", likedAt: "2025-06-03T10:00:00.000Z" },
      { name: "First Fan", likedAt: "2025-06-02T10:00:00.000Z" },
    ] };
    assert.deepEqual((await get()).data, expected);
    assert.deepEqual((await get()).data, expected, "reading twice changes nothing");
    const inFeed = (await api(context, `/community/feed?limit=100&sessionToken=${author}`)).data.posts.find((p) => p.type === kind && p.id === post.id);
    assert.equal(inFeed.likes, 3, "same total as the feed");

    assert.equal((await get("made-up")).status, 403);
    assert.equal((await api(context, post.likes)).status, 400, "session required");
    assert.equal((await get(`${kind}-elsewhere`, 202)).status, 404, "not from another conference");
    await hide(kind, post.id, true);
    assert.equal((await get()).status, 404, "hidden post");
  });

  test(`${kind}: replies attach one level deep; older apps still work without parentId`, async () => {
    const [a, b] = [`${kind}-thread-a`, `${kind}-thread-b`];
    for (const token of [a, b]) await register(pool, 101, token);
    const post = await makePost(kind, a);
    const top = await say(post, a, "top");
    assert.deepEqual([top.status, top.parentId, top.canDelete], [201, null, true]);
    const other = await say(post, b, "other", null);
    const child = await say(post, b, "child", top.id);
    assert.deepEqual([child.status, child.parentId], [201, top.id]);
    const grandchild = await say(post, a, "grandchild", child.id);
    assert.deepEqual([grandchild.status, grandchild.parentId], [201, top.id], "a reply to a reply joins the same thread");
    assert.equal((await pool.query(`SELECT parent_id FROM ${post.table} WHERE id = $1`, [grandchild.id])).rows[0].parent_id, top.id);
    assert.deepEqual(await thread(post, b), [["top", null], ["other", null], ["child", top.id], ["grandchild", top.id]]);
    assert.equal(other.parentId, null);
    assert.equal(await feedCount(post, b), 4, "replies count as comments");
    assert.equal(await points(context, b), 6, "a reply earns the same as a comment");
  });

  test(`${kind}: parentId must be a visible comment of the same post and conference`, async () => {
    const [a, c] = [`${kind}-reject-a`, `${kind}-reject-c`];
    await register(pool, 101, a);
    await register(pool, 202, c);
    const post = await makePost(kind, a);
    const samePerson = await makePost(kind, a);
    const elsewhere = await makePost(kind, c, 202);
    const otherKind = await makePost(kind === "photo" ? "discussion" : "photo", a);
    const top = await say(post, a, "top");
    const otherPost = await say(samePerson, a, "other post");
    const otherConference = await say(elsewhere, c, "other conference");
    assert.equal(otherConference.status, 201);
    // Same id number in the other comment table must not count either.
    await pool.query(`INSERT INTO ${otherKind.table} (id, conference_id, ${otherKind.kind === "photo" ? "photo_id" : "discussion_id"}, session_token, body) VALUES (900001, 101, $1, $2, 'x')`, [otherKind.id, a]);
    for (const [why, id] of [["another post", otherPost.id], ["another conference", otherConference.id], ["the other kind of post", 900001], ["missing", 2_000_000_000]]) {
      const refused = await say(post, a, "no", id);
      assert.equal(refused.status, 404, why);
      assert.match(refused.error, /no longer available/);
    }
    for (const bad of [0, -1, 1.5, "abc", String(top.id), 3_000_000_000, {}, [top.id], true]) {
      assert.equal((await say(post, a, "no", bad)).status, 400, JSON.stringify(bad));
    }
    await hide(post.entity, top.id, true);
    assert.equal((await say(post, a, "no", top.id)).status, 404, "hidden comment");
    assert.deepEqual(await thread(post, a), [], "nothing was saved by the refused tries");
  });

  test(`${kind}: deleting a comment keeps other people's replies as ordinary comments`, async () => {
    const [a, b] = [`${kind}-delete-a`, `${kind}-delete-b`];
    for (const token of [a, b]) await register(pool, 101, token);
    const post = await makePost(kind, a);
    const top = await say(post, a, "top");
    const child = await say(post, b, "child", top.id);
    const second = await say(post, a, "second", top.id);
    const remove = (id, token) => api(context, `/community/${post.entity}/${id}`, { method: "DELETE", body: { sessionToken: token } });
    assert.equal((await remove(child.id, a)).status, 403, "only your own");
    assert.equal((await remove(second.id, a)).status, 200, "own reply");
    assert.deepEqual(await thread(post, a), [["top", null], ["child", top.id]]);
    assert.equal((await remove(top.id, a)).status, 200);
    assert.deepEqual(await thread(post, a), [["child", null]]);
    assert.equal(await feedCount(post, a), 1);
    assert.equal(await points(context, b), 3, "the reply's author keeps the points");
    assert.equal((await say(post, a, "late", top.id)).status, 404);
    assert.deepEqual([(await say(post, a, "answer", child.id)).parentId], [child.id], "the thread can go on");
  });

  test(`${kind}: hiding a comment keeps its replies; restoring puts them back under it`, async () => {
    const [a, b] = [`${kind}-hide-a`, `${kind}-hide-b`];
    for (const token of [a, b]) await register(pool, 101, token);
    const post = await makePost(kind, a);
    const top = await say(post, a, "top");
    const child = await say(post, b, "child", top.id);
    assert.equal((await api(context, "/community/reports", { method: "POST", body: { sessionToken: a, type: post.entity, id: child.id, reason: "Spam" } })).status, 201, "a reply can be reported");
    assert.equal((await hide(post.entity, top.id, true)).status, 200);
    assert.deepEqual(await thread(post, b), [["child", null]]);
    assert.equal(await feedCount(post, b), 1);
    const during = await say(post, a, "during", child.id);
    assert.deepEqual([during.status, during.parentId], [201, null], "answering while the top comment is hidden works");
    assert.equal((await hide(post.entity, top.id, false)).status, 200);
    assert.deepEqual(await thread(post, b), [["top", null], ["child", top.id], ["during", top.id]]);
    await hide(post.entity, child.id, true);
    assert.deepEqual(await thread(post, b), [["top", null], ["during", top.id]], "a reply can be hidden on its own");
    assert.equal(await feedCount(post, b), 2);
  });

  test(`${kind}: more than 100 comments can all be loaded`, async () => {
    const token = `${kind}-many`;
    await register(pool, 101, token);
    const post = await makePost(kind, token);
    await pool.query(`INSERT INTO ${post.table} (conference_id, ${kind === "photo" ? "photo_id" : "discussion_id"}, session_token, body) SELECT 101, $1, $2, 'c' || n FROM generate_series(1, 130) n`, [post.id, token]);
    const pages = [await list(post, token), await list(post, token, "&offset=100")];
    assert.deepEqual(pages.map((p) => p.length), [100, 30]);
    assert.equal(new Set(pages.flat().map((c) => c.id)).size, 130);
  });
}

test("the liked-by list takes only post types", async () => {
  await register(pool, 101, "type-check");
  for (const type of ["comment", "reply", "x"]) {
    assert.equal((await api(context, `/community/posts/${type}/1/likes?sessionToken=type-check`)).status, 400);
  }
  assert.equal((await api(context, "/community/posts/discussion/not-a-number/likes?sessionToken=type-check")).status, 404);
});
