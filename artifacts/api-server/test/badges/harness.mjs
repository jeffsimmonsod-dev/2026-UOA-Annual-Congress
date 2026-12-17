// Shared setup for the DB-backed Release 2 suites (badges, attendees and,
// later, exhibitors and data cleanup). Requires DATABASE_URL of a THROWAWAY
// database (never production). Each run uses its own schema, dropped after.
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import express from "express";
import pg from "pg";
import { build } from "esbuild";
import { setPool, waitForPoolIdle } from "../community/db-shim.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, "../..");
export const ADMIN_PIN = "badges-integration-test-only";

/**
 * Builds and mounts the given route files (names under src/routes, no .ts).
 * `env` is applied before the routes load (limits are read at load time).
 */
export async function startServer({ routes, env = {}, conferences = [1, 2], prepare }) {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL (throwaway database) is required");
  Object.assign(process.env, { ADMIN_PIN, LOG_LEVEL: "silent", NODE_ENV: "production" }, env);
  delete process.env.VOTE_TOKEN_SECRET;

  const adminPool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const schema = `r2_test_${process.pid}_${randomUUID().replaceAll("-", "").slice(0, 10)}`;
  await adminPool.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 20, options: `-c search_path=${schema}` });
  setPool(pool);
  await pool.query(`CREATE TABLE conferences (id SERIAL PRIMARY KEY, name TEXT NOT NULL)`);
  for (const id of conferences) await pool.query(`INSERT INTO conferences (id, name) VALUES ($1, $2)`, [id, `Conf ${id}`]);
  if (prepare) await prepare(pool);

  const outdir = path.join(apiDir, "test", `.r2-build-${process.pid}-${randomUUID().slice(0, 8)}`);
  await mkdir(outdir, { recursive: true });
  const shims = new Map([
    ["./db", path.join(here, "../community/db-shim.mjs")],
    ["../lib/db", path.join(here, "../community/db-shim.mjs")],
    ["../lib/ensureConferences", path.join(here, "../community/external-stubs.mjs")],
  ]);
  await build({
    entryPoints: routes.map((r) => path.join(apiDir, `src/routes/${r}.ts`)),
    outdir,
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    plugins: [{
      name: "r2-shims",
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) => {
          const shim = shims.get(args.path);
          return shim ? { path: shim, external: true } : undefined;
        });
      },
    }],
  });
  // The real JSON body parsers from src/lib/bodyParsers.ts (100 KB default,
  // larger limit only for the registration import), exactly as app.ts installs them.
  await build({
    entryPoints: [path.join(apiDir, "src/lib/bodyParsers.ts")],
    outfile: path.join(outdir, "parsers", "bodyParsers.js"),
    bundle: true, platform: "node", format: "esm", packages: "external",
  });
  const { installJsonParsers } = await import(pathToFileURL(path.join(outdir, "parsers", "bodyParsers.js")).href);
  const app = express();
  app.set("trust proxy", 1); // as in production: req.ip comes from X-Forwarded-For set by the proxy
  installJsonParsers(app);
  app.use((req, _res, next) => {
    req.conferenceId = Number(req.headers["x-conference-id"] ?? 1);
    req.log = { error(...a) { if (process.env.R2_TEST_DEBUG) console.error(...a); }, info() {}, warn() {} };
    next();
  });
  const modules = {};
  for (const r of routes) {
    const mod = await import(pathToFileURL(path.join(outdir, `${r}.js`)).href);
    modules[r] = mod;
    app.use("/api", mod.default);
  }
  const server = createServer(app);
  server.keepAliveTimeout = 1;
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function api(route, { method = "GET", body, admin = false, conferenceId = 1, headers = {}, ip, raw = false } = {}) {
    const h = { "x-conference-id": String(conferenceId), ...headers };
    if (admin) h["x-admin-pin"] = ADMIN_PIN;
    if (ip) h["x-forwarded-for"] = ip;
    if (body !== undefined) h["content-type"] = "application/json";
    const res = await fetch(`${baseUrl}/api${route}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    if (raw) return { status: res.status, text: await res.text(), headers: res.headers };
    return { status: res.status, data: await res.json().catch(() => ({})) };
  }

  async function stop() {
    await waitForPoolIdle();
    await new Promise((r) => server.close(r));
    setPool(undefined);
    await pool.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await adminPool.end();
    await rm(outdir, { recursive: true, force: true });
  }

  return { api, pool, stop, modules };
}

/** Imports rows through the real preview + commit API; returns the commit result. */
export async function importRows(api, rows, conferenceId = 1) {
  const res = await api("/registrants/import/commit", { method: "POST", admin: true, conferenceId, body: { rows } });
  if (res.status !== 200) throw new Error(`import failed: ${res.status} ${JSON.stringify(res.data)}`);
  return res.data;
}

/** Raw badge code for a registrant (tests only read it straight from the throwaway DB). */
export async function codeOf(pool, email) {
  const { rows } = await pool.query(`SELECT badge_code FROM conference_registrants WHERE email = $1`, [email]);
  return rows[0].badge_code;
}

/** Claims the badge and confirms a privacy level; returns the attendee token. */
export async function claimAs(api, code, level = "name", conferenceId = 1) {
  const claim = await api("/badges/claim", { method: "POST", conferenceId, body: { code } });
  if (claim.status !== 200) throw new Error(`claim failed: ${claim.status} ${JSON.stringify(claim.data)}`);
  const token = claim.data.attendeeToken;
  const p = await api("/attendee/privacy", { method: "PUT", conferenceId, body: { level }, headers: { "x-attendee-token": token } });
  if (p.status !== 200) throw new Error(`privacy failed: ${p.status}`);
  return token;
}
