import { pool } from "./db";

/*
 * Release 2 badge-identity tables. Additive only: CREATE ... IF NOT EXISTS and
 * ADD COLUMN IF NOT EXISTS. Rows are never hard-deleted by these routes;
 * people are "voided" (soft) instead.
 */
let ensured: Promise<void> | null = null;

export function ensureRegistrantTables(): Promise<void> {
  if (ensured) return ensured;
  ensured = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conference_registrants (
        id                   SERIAL PRIMARY KEY,
        conference_id        INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
        badge_code           TEXT NOT NULL,
        first_name           TEXT NOT NULL DEFAULT '',
        last_name            TEXT NOT NULL DEFAULT '',
        credentials          TEXT,
        practice             TEXT,
        city                 TEXT,
        state                TEXT,
        email                TEXT,
        phone                TEXT,
        attendee_type        TEXT NOT NULL DEFAULT 'Attendee',
        source               TEXT NOT NULL DEFAULT 'import' CHECK (source IN ('import', 'late_add')),
        privacy_level        TEXT NOT NULL DEFAULT 'name' CHECK (privacy_level IN ('hidden', 'name', 'full')),
        privacy_confirmed_at TIMESTAMPTZ,
        details_deleted_at   TIMESTAMPTZ,
        claimed_at           TIMESTAMPTZ,
        claim_session_id     TEXT,
        printed_at           TIMESTAMPTZ,
        voided_at            TIMESTAMPTZ,
        created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (conference_id, badge_code)
      )
    `);
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS conference_registrants_email_uq
        ON conference_registrants (conference_id, lower(email))
        WHERE email IS NOT NULL AND email <> ''
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS conference_registrants_name_idx
        ON conference_registrants (conference_id, lower(last_name), lower(first_name))
    `);
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS conference_registrants_session_uq
        ON conference_registrants (claim_session_id) WHERE claim_session_id IS NOT NULL
    `);
    // Small "who did what" log; registrant id only, no personal data.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conference_registrant_events (
        id            SERIAL PRIMARY KEY,
        conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
        registrant_id INTEGER NOT NULL REFERENCES conference_registrants(id) ON DELETE CASCADE,
        event         TEXT NOT NULL,
        actor         TEXT NOT NULL,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS conference_registrant_events_reg_idx
        ON conference_registrant_events (registrant_id, created_at DESC)
    `);
    // "Who scanned me": one row per (scanned person, scanner), latest time kept.
    // scanner_key is 'a:<registrant id>' for attendees or 'e:<exhibitor id>'.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conference_badge_scans (
        id                    SERIAL PRIMARY KEY,
        conference_id         INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
        scanned_registrant_id INTEGER NOT NULL REFERENCES conference_registrants(id) ON DELETE CASCADE,
        scanner_key           TEXT NOT NULL,
        scanner_registrant_id INTEGER,
        exhibitor_id          INTEGER,
        first_scanned_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_scanned_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (conference_id, scanned_registrant_id, scanner_key)
      )
    `);
  })();
  ensured.catch(() => {
    ensured = null;
  });
  return ensured;
}

export type EventActor = "admin" | "attendee" | "system" | "exhibitor";

export async function logRegistrantEvent(
  db: { query: typeof pool.query },
  conferenceId: number,
  registrantId: number,
  event: string,
  actor: EventActor,
): Promise<void> {
  await db.query(
    `INSERT INTO conference_registrant_events (conference_id, registrant_id, event, actor) VALUES ($1, $2, $3, $4)`,
    [conferenceId, registrantId, event, actor],
  );
}
