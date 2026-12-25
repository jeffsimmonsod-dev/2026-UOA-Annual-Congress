// Combined Community feed (app 2.3.0): photos and discussions in one list,
// posts with a message and/or photos, and unchanged leaderboard scoring.
// Same harness and rules as community.test.mjs (throwaway DATABASE_URL only).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { api, comment, discussion, photo, points, register, reply, startHarness, stopHarness } from "./harness.mjs";
import { storedObjects } from "./external-stubs.mjs";

let context;
before(async () => { context = await startHarness(); });
after(async () => { await stopHarness(context); });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function uploadPhoto(token, { bytes = PNG, conferenceId = 101 } = {}) {
  const form = new FormData();
  form.append("sessionToken", token);
  form.append("photo", new Blob([bytes], { type: "image/png" }), "photo.png");
  const response = await fetch(`${context.baseUrl}/community/post-photos`, {
    method: "POST", headers: { "x-conference-id": String(conferenceId) }, body: form,
  });
  return { status: response.status, data: await response.json() };
}
const uploads = async (token, count) => {
  const ids = [];
  for (let i = 0; i < count; i += 1) {
    const result = await uploadPhoto(token);
    assert.equal(result.status, 201);
    ids.push(result.data.id);
  }
  return ids;
};
const createPost = (token, body, conferenceId = 101) =>
  api(context, "/community/posts", { conferenceId, method: "POST", body: { sessionToken: token, name: token, ...body } });
const feed = (token, query = "", conferenceId = 101) =>
  api(context, `/community/feed?sessionToken=${token}${query}`, { conferenceId });

test("existing photos and discussions appear together, newest first, with their likes and comments", async () => {
  const pool = context.integrationPool;
  await register(pool, 202, "old-a", "Old A");
  await register(pool, 202, "old-b", "Old B");
  await photo(pool, { id: "old-photo", conferenceId: 202, token: "old-a", name: "Old A", at: "2025-06-01T10:00:00Z" });
  await pool.query("UPDATE congress_photos SET caption = 'Old caption' WHERE id = 'old-photo'");
  const topic = await discussion(pool, { conferenceId: 202, token: "old-b", title: "Old topic", at: "2025-06-01T11:00:00Z" });
  await photo(pool, { id: "old-photo-2", conferenceId: 202, token: "old-b", at: "2025-06-01T12:00:00Z" });
  await reply(pool, { conferenceId: 202, discussionId: topic, token: "old-a", at: "2025-06-01T11:05:00Z" });
  await comment(pool, { conferenceId: 202, photoId: "old-photo", token: "old-b", at: "2025-06-01T10:05:00Z" });
  await api(context, "/photos/old-photo/like", { conferenceId: 202, method: "POST", body: { sessionToken: "old-b" } });

  const { status, data } = await feed("old-b", "", 202);
  assert.equal(status, 200);
  assert.deepEqual(data.posts.map((p) => `${p.type}:${p.id}`), ["photo:old-photo-2", `discussion:${topic}`, "photo:old-photo"]);
  const [, talk, picture] = data.posts;
  assert.deepEqual([talk.title, talk.body, talk.authorName, talk.photos, talk.likes, talk.commentCount, talk.canDelete],
    ["Old topic", "Discussion body", "Old B", [], 0, 1, true]);
  assert.deepEqual([picture.title, picture.body, picture.photos, picture.likes, picture.likedByMe, picture.commentCount, picture.canDelete],
    ["", "Old caption", ["/objects/old-photo.jpg"], 1, true, 1, false]);
  assert.equal(JSON.stringify(data).includes("old-a"), false, "other attendees' session tokens stay private");
  assert.equal(data.nextBefore, null);
  assert.equal((await feed("old-b")).status, 403, "a session of another conference is refused");
});

test("paging never repeats or skips a post, even with identical times", async () => {
  const pool = context.integrationPool;
  await register(pool, 202, "pager", "Pager");
  for (let i = 0; i < 5; i += 1) {
    await photo(pool, { id: `page-${i}`, conferenceId: 202, token: "pager", at: "2025-06-02T10:00:00.123456Z" });
    await discussion(pool, { conferenceId: 202, token: "pager", title: `Page ${i}`, at: "2025-06-02T10:00:00.123456Z" });
  }
  const all = (await feed("pager", "&limit=100", 202)).data.posts.map((p) => `${p.type}:${p.id}`);
  const paged = [];
  let before = null;
  do {
    const { data } = await feed("pager", `&limit=3${before ? `&before=${before}` : ""}`, 202);
    paged.push(...data.posts.map((p) => `${p.type}:${p.id}`));
    before = data.nextBefore;
  } while (before);
  assert.equal(all.length, 13);
  assert.deepEqual(paged, all);
  for (const bad of ["nonsense", Buffer.from('["2025-99-99 00:00:00","photo","x"]').toString("base64url"), ""]) {
    assert.equal((await feed("pager", `&before=${bad}`, 202)).status, 400, bad);
  }
});

