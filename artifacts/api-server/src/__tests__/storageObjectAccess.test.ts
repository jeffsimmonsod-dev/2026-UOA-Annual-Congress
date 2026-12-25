import { test } from "node:test";
import assert from "node:assert/strict";
import { findServableObject, objectPathFromStoredUrl, objectRequestConference } from "../lib/storageObjectAccess";

test("stored logo/headshot addresses map to the exact object they serve", () => {
  const path = "/objects/uploads/0d1f-logo";
  assert.equal(objectPathFromStoredUrl("/api/storage/objects/uploads/0d1f-logo"), path, "what the logo upload saves");
  assert.equal(objectPathFromStoredUrl("https://uoa-api.odchief.com/api/storage/objects/uploads/0d1f-logo"), path);
  assert.equal(objectPathFromStoredUrl("https://expo-conference-hub.replit.app/api/storage/objects/uploads/0d1f-logo?conferenceId=1"), path);
  assert.equal(objectPathFromStoredUrl("  /objects/uploads/0d1f-logo#x "), path);
  for (const notOurs of [
    "", "   ", null, undefined, 42,
    "https://example.com/speakers/jane.jpg",
    "/api/storage/public-objects/logo.png",
    "/api/storage/objects/",
    "/objects/",
    "/api/storage/objects/uploads/../secret",
    "/objects/./uploads/x",
    "objects/uploads/x",
  ]) {
    assert.equal(objectPathFromStoredUrl(notOurs), null, String(notOurs));
  }
});

test("conference for an object request: header, else query; neither -> null; junk -> 400", () => {
  assert.deepEqual(objectRequestConference("7", undefined), { ok: true, conferenceId: 7 });
  assert.deepEqual(objectRequestConference(undefined, "3"), { ok: true, conferenceId: 3 });
  assert.deepEqual(objectRequestConference("7", "3"), { ok: true, conferenceId: 7 }, "header wins");
  assert.deepEqual(objectRequestConference("abc", "3"), { ok: true, conferenceId: 3 }, "as before: a bad header falls back to the query");
  assert.deepEqual(objectRequestConference(undefined, ["4", "5"]), { ok: true, conferenceId: 4 });
  assert.deepEqual(objectRequestConference(undefined, undefined), { ok: true, conferenceId: null }, "plain <img> link");
  assert.deepEqual(objectRequestConference("", ""), { ok: true, conferenceId: null });
  for (const [header, query] of [["0", undefined], ["-1", undefined], [undefined, "x"], ["1.5", undefined], [undefined, "99999999999999999999"]]) {
    assert.deepEqual(objectRequestConference(header, query), { ok: false }, `${header} / ${query}`);
  }
});

/**
 * In-memory stand-in for the three tables, answering the access check's
 * queries the way Postgres would (strpos = plain substring test).
 */
function fakeDb(data: {
  photos?: Array<{ object_path: string; conference_id: number; hidden?: boolean }>;
  /** Extra photos of a multi-photo post; "missing" = table not created yet. */
  extras?: Array<{ object_path: string; conference_id: number; postHidden?: boolean }> | "missing";
  conferences?: Array<{ id: number; logo_url: string | null }>;
  speakers?: Array<{ conference_id: number; photo_url: string | null }> | "missing";
}) {
  const calls: string[] = [];
  return {
    calls,
    async query(text: string, values: unknown[]) {
      const [needle, conferenceId, isAdmin] = values as [string, number | null, boolean];
      if (text.includes("FROM community_post_photos")) {
        calls.push("extras");
        if (data.extras === "missing") throw Object.assign(new Error("relation does not exist"), { code: "42P01" });
        const rows = (data.extras ?? []).filter(
          (e) => e.object_path === needle && e.conference_id === conferenceId && (isAdmin || !e.postHidden),
        );
        return { rows: rows.map(() => ({ "?column?": 1 })) };
      }
      if (text.includes("FROM congress_photos")) {
        calls.push("photos");
        const rows = (data.photos ?? []).filter(
          (p) => p.object_path === needle && p.conference_id === conferenceId && (isAdmin || !p.hidden),
        );
        return { rows: rows.map(() => ({ "?column?": 1 })) };
      }
      if (text.includes("FROM conferences")) {
        calls.push("logos");
        const rows = (data.conferences ?? []).filter(
          (c) => c.logo_url !== null && c.logo_url.includes(needle) && (conferenceId === null || c.id === conferenceId),
        );
        return { rows: rows.map((c) => ({ url: c.logo_url })) };
      }
      if (text.includes("FROM conference_speakers")) {
        calls.push("speakers");
        if (data.speakers === "missing") throw Object.assign(new Error("relation does not exist"), { code: "42P01" });
        const rows = (data.speakers ?? []).filter(
          (s) => s.photo_url !== null && s.photo_url.includes(needle) && (conferenceId === null || s.conference_id === conferenceId),
        );
        return { rows: rows.map((s) => ({ url: s.photo_url })) };
      }
      throw new Error(`unexpected query: ${text}`);
    },
  };
}

