import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appendPage, canSharePost, initials, isLongMessage, isSamePost, newDraftKey, photoGrid, postKey, replacePost, timeAgo, toggledLike,
} from "../utils/communityFeed.ts";

const post = (id, type = "photo", extra = {}) => ({ type, id, title: "", body: "", authorName: "A", photos: [], likes: 0, likedByMe: false, commentCount: 0, canDelete: false, createdAt: "", ...extra });

test("a post needs a message or a photo; blank text doesn't count", () => {
  assert.equal(canSharePost({ body: "Hi", photoCount: 0 }), true);
  assert.equal(canSharePost({ body: "", photoCount: 1 }), true);
  assert.equal(canSharePost({ body: " \n ", photoCount: 0 }), false);
});

test("pages join without repeats; a photo and a discussion may share a number", () => {
  const joined = appendPage([post("1"), post("2")], [post("2"), post("2", "discussion"), post("3")]);
  assert.deepEqual(joined.map(postKey), ["photo:1", "photo:2", "discussion:2", "photo:3"]);
});

test("like toggles only the tapped post", () => {
  const posts = replacePost([post("1", "photo", { likes: 2 }), post("1", "discussion", { likes: 2 })], "discussion:1", toggledLike);
  assert.deepEqual(posts.map((p) => [p.likes, p.likedByMe]), [[2, false], [3, true]]);
  assert.deepEqual([toggledLike(posts[1]).likes, toggledLike(posts[1]).likedByMe], [2, false]);
});

test("photo grid shows up to four tiles and counts the rest", () => {
  for (const count of [0, 1, 2, 3, 4, 5, 6]) {
    const { rows, more } = photoGrid(count);
    const shown = rows.flat();
    assert.deepEqual(shown, shown.map((_, index) => index));
    assert.equal(shown.length + more, count);
  }
  assert.equal(photoGrid(6).more, 2);
});

test("long messages, initials and times", () => {
  assert.equal(isLongMessage("short"), false);
  assert.equal(isLongMessage("a\n".repeat(8)), true);
  assert.equal(isLongMessage("x".repeat(281)), true);
  assert.equal(initials("Dr. Ana María Ólafs"), "AÓ");
  assert.equal(initials("Priya Nolan, OD"), "PN");
  assert.equal(initials("Sam"), "S");
  assert.equal(initials("  "), "?");
  const now = Date.parse("2027-06-03T12:00:00Z");
  assert.equal(timeAgo("2027-06-03T12:00:30Z", now), "Just now");
  assert.equal(timeAgo("2027-06-03T11:15:00Z", now), "45m ago");
  assert.equal(timeAgo("2027-06-03T09:00:00Z", now), "3h ago");
  assert.equal(timeAgo("2027-06-01T09:00:00Z", now), "2d ago");
});

test("draft keys are unique and in the form the server accepts", () => {
  const keys = Array.from({ length: 2000 }, newDraftKey);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.every((key) => /^[A-Za-z0-9_-]{8,64}$/.test(key)));
});

test("a draft edited after its first try went through is noticed", () => {
  const shared = post("1", "photo", { title: "T", body: "Hello", photos: ["/a", "/b"] });
  const draft = { title: "T", body: "Hello", photos: ["/a", "/b"] };
  assert.equal(isSamePost(shared, draft), true);
  assert.equal(isSamePost(shared, { ...draft, title: "" }), false);
  assert.equal(isSamePost(shared, { ...draft, body: "Hello!" }), false);
  assert.equal(isSamePost(shared, { ...draft, photos: ["/a"] }), false);
  assert.equal(isSamePost(shared, { ...draft, photos: ["/a", "/c"] }), false);
});
