import type { PoolClient } from "pg";
import { pool } from "./db";
import { logger } from "./logger";
import { ensureRegistrantTables } from "./registrantTables";
import { ensureExhibitorTables } from "./exhibitorAuth";
import { RETENTION_SCHEDULES, scheduleFor, type RetentionRuleId } from "./retentionSchedule";

/*
 * Scheduled data cleanup (Release 2 spec section 9). Built ENABLED and
 * SCHEDULED for the dates Jarf approved on Dec 16, 2026 (lib/retentionSchedule.ts).
 *
 * - Each rule runs automatically once, at or after its date (early morning
 *   Mountain Time). A missed date (server asleep or down) runs on the next
 *   check. A rule never runs before its date.
 * - Admins can pause everything or one rule (stored in the database). While
 *   paused nothing is removed; a paused rule whose date has passed runs after
 *   it is resumed.
 * - Every run (scheduled or manual) is one transaction and writes one audit
 *   row with counts only, never personal data.
 * - RETENTION_TOOL_ENABLED=false is an emergency off switch; default on.
 * - Ballots (congress_votes) and Community content are never touched.
 */

type Db = Pick<PoolClient, "query">;
export type Counts = Record<string, number>;

interface RuleDef {
  title: string;
  description: string;
  /** Rows that would be affected right now (the preview). */
  preview(db: Db, conferenceId: number): Promise<Counts>;
  /** Does the work inside the caller's transaction and returns counts. */
  run(db: Db, conferenceId: number): Promise<Counts>;
}

async function tableExists(db: Db, name: string): Promise<boolean> {
  const { rows } = await db.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [name]);
  return rows[0].ok === true;
}

async function count(db: Db, sql: string, params: unknown[]): Promise<number> {
  const { rows } = await db.query(sql, params);
  return Number(rows[0]?.n ?? 0);
}

async function affected(db: Db, sql: string, params: unknown[]): Promise<number> {
  const r = await db.query(sql, params);
  return r.rowCount ?? 0;
}

const CONTACT_WHERE = `conference_id = $1 AND (email IS NOT NULL OR phone IS NOT NULL OR practice IS NOT NULL
  OR city IS NOT NULL OR state IS NOT NULL OR credentials IS NOT NULL OR claimed_at IS NOT NULL
  OR claim_session_id IS NOT NULL OR privacy_confirmed_at IS NOT NULL OR privacy_level <> 'hidden')`;

