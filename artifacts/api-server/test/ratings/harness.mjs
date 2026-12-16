// Shared setup for the DB-backed course-ratings suites.
// Requires DATABASE_URL of a THROWAWAY database (never production). Each run
// uses its own schema, dropped afterwards.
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
export const ADMIN_PIN = "ratings-integration-test-only";
export const CONFERENCES = [1, 2, 3, 4];
export const SESSIONS = ["s1", "s2", "s3", "s4", "s5"];

/**
 * Starts the voting + ratings routers on a random local port.
 * `prepare(pool)` runs before the first request (e.g. to create a legacy table).
 */
export async function startRatingsServer({ prepare } = {}) {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL (throwaway database) is required for the ratings suite");
  process.env.ADMIN_PIN = ADMIN_PIN;
  process.env.LOG_LEVEL = "silent";
  process.env.NODE_ENV = "production";
  delete process.env.VOTE_TOKEN_SECRET;
  delete process.env.RATING_SUBMISSIONS_PER_IP_PER_HOUR;
  delete process.env.RATING_SUBMISSIONS_PER_RATER_PER_HOUR;

  const adminPool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const schema = `ratings_test_${process.pid}_${randomUUID().replaceAll("-", "").slice(0, 10)}`;
  await adminPool.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, options: `-c search_path=${schema}` });
  setPool(pool);
  await pool.query(`CREATE TABLE conferences (id SERIAL PRIMARY KEY, name TEXT NOT NULL)`);
  for (const id of CONFERENCES) await pool.query(`INSERT INTO conferences (id, name) VALUES ($1, $2)`, [id, `Conf ${id}`]);
  await pool.query(`
    CREATE TABLE conference_sessions (
      id SERIAL PRIMARY KEY,
      conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
      external_id TEXT NOT NULL, title TEXT NOT NULL, day TEXT, start_time TEXT,
      is_para BOOLEAN NOT NULL DEFAULT false
    )`);
  for (const c of CONFERENCES) {
    for (const [i, s] of SESSIONS.entries()) {
      await pool.query(
        `INSERT INTO conference_sessions (conference_id, external_id, title, day, start_time) VALUES ($1,$2,$3,'Friday',$4)`,
        [c, s, `Session ${s}`, `0${8 + i}:00`],
      );
    }
  }
  if (prepare) await prepare(pool);

  const outdir = path.join(apiDir, "test", `.ratings-build-${process.pid}-${randomUUID().slice(0, 8)}`);
  await mkdir(outdir, { recursive: true });
  const shims = new Map([
    ["./db", path.join(here, "../community/db-shim.mjs")],
    ["../lib/db", path.join(here, "../community/db-shim.mjs")],
    ["../lib/ensureConferences", path.join(here, "../community/external-stubs.mjs")],
  ]);
  await build({
    entryPoints: [path.join(apiDir, "src/routes/voting.ts"), path.join(apiDir, "src/routes/session-ratings.ts")],
    outdir,
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    plugins: [{
      name: "ratings-shims",
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) => {
          const shim = shims.get(args.path);
          return shim ? { path: shim, external: true } : undefined;
        });
      },
    }],
  });
  const voting = await import(pathToFileURL(path.join(outdir, "voting.js")).href);
  const ratings = await import(pathToFileURL(path.join(outdir, "session-ratings.js")).href);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.conferenceId = Number(req.headers["x-conference-id"] ?? 1);
    req.log = { error() {}, info() {}, warn() {} };
    next();
  });
  app.use("/api", voting.default);
  app.use("/api", ratings.default);
  const server = createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function api(route, { method = "GET", body, admin = false, conferenceId = 1, headers = {} } = {}) {
    const h = { "x-conference-id": String(conferenceId), ...headers };
    if (admin) h["x-admin-pin"] = ADMIN_PIN;
    if (body !== undefined) h["content-type"] = "application/json";
    const res = await fetch(`${baseUrl}/api${route}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  }

  async function token(conferenceId = 1) {
    const res = await api("/voting/device", { method: "POST", conferenceId });
    if (res.status !== 200) throw new Error(`token request failed: ${res.status}`);
    return res.data.votingToken;
  }

  function rate(sessionId, tok, body, conferenceId = 1) {
    return api(`/session-ratings/${sessionId}`, {
      method: "POST", conferenceId, body, headers: tok === undefined ? {} : { "X-Device-Token": tok },
    });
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

  return { api, token, rate, pool, stop };
}
