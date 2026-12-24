// `pnpm --filter @workspace/api-server run test:storage-objects`
// GET /api/storage/objects/* against the REAL photos router and access check
// (src/lib/storageObjectAccess.ts) on a disposable PostgreSQL schema.
// DATABASE_URL is mandatory and must be a throwaway database, never production.
// Files come from an in-memory stand-in for object storage.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express from "express";
import pg from "pg";
import { build } from "esbuild";
import { setPool, waitForPoolIdle } from "../community/db-shim.mjs";
import { objects } from "./storage-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, "../..");
const quote = (id) => `"${id.replaceAll('"', '""')}"`;
let ctx;

before(async () => {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL (a throwaway database) is required");
  process.env.ADMIN_PIN = "storage-objects-test-only";
  process.env.SESSION_SECRET = "storage-objects-test-session";
  const adminPool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const schema = `storage_objects_${process.pid}_${randomUUID().replaceAll("-", "").slice(0, 10)}`;
  await adminPool.query(`CREATE SCHEMA ${quote(schema)}`);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4, options: `-c search_path=${schema}` });
  setPool(pool);
  await pool.query(`
    CREATE TABLE conferences (id SERIAL PRIMARY KEY, name TEXT NOT NULL, organization TEXT NOT NULL, logo_url TEXT);
    CREATE TABLE congress_photos (
      id TEXT PRIMARY KEY, conference_id INTEGER NOT NULL, object_path TEXT NOT NULL,
      uploader_name TEXT NOT NULL DEFAULT 'x', uploader_device_id TEXT NOT NULL DEFAULT 'x',
      caption TEXT NOT NULL DEFAULT '', hidden BOOLEAN NOT NULL DEFAULT FALSE, drive_file_id TEXT,
      delete_token TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    CREATE TABLE conference_speakers (
      id SERIAL PRIMARY KEY, conference_id INTEGER NOT NULL REFERENCES conferences(id),
      external_id TEXT NOT NULL, name TEXT NOT NULL, photo_url TEXT);
    CREATE TABLE community_discussions (id SERIAL PRIMARY KEY);
    INSERT INTO conferences (id, name, organization, logo_url) VALUES
      (1, 'One', 'Test', '/api/storage/objects/uploads/logo-one'),
      (2, 'Two', 'Test', 'https://example.com/outside-logo.png');
    INSERT INTO conference_speakers (conference_id, external_id, name, photo_url) VALUES
      (1, 's1', 'Jane', 'https://uoa-api.odchief.com/api/storage/objects/uploads/jane'),
      (1, 's2', 'Bob', 'https://example.com/bob.jpg');
    INSERT INTO congress_photos (id, conference_id, object_path, hidden) VALUES
      ('p1', 1, '/objects/uploads/community-1', false),
      ('p2', 1, '/objects/uploads/community-hidden', true);
  `);
  for (const key of ["extra-1", "extra-draft", "logo-one", "jane", "community-1", "community-hidden", "unrelated", "logo-one-old"]) {
    objects.set(`/objects/uploads/${key}`, { body: `file:${key}`, contentType: key === "unrelated" ? "text/html" : "image/png" });
  }

  const outdir = path.join(apiDir, "test", `.storage-objects-build-${process.pid}`);
  await mkdir(outdir, { recursive: true });
  const community = path.join(apiDir, "test/community");
  await build({
    entryPoints: [path.join(apiDir, "src/routes/photos.ts"), path.join(apiDir, "src/lib/storageObjectAccess.ts")],
    outdir, bundle: true, platform: "node", format: "esm", packages: "external",
    plugins: [{
      name: "storage-objects-shims",
      setup(b) {
        const shims = new Map([
          ["../lib/db", path.join(community, "db-shim.mjs")],
          ["../lib/objectStorage", path.join(community, "external-stubs.mjs")],
          ["../lib/googleDrive", path.join(community, "external-stubs.mjs")],
          ["../lib/ensureConferences", path.join(community, "external-stubs.mjs")],
          ["../lib/storageProvider", path.join(here, "storage-stub.mjs")],
        ]);
        b.onResolve({ filter: /.*/ }, (args) => (shims.has(args.path) ? { path: shims.get(args.path), external: true } : undefined));
      },
    }],
  });
  // photos.ts starts housekeeping timers on load; don't let them keep the test process alive.
  const realSetInterval = globalThis.setInterval;
  globalThis.setInterval = (...args) => { const t = realSetInterval(...args); t.unref?.(); return t; };
  let photos;
  try {
    photos = await import(pathToFileURL(path.join(outdir, "routes/photos.js")).href);
  } finally {
    globalThis.setInterval = realSetInterval;
  }
  const { objectRequestConference } = await import(pathToFileURL(path.join(outdir, "lib/storageObjectAccess.js")).href);
  const app = express();
  // Same conference step as src/app.ts for /api/storage/objects/*.
  app.use((req, res, next) => {
    req.log = { error() {}, warn() {}, info() {} };
    const resolved = objectRequestConference(req.headers["x-conference-id"], req.query.conferenceId);
    if (!resolved.ok) return res.status(400).json({ error: "bad conference" });
    req.objectConferenceId = resolved.conferenceId;
    req.conferenceId = resolved.conferenceId ?? 0;
    next();
  });
  app.use("/api", photos.default);
  await waitForPoolIdle();
  await pool.query(`INSERT INTO community_post_photos (id, conference_id, session_token, photo_id, position, object_path) VALUES
    ('e1', 1, 's', 'p1', 1, '/objects/uploads/extra-1'), ('e2', 1, 's', NULL, 0, '/objects/uploads/extra-draft')`);
  const server = createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  ctx = { adminPool, pool, schema, server, outdir, base: `http://127.0.0.1:${server.address().port}` };
});