test("a post can be a message, photos, or both; the title is optional", async () => {
  await register(context.integrationPool, 101, "writer");
  await register(context.integrationPool, 101, "reader");
  const message = await createPost("writer", { body: " Hello\neveryone " });
  assert.equal(message.status, 201);
  assert.deepEqual([message.data.post.type, message.data.post.title, message.data.post.body], ["discussion", "", "Hello\neveryone"]);
  const photosOnly = await createPost("writer", { photoIds: await uploads("writer", 1) });
  assert.equal(photosOnly.status, 201);
  assert.ok(photosOnly.data.deleteToken);
  const ids = await uploads("writer", 3);
  assert.equal((await feed("reader")).data.posts.length, 2, "uploads are invisible until the post is shared");
  const both = await createPost("writer", { title: "Friday", body: "Great day", photoIds: ids });
  assert.equal(both.status, 201);

  const posts = (await feed("reader")).data.posts;
  assert.equal(posts.length, 3, "three photos in one post are one feed item");
  assert.deepEqual([posts[0].title, posts[0].body, posts[0].photos], ["Friday", "Great day", both.data.post.photos]);
  assert.equal(new Set(posts[0].photos).size, 3);
  assert.equal(JSON.stringify(posts).includes(both.data.deleteToken), false);

  assert.equal((await createPost("writer", {})).status, 400);
  assert.equal((await createPost("writer", { title: "Only a title" })).status, 400);
  assert.equal((await createPost("writer", { body: "x".repeat(5001) })).status, 400);
  assert.equal((await createPost("writer", { photoIds: ["1", "2", "3", "4", "5", "6", "7"] })).status, 400);
  assert.equal((await createPost("writer", { photoIds: ids })).status, 409, "already used");
  const mine = await uploads("writer", 1);
  assert.equal((await createPost("reader", { photoIds: mine })).status, 409, "someone else's upload");
  assert.equal((await createPost("writer", { photoIds: [mine[0], "missing"] })).status, 409);
  assert.equal((await createPost("writer", { photoIds: mine })).status, 201, "a refused post leaves the upload usable");
  assert.equal((await uploadPhoto("writer", { bytes: Buffer.from("not an image at all") })).status, 400);
  assert.equal((await uploadPhoto("writer", { bytes: Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)]) })).status, 413);
  assert.equal((await uploadPhoto("unknown")).status, 403);
});

test("older app versions still get a title, a caption and one entry per post", async () => {
  const pool = context.integrationPool;
  await register(pool, 101, "compat");
  const text = await createPost("compat", { body: "No title here" });
  const pic = await createPost("compat", { title: "Booth", body: "y".repeat(400), photoIds: await uploads("compat", 2) });
  const list = (await api(context, "/community/discussions?sessionToken=compat")).data.discussions;
  assert.equal(list.find((d) => String(d.id) === text.data.post.id).title, "No title here");
  assert.equal((await api(context, `/community/discussions/${text.data.post.id}?sessionToken=compat`)).data.discussion.title, "No title here");
  const photos = (await api(context, "/photos")).data.photos;
  const own = photos.filter((p) => p.id === pic.data.post.id || pic.data.post.photos.includes(p.objectPath));
  assert.equal(own.length, 1);
  assert.ok(own[0].caption.startsWith("Booth\nyyy") && own[0].caption.length === 300);
});

test("scoring: one post earns once, limits are per day as before, only photo likes earn", async () => {
  const pool = context.integrationPool;
  await register(pool, 101, "scorer");
  await register(pool, 101, "fan");
  const first = await createPost("scorer", { title: "T", body: "With message", photoIds: await uploads("scorer", 4) });
  assert.equal(await points(context, "scorer"), 5, "message + 4 photos is one photo post: 5, not 10 or 20");
  await createPost("scorer", { photoIds: await uploads("scorer", 1) });
  assert.equal(await points(context, "scorer"), 10);
  await createPost("scorer", { body: "third", photoIds: await uploads("scorer", 1) });
  assert.equal(await points(context, "scorer"), 10, "third photo post of the day earns nothing");
  const text = await createPost("scorer", { body: "one" });
  await createPost("scorer", { body: "two" });
  await createPost("scorer", { body: "three" });
  assert.equal(await points(context, "scorer"), 20, "message-only posts keep their own limit of 2");
  const like = await api(context, `/community/discussions/${text.data.post.id}/like`, { method: "POST", body: { sessionToken: "fan" } });
  assert.deepEqual(like.data, { id: text.data.post.id, likes: 1, likedByMe: true });
  assert.equal(await points(context, "scorer"), 20, "a like on a message earns nothing");
  await api(context, `/photos/${first.data.post.id}/like`, { method: "POST", body: { sessionToken: "fan" } });
  assert.equal(await points(context, "scorer"), 21);
  const unlike = await api(context, `/community/discussions/${text.data.post.id}/like`, { method: "POST", body: { sessionToken: "fan" } });
  assert.deepEqual([unlike.data.likes, unlike.data.likedByMe], [0, false]);
});