export const RULES: Record<RetentionRuleId, RuleDef> = {
  exhibitor_access_closed: {
    title: "Turn off exhibitor access",
    description: "Exhibitor access codes stop working and signed-in exhibitor phones are signed out. Leads are kept until their own date.",
    preview: async (db, c) => ({
      exhibitorAccounts: await count(db, `SELECT COUNT(*) AS n FROM conference_exhibitors WHERE conference_id = $1 AND disabled_at IS NULL`, [c]),
    }),
    run: async (db, c) => ({
      exhibitorAccounts: await affected(db, `UPDATE conference_exhibitors SET disabled_at = NOW(), updated_at = NOW() WHERE conference_id = $1 AND disabled_at IS NULL`, [c]),
      sessionsSignedOut: await affected(db, `UPDATE conference_exhibitor_sessions SET revoked_at = NOW() WHERE conference_id = $1 AND revoked_at IS NULL`, [c]),
    }),
  },
  contact_details_cleared: {
    title: "Clear attendee contact details",
    description: "Clears email, phone, practice, city, state and credentials, the privacy choice and claim status. Names and attendee type stay for UOA's attendance counts.",
    preview: async (db, c) => ({ people: await count(db, `SELECT COUNT(*) AS n FROM conference_registrants WHERE ${CONTACT_WHERE}`, [c]) }),
    run: async (db, c) => ({
      people: await affected(db, `UPDATE conference_registrants
        SET email = NULL, phone = NULL, practice = NULL, city = NULL, state = NULL, credentials = NULL,
            privacy_level = 'hidden', privacy_confirmed_at = NULL, claimed_at = NULL, claim_session_id = NULL,
            updated_at = NOW()
        WHERE ${CONTACT_WHERE}`, [c]),
    }),
  },
  exhibitor_leads_deleted: {
    title: "Delete exhibitor lead copies",
    description: "Deletes every lead an exhibitor saved in the app. Exhibitors could export until the export deadline.",
    preview: async (db, c) => ({ leads: await count(db, `SELECT COUNT(*) AS n FROM conference_exhibitor_leads WHERE conference_id = $1`, [c]) }),
    run: async (db, c) => ({ leads: await affected(db, `DELETE FROM conference_exhibitor_leads WHERE conference_id = $1`, [c]) }),
  },
  exhibitor_accounts_deleted: {
    title: "Delete exhibitor accounts",
    description: "Deletes the exhibitor company accounts and their sign-in records.",
    preview: async (db, c) => ({ exhibitorAccounts: await count(db, `SELECT COUNT(*) AS n FROM conference_exhibitors WHERE conference_id = $1`, [c]) }),
    run: async (db, c) => ({
      sessions: await affected(db, `DELETE FROM conference_exhibitor_sessions WHERE conference_id = $1`, [c]),
      leads: await affected(db, `DELETE FROM conference_exhibitor_leads WHERE conference_id = $1`, [c]),
      exhibitorAccounts: await affected(db, `DELETE FROM conference_exhibitors WHERE conference_id = $1`, [c]),
    }),
  },
  badge_scans_deleted: {
    title: "Delete \"who scanned me\" history",
    description: "Deletes the record of which attendees and exhibitors scanned whose badge.",
    preview: async (db, c) => ({ scans: await count(db, `SELECT COUNT(*) AS n FROM conference_badge_scans WHERE conference_id = $1`, [c]) }),
    run: async (db, c) => ({ scans: await affected(db, `DELETE FROM conference_badge_scans WHERE conference_id = $1`, [c]) }),
  },
  badge_codes_voided: {
    title: "Turn off printed badge codes",
    description: "Badge codes stop working (nobody can claim, scan or be scanned). People stay on the list.",
    preview: async (db, c) => ({ badges: await count(db, `SELECT COUNT(*) AS n FROM conference_registrants WHERE conference_id = $1 AND voided_at IS NULL`, [c]) }),
    run: async (db, c) => ({
      badges: await affected(db, `UPDATE conference_registrants SET voided_at = NOW(), claim_session_id = NULL, updated_at = NOW()
        WHERE conference_id = $1 AND voided_at IS NULL`, [c]),
    }),
  },
  push_tokens_deleted: {
    title: "Delete push notification tokens",
    description: "Deletes the phone addresses used to send notifications for this event, and their delivery records.",
    preview: async (db, c) => ({
      pushTokens: (await tableExists(db, "congress_push_tokens"))
        ? await count(db, `SELECT COUNT(*) AS n FROM congress_push_tokens WHERE conference_id = $1`, [c]) : 0,
    }),
    run: async (db, c) => ({
      deliveryRecords: (await tableExists(db, "congress_push_tickets"))
        ? await affected(db, `DELETE FROM congress_push_tickets WHERE conference_id = $1`, [c]) : 0,
      pushTokens: (await tableExists(db, "congress_push_tokens"))
        ? await affected(db, `DELETE FROM congress_push_tokens WHERE conference_id = $1`, [c]) : 0,
    }),
  },
  rating_rater_keys_dropped: {
    title: "Unlink course ratings from phones",
    description: "Ratings and comments stay, but nothing links them to a phone any more.",
    preview: async (db, c) => ({
      ratings: (await tableExists(db, "conference_session_ratings"))
        ? await count(db, `SELECT COUNT(*) AS n FROM conference_session_ratings WHERE conference_id = $1 AND rater_key NOT LIKE 'dropped:%'`, [c]) : 0,
    }),
    // rater_key is NOT NULL and unique per session, so it is replaced by a per-row
    // value that links to nothing (no schema change needed).
    run: async (db, c) => ({
      ratings: (await tableExists(db, "conference_session_ratings"))
        ? await affected(db, `UPDATE conference_session_ratings SET rater_key = 'dropped:' || id
            WHERE conference_id = $1 AND rater_key NOT LIKE 'dropped:%'`, [c]) : 0,
    }),
  },
  ratings_deleted: {
    title: "Delete course ratings and comments",
    description: "Deletes the course ratings and comments after they were kept 12 months for planning.",
    preview: async (db, c) => ({
      ratings: (await tableExists(db, "conference_session_ratings"))
        ? await count(db, `SELECT COUNT(*) AS n FROM conference_session_ratings WHERE conference_id = $1`, [c]) : 0,
    }),
    run: async (db, c) => ({
      ratings: (await tableExists(db, "conference_session_ratings"))
        ? await affected(db, `DELETE FROM conference_session_ratings WHERE conference_id = $1`, [c]) : 0,
    }),
  },
  registrant_names_cleared: {
    title: "Clear attendee names",
    description: "Clears the names kept for UOA's attendance counts. Attendee type stays, so counts by type still work.",
    preview: async (db, c) => ({
      people: await count(db, `SELECT COUNT(*) AS n FROM conference_registrants WHERE conference_id = $1 AND (first_name <> '' OR last_name <> '')`, [c]),
    }),
    run: async (db, c) => ({
      people: await affected(db, `UPDATE conference_registrants SET first_name = '', last_name = '', updated_at = NOW()
        WHERE conference_id = $1 AND (first_name <> '' OR last_name <> '')`, [c]),
    }),
  },
};