const LOGO = "/objects/uploads/logo-1";
const HEADSHOT = "/objects/uploads/jane";
const PHOTO = "/objects/uploads/community-1";
const HIDDEN = "/objects/uploads/community-hidden";

function db() {
  return fakeDb({
    photos: [
      { object_path: PHOTO, conference_id: 1 },
      { object_path: HIDDEN, conference_id: 1, hidden: true },
    ],
    conferences: [
      { id: 1, logo_url: `/api/storage${LOGO}` },
      { id: 2, logo_url: "https://example.com/logo.png" },
    ],
    speakers: [
      { conference_id: 1, photo_url: `https://uoa-api.odchief.com/api/storage${HEADSHOT}` },
      { conference_id: 1, photo_url: "https://example.com/bob.jpg" },
    ],
  });
}

test("authorized objects: community photos (unchanged), conference logos, speaker headshots", async () => {
  assert.equal(await findServableObject(db(), PHOTO, 1, false), "photo");
  assert.equal(await findServableObject(db(), LOGO, 1, false), "conference-logo");
  assert.equal(await findServableObject(db(), LOGO, null, false), "conference-logo", "dashboard <img> without a conference");
  assert.equal(await findServableObject(db(), HEADSHOT, 1, false), "speaker-photo");
  assert.equal(await findServableObject(db(), HEADSHOT, null, false), "speaker-photo");
  assert.equal(await findServableObject(db(), HIDDEN, 1, true), "photo", "moderators may inspect hidden photos");
});

test("unrelated keys and wrong scopes are not served", async () => {
  for (const key of [
    "/objects/uploads/unrelated",
    "/objects/uploads/logo", // prefix of a real logo key
    "/objects/uploads/logo-1-old", // a real key is a prefix of it
    "/objects/uploads/logo-1/extra",
    "/objects/uploads/%",
    "/objects/uploads/_ogo-1",
    "/objects/",
    "/public-objects/logo-1",
  ]) {
    assert.equal(await findServableObject(db(), key, 1, false), null, key);
    assert.equal(await findServableObject(db(), key, null, true), null, `${key} (admin, no conference)`);
  }
  assert.equal(await findServableObject(db(), HIDDEN, 1, false), null, "hidden photo for the public");
  assert.equal(await findServableObject(db(), PHOTO, null, false), null, "community photos still need the conference");
  assert.equal(await findServableObject(db(), PHOTO, 2, false), null, "another conference's photo");
  assert.equal(await findServableObject(db(), LOGO, 2, false), null, "logo of conference 1 asked as conference 2");
  assert.equal(await findServableObject(db(), HEADSHOT, 2, false), null, "speaker of conference 1 asked as conference 2");
});

test("works before the speakers table exists; other database errors still fail loudly", async () => {
  const early = fakeDb({ conferences: [{ id: 1, logo_url: `/api/storage${LOGO}` }], speakers: "missing" });
  assert.equal(await findServableObject(early, LOGO, null, false), "conference-logo");
  assert.equal(await findServableObject(early, HEADSHOT, null, false), null);
  const broken = {
    async query(text: string) {
      if (text.includes("conference_speakers")) throw Object.assign(new Error("connection lost"), { code: "57P01" });
      return { rows: [] };
    },
  };
  await assert.rejects(findServableObject(broken, HEADSHOT, null, false), /connection lost/);
});

test("extra photos of a post follow the post's visibility and conference", async () => {
  const extra = "/objects/uploads/extra-1";
  const hidden = "/objects/uploads/extra-hidden";
  const posts = fakeDb({ extras: [
    { object_path: extra, conference_id: 1 },
    { object_path: hidden, conference_id: 1, postHidden: true },
  ] });
  assert.equal(await findServableObject(posts, extra, 1, false), "photo");
  assert.equal(await findServableObject(posts, extra, 2, false), null);
  assert.equal(await findServableObject(posts, extra, null, false), null);
  assert.equal(await findServableObject(posts, hidden, 1, false), null);
  assert.equal(await findServableObject(posts, hidden, 1, true), "photo");
  assert.equal(await findServableObject(fakeDb({ extras: "missing" }), extra, 1, false), null);
});
