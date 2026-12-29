// A retried post is not created twice, and limits that must fit a whole venue
// behind one network address. Throwaway DATABASE_URL only (see README.md).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { api, photo, points, register, startHarness, stopHarness } from "./harness.mjs";
import { storedObjects } from "./external-stubs.mjs";

let context;
before(async () => { context = await startHarness(); });
after(async () => { await stopHarness(context); });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
async function upload(token) {
  const form = new FormData();
  form.append("sessionToken", token);
  form.append("photo", new Blob([PNG], { type: "image/png" }), "photo.png");
  const response = await fetch(`${context.baseUrl}/community/post-photos`, { method: "POST", headers: { "x-conference-id": "101" }, body: form });
  assert.equal(response.status, 201);
  return (await response.json()).id;
}
const createPost = (token, body, conferenceId = 101) =>
  api(context, "/community/posts", { conferenceId, method: "POST", body: { sessionToken: token, name: token, ...body } });
const ownPosts = async (token) =>
  (await api(context, `/community/feed?limit=100&sessionToken=${token}`)).data.posts.filter((p) => p.canDelete);
const like = (path, token) => api(context, `${path}/like`, { method: "POST", body: { sessionToken: token } });

test("retrying a message returns the first post and earns points once", async () => {
  await register(context.integrationPool, 101, "retry-text");
  const request = { title: "T", body: "Once only", clientKey: "text-key-1" };
  const first = await createPost("retry-text", request);
  assert.equal(first.status, 201);
  const again = await createPost("retry-text", request);
  assert.equal(again.status, 200);
  assert.deepEqual(again.data, first.data);
  // Text changed after the lost response: still the original post, unchanged.
  assert.deepEqual((await createPost("retry-text", { ...request, body: "Edited" })).data, first.data);
  assert.equal((await ownPosts("retry-text")).length, 1);
  assert.equal(await points(context, "retry-text"), 5);
});

test("retrying a photo post returns the same post, photos and delete token", async () => {
  await register(context.integrationPool, 101, "retry-photo");
  const request = { body: "Pics", photoIds: [await upload("retry-photo"), await upload("retry-photo")], clientKey: "photo-key-1" };
  const first = await createPost("retry-photo", request);
  const again = await createPost("retry-photo", request);
  assert.deepEqual([first.status, again.status], [201, 200]);
  assert.deepEqual(again.data, first.data);
  assert.equal(again.data.post.photos.length, 2);
  assert.ok(again.data.deleteToken);
  assert.ok(first.data.post.photos.every((path) => storedObjects.has(path)));
  assert.equal((await ownPosts("retry-photo")).length, 1);
  assert.equal(await points(context, "retry-photo"), 5);
});

test("tries arriving at the same moment create one post", async () => {
  await register(context.integrationPool, 101, "racer");
  const photoIds = [await upload("racer")];
  for (const request of [{ body: "Race", clientKey: "race-text-1" }, { photoIds, clientKey: "race-photo-1" }]) {
    const results = await Promise.all(Array.from({ length: 6 }, () => createPost("racer", request)));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 200, 200, 201]);
    assert.equal(new Set(results.map((r) => r.data.post.id)).size, 1);
  }
  assert.equal((await ownPosts("racer")).length, 2);
});

test("a key belongs to one attendee; new posts, refused tries and deleted posts behave", async () => {
  const pool = context.integrationPool;
  await register(pool, 101, "key-a");
  await register(pool, 101, "key-b");
  await register(pool, 202, "key-c");
  const a = await createPost("key-a", { body: "Same text", clientKey: "shared-key" });
  const b = await createPost("key-b", { body: "Same text", clientKey: "shared-key" });
  const c = await createPost("key-c", { body: "Same text", clientKey: "shared-key" }, 202);
  assert.deepEqual([a.status, b.status, c.status], [201, 201, 201], "never another attendee's post");
  assert.equal((await createPost("key-a", { body: "Same text", clientKey: "second-key" })).status, 201, "posting the same words on purpose is allowed");
  assert.equal((await createPost("key-a", { body: "No key" })).status, 201);
  for (const bad of ["short", "x".repeat(65), "has spaces in it", 12345678, null]) {
    assert.equal((await createPost("key-a", { body: "x", clientKey: bad })).status, 400, String(bad));
  }
  assert.equal((await createPost("key-a", { photoIds: ["missing"], clientKey: "refused-key" })).status, 409);
  assert.equal((await createPost("key-a", { photoIds: [await upload("key-a")], clientKey: "refused-key" })).status, 201, "a refused try doesn't use up the key");

  await api(context, `/community/discussion/${a.data.post.id}`, { method: "DELETE", body: { sessionToken: "key-a" } });
  assert.equal((await createPost("key-a", { body: "Same text", clientKey: "shared-key" })).status, 410, "a deleted post does not come back");
});

test("a retry works even when the attendee has reached the posting limit", async () => {
  await register(context.integrationPool, 101, "busy");
  const first = await createPost("busy", { body: "First", clientKey: "busy-key-1" });
  let last;
  for (let i = 0; i < 40 && last?.status !== 429; i += 1) last = await createPost("busy", { body: `Post ${i}` });
  assert.equal(last.status, 429);
  const again = await createPost("busy", { body: "First", clientKey: "busy-key-1" });
  assert.deepEqual([again.status, again.data.post.id], [200, first.data.post.id]);
});

test("photo likes: 60 per 10 minutes for each attendee, not for the network", async () => {
  const pool = context.integrationPool;
  for (const token of ["like-author", "liker-1", "liker-2"]) await register(pool, 101, token);
  await photo(pool, { id: "liked", token: "like-author", at: "2025-06-01T10:00:00Z" });
  for (let i = 0; i < 60; i += 1) assert.equal((await like("/photos/liked", "liker-1")).status, 200, `like ${i + 1}`);
  assert.equal((await like("/photos/liked", "liker-1")).status, 429);
  const other = await like("/photos/liked", "liker-2");
  assert.deepEqual([other.status, other.data.likedByMe], [200, true], "someone else on the same network is not blocked");
  assert.equal((await like("/photos/liked", "made-up")).status, 403);
  // Same limit for posts without photos.
  const { id } = (await createPost("like-author", { body: "Text" })).data.post;
  for (let i = 0; i < 60; i += 1) assert.equal((await like(`/community/discussions/${id}`, "liker-1")).status, 200);
  assert.equal((await like(`/community/discussions/${id}`, "liker-1")).status, 429);
  assert.equal((await like(`/community/discussions/${id}`, "liker-2")).status, 200);
});

for (const [what, path] of [["Community sessions", "/photos/session"], ["attendee registrations", "/attendees/register"]]) {
  test(`${what}: 1,000 per hour from one network, then refused`, async () => {
    // The registration limit counts by clock hour; don't straddle one.
    const left = 3_600_000 - (Date.now() % 3_600_000);
    if (left < 30_000) await new Promise((resolve) => setTimeout(resolve, left + 100));
    const statuses = [];
    for (let i = 0; i < 1000; i += 50) {
      const batch = await Promise.all(Array.from({ length: 50 }, () => api(context, path, { method: "POST" })));
      statuses.push(...batch.map((r) => r.status));
    }
    assert.ok(statuses.every((status) => status === 200 || status === 201), `all 1,000 accepted, got ${[...new Set(statuses)]}`);
    assert.equal((await api(context, path, { method: "POST" })).status, 429);
    assert.notEqual((await api(context, path, { method: "POST", conferenceId: 202 })).status, 429, "another conference has its own count");
  });
}