test("moderators hide a whole post; restricted attendees cannot upload, post or like", async () => {
  const pool = context.integrationPool;
  await register(pool, 101, "mod-author");
  await register(pool, 101, "mod-reader");
  const created = await createPost("mod-author", { title: "Hide", body: "me", photoIds: await uploads("mod-author", 2) });
  const { id } = created.data.post;
  const text = (await createPost("mod-author", { body: "Plain" })).data.post;
  assert.equal((await api(context, "/community/reports", { method: "POST", body: { sessionToken: "mod-reader", type: "photo", id, reason: "Spam" } })).status, 201);
  const admin = (await api(context, "/community/admin", { admin: true })).data;
  const item = admin.content.find((c) => c.id === id);
  assert.equal(item.body, "Hide\nme");
  assert.deepEqual([item.objectPath, ...item.extraObjectPaths], created.data.post.photos, "moderators see every photo");
  assert.equal(admin.content.find((c) => c.type === "discussion" && c.id === text.id).body, "Plain");
  assert.deepEqual((await api(context, "/photos/admin", { admin: true })).data.photos.find((p) => p.id === id).objectPaths, created.data.post.photos);

  const hide = (hidden) => api(context, "/community/admin/content", { admin: true, method: "PATCH", body: { type: "photo", id, hidden } });
  const visible = async () => (await feed("mod-reader", "&limit=100")).data.posts.some((p) => p.id === id);
  assert.equal(await visible(), true, "a report alone hides nothing");
  assert.equal((await hide(true)).status, 200);
  assert.equal(await visible(), false);
  await hide(false);
  assert.equal(await visible(), true);

  await pool.query("UPDATE community_profiles SET restricted = true WHERE session_token = 'mod-reader'");
  assert.equal((await uploadPhoto("mod-reader")).status, 403);
  assert.equal((await createPost("mod-reader", { body: "no" })).status, 403);
  assert.equal((await api(context, `/community/discussions/${text.id}/like`, { method: "POST", body: { sessionToken: "mod-reader" } })).status, 403);
});

test("only the author (or an admin) deletes a post, and every photo file goes with it", async () => {
  const pool = context.integrationPool;
  await register(pool, 101, "del-author");
  await register(pool, 101, "del-other");
  const make = async () => (await createPost("del-author", { body: "bye", photoIds: await uploads("del-author", 3) })).data;
  const remove = (id, body, options = {}) => api(context, `/photos/${id}`, { method: "DELETE", body, ...options });
  const gone = (post) => post.photos.every((path) => !storedObjects.has(path));

  const bySession = await make();
  assert.ok(bySession.post.photos.every((path) => storedObjects.has(path)));
  assert.equal((await remove(bySession.post.id, { sessionToken: "del-other" })).status, 403);
  assert.equal((await remove(bySession.post.id, {})).status, 400);
  assert.equal((await remove(bySession.post.id, { sessionToken: "del-author" })).status, 200);
  assert.ok(gone(bySession.post));
  const byToken = await make();
  assert.equal((await remove(byToken.post.id, { deleteToken: byToken.deleteToken })).status, 200);
  assert.ok(gone(byToken.post));
  const byAdmin = await make();
  assert.equal((await remove(byAdmin.post.id, undefined, { admin: true })).status, 200);
  assert.ok(gone(byAdmin.post));
  const left = await pool.query("SELECT 1 FROM community_post_photos WHERE session_token = 'del-author'");
  assert.equal(left.rowCount, 0);
});

test("photos of a post never shared are cleaned up after a day; shared and fresh ones stay", async () => {
  const pool = context.integrationPool;
  await register(pool, 101, "drafter");
  const [old, fresh] = await uploads("drafter", 2);
  const shared = (await createPost("drafter", { photoIds: await uploads("drafter", 2) })).data.post;
  await pool.query("UPDATE community_post_photos SET created_at = NOW() - INTERVAL '25 hours' WHERE session_token = 'drafter' AND id <> $1", [fresh]);
  await uploads("drafter", 1);
  for (let i = 0; i < 40 && (await pool.query("SELECT 1 FROM community_post_photos WHERE id = $1", [old])).rowCount; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const rows = await pool.query("SELECT id FROM community_post_photos WHERE id = ANY($1)", [[old, fresh]]);
  assert.deepEqual(rows.rows.map((r) => r.id), [fresh]);
  assert.ok(shared.photos.every((path) => storedObjects.has(path)));
});
