// Startup on an empty database: several route files create the same tables at once.
// Throwaway DATABASE_URL only; works in its own schema, which it drops.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import pg from "pg";
import { runTableSetup } from "../../src/lib/tableSetup.ts";

const schema = `table_setup_${process.pid}_${randomUUID().slice(0, 8)}`;
let admin; let pool;
before(async () => {
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required");
  admin = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 8, options: `-c search_path=${schema}` });
  await Promise.all(Array.from({ length: 8 }, () => pool.query("SELECT pg_sleep(0.05)"))); // open every connection, so callers truly overlap
});
after(async () => {
  await pool?.end();
  await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await admin?.end();
});

test("the same tables can be created by many callers at once", async () => {
  for (let round = 0; round < 20; round++) {
    const sql = `CREATE TABLE IF NOT EXISTS race_${round} (id SERIAL PRIMARY KEY, name TEXT UNIQUE)`;
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => runTableSetup(pool, sql)));
    assert.deepEqual(results.filter((r) => r.status === "rejected").map((r) => r.reason.message), []);
  }
});

test("a failed setup leaves nothing half-made, frees the lock and returns a clean connection", async () => {
  await assert.rejects(runTableSetup(pool, "CREATE TABLE half_made (id INTEGER); SELECT * FROM missing_table"), /missing_table/);
  assert.equal((await pool.query("SELECT to_regclass('half_made') AS t")).rows[0].t, null);
  await runTableSetup(pool, "CREATE TABLE half_made (id INTEGER)");
  assert.equal(pool.idleCount, pool.totalCount);
});