after(async () => {
  if (!ctx) return;
  await new Promise((r) => ctx.server.close(r));
  setPool(undefined);
  await ctx.pool.end();
  await ctx.adminPool.query(`DROP SCHEMA IF EXISTS ${quote(ctx.schema)} CASCADE`);
  await ctx.adminPool.end();
  await rm(ctx.outdir, { recursive: true, force: true });
});

async function get(key, { conference, query } = {}) {
  const headers = conference === undefined ? {} : { "x-conference-id": String(conference) };
  const res = await fetch(`${ctx.base}/api/storage/objects/uploads/${key}${query ? `?${query}` : ""}`, { headers });
  return { status: res.status, type: res.headers.get("content-type"), body: await res.text() };
}

test("conference logo is served, with or without a conference (dashboard <img>)", async () => {
  for (const opts of [{}, { conference: 1 }, { query: "conferenceId=1" }]) {
    const r = await get("logo-one", opts);
    assert.equal(r.status, 200, JSON.stringify(opts));
    assert.equal(r.body, "file:logo-one");
    assert.equal(r.type, "image/png");
  }
  assert.equal((await get("logo-one", { conference: 2 })).status, 404, "not as another conference's file");
});

test("speaker headshot saved as a full address is served", async () => {
  assert.equal((await get("jane")).status, 200);
  assert.equal((await get("jane", { conference: 1 })).body, "file:jane");
  assert.equal((await get("jane", { conference: 2 })).status, 404);
});

test("community photos behave as before", async () => {
  assert.equal((await get("community-1", { conference: 1 })).status, 200);
  assert.equal((await get("community-1", { query: "conferenceId=1" })).status, 200);
  assert.equal((await get("community-1")).status, 404, "still needs the conference");
  assert.equal((await get("community-1", { conference: 2 })).status, 404);
  assert.equal((await get("community-hidden", { conference: 1 })).status, 404, "hidden stays hidden");
});

test("extra photos of a post follow the post; photos of an unshared post are private", async () => {
  assert.equal((await get("extra-1", { conference: 1 })).status, 200);
  assert.equal((await get("extra-1", { conference: 2 })).status, 404);
  assert.equal((await get("extra-draft", { conference: 1 })).status, 404);
  await ctx.pool.query("UPDATE congress_photos SET hidden = true WHERE id = 'p1'");
  assert.equal((await get("extra-1", { conference: 1 })).status, 404, "hidden with its post");
  await ctx.pool.query("UPDATE congress_photos SET hidden = false WHERE id = 'p1'");
});

test("unrelated keys in storage are never served", async () => {
  for (const key of ["unrelated", "logo-one-old", "logo", "%25", "missing"]) {
    assert.equal((await get(key)).status, 404, key);
    assert.equal((await get(key, { conference: 1 })).status, 404, `${key} with conference`);
  }
});

test("a malformed conference is still refused", async () => {
  assert.equal((await get("logo-one", { conference: "abc" })).status, 400);
  assert.equal((await get("logo-one", { query: "conferenceId=0" })).status, 400);
});