const OVERALL = "*";

let ensured: Promise<void> | null = null;
export function ensureRetentionTables(): Promise<void> {
  if (ensured) return ensured;
  ensured = (async () => {
    await ensureExhibitorTables();
    await ensureRegistrantTables();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conference_retention_state (
        conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
        rule_id       TEXT NOT NULL,
        paused_at     TIMESTAMPTZ,
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (conference_id, rule_id)
      )
    `);
    // Audit: one row per run, counts only.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conference_retention_runs (
        id            SERIAL PRIMARY KEY,
        conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
        rule_id       TEXT NOT NULL,
        trigger       TEXT NOT NULL CHECK (trigger IN ('scheduled', 'manual')),
        counts        JSONB NOT NULL,
        ran_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
  })();
  ensured.catch(() => {
    ensured = null;
  });
  return ensured;
}

export function retentionEnabled(): boolean {
  return (process.env.RETENTION_TOOL_ENABLED ?? "true").toLowerCase() !== "false";
}

export function isRuleId(v: unknown): v is RetentionRuleId {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(RULES, v);
}

async function pausedSet(db: Db, conferenceId: number): Promise<Set<string>> {
  const { rows } = await db.query(
    `SELECT rule_id FROM conference_retention_state WHERE conference_id = $1 AND paused_at IS NOT NULL`,
    [conferenceId],
  );
  return new Set(rows.map((r) => r.rule_id as string));
}

export async function setPaused(conferenceId: number, ruleId: RetentionRuleId | null, paused: boolean): Promise<void> {
  await ensureRetentionTables();
  await pool.query(
    `INSERT INTO conference_retention_state (conference_id, rule_id, paused_at) VALUES ($1, $2, $3)
     ON CONFLICT (conference_id, rule_id) DO UPDATE SET paused_at = EXCLUDED.paused_at, updated_at = NOW()`,
    [conferenceId, ruleId ?? OVERALL, paused ? new Date() : null],
  );
}

/**
 * Runs one rule inside a transaction and writes the audit row. Holds a
 * per-conference advisory lock, and for scheduled runs re-checks inside the
 * lock that the rule has not run yet, so two servers never run it twice.
 * Returns null if a scheduled run found it already done.
 */
export async function runRule(conferenceId: number, ruleId: RetentionRuleId, trigger: "scheduled" | "manual"): Promise<Counts | null> {
  await ensureRetentionTables();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('retention'), $1)`, [conferenceId]);
    if (trigger === "scheduled") {
      const { rows } = await client.query(
        `SELECT 1 FROM conference_retention_runs WHERE conference_id = $1 AND rule_id = $2 LIMIT 1`,
        [conferenceId, ruleId],
      );
      const paused = await pausedSet(client, conferenceId);
      if (rows[0] || paused.has(OVERALL) || paused.has(ruleId)) {
        await client.query("ROLLBACK");
        return null;
      }
    }
    const counts = await RULES[ruleId].run(client, conferenceId);
    await client.query(
      `INSERT INTO conference_retention_runs (conference_id, rule_id, trigger, counts) VALUES ($1, $2, $3, $4)`,
      [conferenceId, ruleId, trigger, JSON.stringify(counts)],
    );
    await client.query("COMMIT");
    logger.info({ conferenceId, ruleId, trigger, counts }, "data cleanup rule ran");
    return counts;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Scheduled check: runs every due, unpaused rule that has not run yet (catches up missed dates). */
export async function runDueRetention(now: Date = new Date()): Promise<Array<{ conferenceId: number; ruleId: string; counts: Counts }>> {
  if (!retentionEnabled()) return [];
  await ensureRetentionTables();
  const done: Array<{ conferenceId: number; ruleId: string; counts: Counts }> = [];
  for (const [cid, schedule] of Object.entries(RETENTION_SCHEDULES)) {
    const conferenceId = Number(cid);
    const { rows: exists } = await pool.query(`SELECT 1 FROM conferences WHERE id = $1`, [conferenceId]);
    if (!exists[0]) continue;
    const due = (Object.entries(schedule.rules) as Array<[RetentionRuleId, string]>)
      .filter(([, at]) => now.getTime() >= Date.parse(at))
      .sort((a, b) => Date.parse(a[1]) - Date.parse(b[1]));
    for (const [ruleId] of due) {
      const counts = await runRule(conferenceId, ruleId, "scheduled");
      if (counts) done.push({ conferenceId, ruleId, counts });
    }
  }
  return done;
}

export type RuleStatus = "upcoming" | "due" | "paused" | "done";

/** Everything the admin "Data cleanup" page shows. Counts only. */
export async function retentionOverview(conferenceId: number, now: Date = new Date()) {
  const schedule = scheduleFor(conferenceId);
  if (!schedule) return { scheduled: false as const, enabled: retentionEnabled() };
  await ensureRetentionTables();
  const paused = await pausedSet(pool, conferenceId);
  const { rows: runs } = await pool.query(
    `SELECT rule_id, trigger, counts, ran_at FROM conference_retention_runs WHERE conference_id = $1 ORDER BY ran_at DESC, id DESC`,
    [conferenceId],
  );
  const rules = [];
  const entries = (Object.entries(schedule.rules) as Array<[RetentionRuleId, string]>).sort((a, b) => Date.parse(a[1]) - Date.parse(b[1]));
  for (const [ruleId, runsAt] of entries) {
    const ruleRuns = runs.filter((r) => r.rule_id === ruleId);
    const isPaused = paused.has(OVERALL) || paused.has(ruleId);
    const isDue = now.getTime() >= Date.parse(runsAt);
    const status: RuleStatus = ruleRuns.length ? "done" : isPaused ? "paused" : isDue ? "due" : "upcoming";
    rules.push({
      id: ruleId,
      title: RULES[ruleId].title,
      description: RULES[ruleId].description,
      runsAt,
      status,
      paused: paused.has(ruleId),
      preview: await RULES[ruleId].preview(pool, conferenceId),
      runs: ruleRuns.map((r) => ({ trigger: r.trigger, counts: r.counts, ranAt: r.ran_at })),
    });
  }
  return {
    scheduled: true as const,
    enabled: retentionEnabled(),
    label: schedule.label,
    approvedBy: schedule.approvedBy,
    paused: paused.has(OVERALL),
    exhibitorScanningClosesAt: schedule.exhibitorScanningClosesAt,
    exhibitorExportClosesAt: schedule.exhibitorExportClosesAt,
    rules,
  };
}

/**
 * Hourly in-process check: the scheduler on the always-on Render server (Jarf,
 * Dec 16, 2026: no outside scheduler). On by default; idempotent, so several
 * instances are safe.
 */
export function startRetentionScheduler(intervalMs = 60 * 60 * 1000): void {
  if ((process.env.RETENTION_SCHEDULER_IN_PROCESS ?? "true").toLowerCase() === "false") return;
  const tick = async () => {
    try {
      const ran = await runDueRetention();
      if (ran.length) logger.info({ ran: ran.map((r) => r.ruleId) }, "scheduled data cleanup ran");
    } catch (err) {
      logger.error({ err }, "scheduled data cleanup error");
    }
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, intervalMs).unref();
}
