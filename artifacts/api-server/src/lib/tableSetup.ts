import type { Pool } from "pg";

/**
 * Runs table-creation SQL in one transaction, one caller at a time.
 *
 * Several route files create the same tables as the server starts. On an empty
 * database, CREATE TABLE IF NOT EXISTS is not safe against itself: two callers
 * can both find the table missing, and the slower one fails with a duplicate-key
 * error. The lock makes the second caller wait; it is released on COMMIT or ROLLBACK.
 */
export async function runTableSetup(pool: Pick<Pool, "connect">, sql: string): Promise<void> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('table-setup'))");
    await client.query(sql);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch((rollbackErr: Error) => { broken = rollbackErr; });
    throw err;
  } finally {
    client.release(broken);
  }
}
