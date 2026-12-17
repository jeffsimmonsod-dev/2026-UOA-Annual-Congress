import { pool } from "./db";
import { logger } from "./logger";
import { checkReceipts, ensurePushTables, runScheduledAnnouncements } from "./push";

/*
 * "Quiet" in-process push timer: PUSH_SCHEDULER_IN_PROCESS=quiet.
 *
 * Why: the new database (Neon, free plan) sleeps after 5 minutes without
 * queries and includes about 400 awake hours a month at the smallest size;
 * going over pauses the database until the next month. The regular timer
 * (PUSH_SCHEDULER_IN_PROCESS=true) queries every 30 seconds, which keeps the
 * database awake all month (about 730 hours).
 *
 * The quiet timer still ticks every 30 seconds, but only touches the database
 * when something can be due:
 *  - right after the server starts;
 *  - at the time of the next scheduled announcement, retry or receipt check
 *    (worked out from the database after each check);
 *  - right after this server schedules, cancels or sends an announcement
 *    (wakePushScheduler(), called by routes/push.ts);
 *  - otherwise once an hour as a safety net (PUSH_SCHEDULER_SAFETY_CHECK_MINUTES).
 *
 * The sending itself is the existing runScheduledAnnouncements() and
 * checkReceipts(), unchanged: rows are claimed in the database first, so two
 * servers (e.g. old and new during a deploy) still never send one twice.
 *
 * Unset or "true" keep today's behavior; Replit sets neither.
 */

const TICK_MS = 30_000;
const DEFAULT_SAFETY_MINUTES = 60;
// Must match lib/push.ts: claims go stale after 10 minutes; receipts are read
// 15 minutes after sending; a "checking" batch is retried after 10 minutes.
const CLAIM_TIMEOUT_MINUTES = 10;
const RECEIPT_DELAY_MINUTES = 15;

export type PushSchedulerMode = "off" | "regular" | "quiet";

export function pushSchedulerModeFromEnv(env: NodeJS.ProcessEnv = process.env): PushSchedulerMode {
  const raw = (env["PUSH_SCHEDULER_IN_PROCESS"] ?? "").trim().toLowerCase();
  if (raw === "true") return "regular";
  if (raw === "quiet") return "quiet";
  return "off"; // unset or anything else: as before (only "true" turned it on)
}

export function safetyCheckMinutesFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env["PUSH_SCHEDULER_SAFETY_CHECK_MINUTES"] ?? "").trim();
  if (!/^\d+$/.test(raw)) return DEFAULT_SAFETY_MINUTES;
  return Math.min(Math.max(Number(raw), 5), 24 * 60);
}

let nextCheckAt = 0; // 0 = check on the next tick

/** Call after anything that may create work for the timer (schedule, cancel, send). */
export function wakePushScheduler(): void {
  nextCheckAt = 0;
}

/** When the timer next needs the database, from what is pending now. */
export async function nextPushWorkAt(now: number = Date.now()): Promise<number | null> {
  await ensurePushTables();
  const { rows } = await pool.query<{ next_announcement: Date | null; next_receipt: Date | null }>(
    `SELECT
       (SELECT MIN(CASE WHEN claimed_at IS NOT NULL
                        THEN GREATEST(scheduled_for, claimed_at + make_interval(mins => $1))
                        ELSE scheduled_for END)
          FROM congress_scheduled_announcements
         WHERE sent_at IS NULL AND failed_at IS NULL) AS next_announcement,
       (SELECT MIN(CASE WHEN status = 'checking'
                        THEN GREATEST(checked_at + INTERVAL '10 minutes', created_at + make_interval(mins => $2))
                        ELSE created_at + make_interval(mins => $2) END)
          FROM congress_push_tickets
         WHERE status IN ('pending', 'checking')) AS next_receipt`,
    [CLAIM_TIMEOUT_MINUTES, RECEIPT_DELAY_MINUTES],
  );
  const times = [rows[0]?.next_announcement, rows[0]?.next_receipt]
    .filter((d): d is Date => d != null)
    .map((d) => new Date(d).getTime());
  if (!times.length) return null;
  return Math.max(Math.min(...times), now);
}

/** One tick. Exported for tests; returns whether the database was used. */
export async function quietTick(now: number = Date.now(), safetyMinutes = DEFAULT_SAFETY_MINUTES): Promise<boolean> {
  if (now < nextCheckAt) return false;
  // Until the check finishes, don't start another one.
  nextCheckAt = now + safetyMinutes * 60_000;
  try {
    await runScheduledAnnouncements();
    await checkReceipts();
    const next = await nextPushWorkAt(Date.now());
    const safety = Date.now() + safetyMinutes * 60_000;
    // An earlier wake (from a route) during this check wins.
    if (nextCheckAt !== 0) nextCheckAt = next === null ? safety : Math.min(next, safety);
  } catch (err) {
    // Database asleep-and-failing or other trouble: try again in a minute.
    nextCheckAt = Date.now() + 60_000;
    throw err;
  }
  return true;
}

export function startQuietScheduler(env: NodeJS.ProcessEnv = process.env): void {
  const safetyMinutes = safetyCheckMinutesFromEnv(env);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await quietTick(Date.now(), safetyMinutes);
    } catch (err) {
      logger.error({ err }, "quiet push scheduler error");
    } finally {
      running = false;
    }
  };
  setInterval(tick, TICK_MS).unref();
  setTimeout(tick, 5_000).unref();
  logger.info({ tickMs: TICK_MS, safetyMinutes }, "quiet in-process push scheduler enabled");
}

/** For tests. */
export function resetQuietSchedulerForTests(): void {
  nextCheckAt = 0;
}
export function nextCheckAtForTests(): number {
  return nextCheckAt;
}
