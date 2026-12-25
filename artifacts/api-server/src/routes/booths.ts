import { Router, type Request, type Response } from "express";
import crypto from "crypto";
import { pool } from "../lib/db";
import { ensureConferencesTable } from "../lib/ensureConferences";
import { clientIp, requireAdmin, safeEqual } from "../lib/adminAuth";
import { envInt } from "../lib/rateLimit";
const router = Router();

// Conference wifi puts many attendees behind one IP, so this stays fairly
// generous (the whole venue can register in the same hour); it mainly stops
// one person scripting thousands of passports.
// Counted per conference + IP. Override with ATTENDEE_REGISTRATIONS_PER_IP_PER_HOUR.
const MAX_REGISTRATIONS_PER_IP_PER_HOUR = envInt("ATTENDEE_REGISTRATIONS_PER_IP_PER_HOUR", 1000);
const SCAN_CODE_TTL_SECONDS = 30;

// Velocity limit on *new* booth stamps per attendee. Walking the hall takes
// time; stamping every booth in seconds from shared photos does not.
const MAX_NEW_CHECKINS_PER_WINDOW = envInt("BOOTH_CHECKINS_PER_ATTENDEE_PER_10_MIN", 15);
const CHECKIN_WINDOW_MINUTES = 10;

// When true, the permanent printed QR codes are no longer accepted and every
// check-in must use a short-lived code from /booths/admin/:id/scan-code
// (shown on a screen at the booth). Default false so printed codes keep working.
function rotatingCodesRequired(): boolean {
  return process.env.BOOTH_REQUIRE_ROTATING_CODE === "true";
}

async function ensureTables() {
  // Ensure the full conferences table exists before adding FKs to it
  await ensureConferencesTable().catch(() => {});

  await pool.query(`
    CREATE TABLE IF NOT EXISTS congress_booths (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      company VARCHAR(255) NOT NULL,
      booth_number VARCHAR(50),
      description TEXT,
      secret_token VARCHAR(255) NOT NULL UNIQUE,
      created_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS congress_attendees (
      id SERIAL PRIMARY KEY,
      token VARCHAR(64) NOT NULL UNIQUE,
      name VARCHAR(255),
      email VARCHAR(255),
      email_consent BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS congress_booth_visits (
      id SERIAL PRIMARY KEY,
      booth_id INTEGER REFERENCES congress_booths(id) ON DELETE CASCADE,
      attendee_id INTEGER REFERENCES congress_attendees(id) ON DELETE CASCADE,
      attendee_name VARCHAR(255),
      attendee_email VARCHAR(255),
      email_consent BOOLEAN NOT NULL DEFAULT FALSE,
      visited_at TIMESTAMP DEFAULT NOW(),
      UNIQUE(booth_id, attendee_id)
    );

    CREATE TABLE IF NOT EXISTS congress_checkin_nonces (
      nonce VARCHAR(64) PRIMARY KEY,
      attendee_id INTEGER NOT NULL REFERENCES congress_attendees(id) ON DELETE CASCADE,
      booth_id INTEGER NOT NULL REFERENCES congress_booths(id) ON DELETE CASCADE,
      expires_at TIMESTAMP NOT NULL,
      used BOOLEAN NOT NULL DEFAULT FALSE
    );

    CREATE TABLE IF NOT EXISTS congress_booth_scan_codes (
      code VARCHAR(64) PRIMARY KEY,
      booth_id INTEGER NOT NULL REFERENCES congress_booths(id) ON DELETE CASCADE,
      expires_at TIMESTAMP NOT NULL,
      used BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS congress_registration_rate (
      ip VARCHAR(64) NOT NULL,
      window_start TIMESTAMP NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (ip, window_start)
    );
  `);

  await pool.query(`
    ALTER TABLE congress_booths
    ADD COLUMN IF NOT EXISTS conference_id INTEGER NOT NULL DEFAULT 1;
  `).catch(() => {});

  await pool.query(`
    ALTER TABLE congress_attendees
    ADD COLUMN IF NOT EXISTS conference_id INTEGER NOT NULL DEFAULT 1;
  `).catch(() => {});
  await pool.query(`
    DO $$ BEGIN
      ALTER TABLE congress_booths
        ADD CONSTRAINT fk_booths_conf
        FOREIGN KEY (conference_id) REFERENCES conferences(id);
    EXCEPTION WHEN others THEN NULL; END $$;
  `).catch(() => {});
  await pool.query(`
    DO $$ BEGIN
      ALTER TABLE congress_attendees
        ADD CONSTRAINT fk_attendees_conf
        FOREIGN KEY (conference_id) REFERENCES conferences(id);
    EXCEPTION WHEN others THEN NULL; END $$;
  `).catch(() => {});

  await pool.query(`
    ALTER TABLE congress_booth_visits
    ADD COLUMN IF NOT EXISTS attendee_id INTEGER REFERENCES congress_attendees(id) ON DELETE CASCADE;
  `);

  await pool.query(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'congress_booth_visits' AND column_name = 'device_id'
      ) THEN
        ALTER TABLE congress_booth_visits ALTER COLUMN device_id DROP NOT NULL;
      END IF;
    END $$;
  `);

  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_booth_visits_booth_attendee'
      ) THEN
        ALTER TABLE congress_booth_visits
          ADD CONSTRAINT uq_booth_visits_booth_attendee UNIQUE (booth_id, attendee_id);
      END IF;
    END $$;
  `);

  await pool.query(`
    ALTER TABLE congress_booth_visits
    ADD COLUMN IF NOT EXISTS attendee_email VARCHAR(255);
  `);

  await pool.query(`
    ALTER TABLE congress_booth_visits
    ADD COLUMN IF NOT EXISTS email_consent BOOLEAN NOT NULL DEFAULT FALSE;
  `);

  // Fix corrupted production records for Blue River Medical and Optos
  await pool.query(`
    UPDATE congress_booths
    SET name = 'Blue River Medical, Inc',
        company = 'Blue River Medical, Inc',
        booth_number = '400'
    WHERE id = 36
      AND (booth_number IS NULL OR booth_number != '400');
  `);
  await pool.query(`
    UPDATE congress_booths
    SET name = 'Optos, Inc',
        company = 'Optos, Inc',
        booth_number = '415'
    WHERE id = 46
      AND (booth_number IS NULL OR booth_number != '415');
  `);
}

ensureTables().catch(console.error);

async function resolveAttendee(token: string, conferenceId: number): Promise<{ id: number } | null> {
  if (!token || typeof token !== "string" || token.length < 16 || token.length > 128) return null;
  const { rows } = await pool.query(
    "SELECT id FROM congress_attendees WHERE token = $1 AND conference_id = $2",
    [token, conferenceId]
  );
  return rows.length > 0 ? rows[0] : null;
}

async function checkAndIncrementRegistrationRate(ip: string): Promise<boolean> {
  const windowStart = new Date();
  windowStart.setMinutes(Math.floor(windowStart.getMinutes() / 60) * 60, 0, 0);

  const result = await pool.query(
    `INSERT INTO congress_registration_rate (ip, window_start, count)
     VALUES ($1, $2, 1)
     ON CONFLICT (ip, window_start)
     DO UPDATE SET count = congress_registration_rate.count + 1
     RETURNING count`,
    [ip, windowStart]
  );
  return result.rows[0].count <= MAX_REGISTRATIONS_PER_IP_PER_HOUR;
}

// POST /api/attendees/register — issue a server-generated attendee credential (rate-limited per IP)
router.post("/attendees/register", async (req: Request, res: Response) => {
  const ip = clientIp(req);
  const allowed = await checkAndIncrementRegistrationRate(`${req.conferenceId}:${ip}`);
  if (!allowed) {
    return res.status(429).json({ error: "Too many registrations from this network. Please try again later." });
  }

  const token = crypto.randomBytes(32).toString("hex");
  const { rows } = await pool.query(
    `INSERT INTO congress_attendees (token, conference_id) VALUES ($1, $2) RETURNING id`,
    [token, req.conferenceId]
  );
  return res.json({ attendeeToken: token, attendeeId: rows[0].id });
});

// PATCH /api/attendees/profile — update name/email/consent for an existing attendee token
router.patch("/attendees/profile", async (req: Request, res: Response) => {
  const { attendeeToken, name, email, emailConsent } = req.body as {
    attendeeToken?: string;
    name?: string;
    email?: string;
    emailConsent?: boolean;
  };
  const attendee = await resolveAttendee(attendeeToken ?? "", req.conferenceId);
  if (!attendee) return res.status(403).json({ error: "Invalid attendee token" });

  await pool.query(
    `UPDATE congress_attendees SET name = $2, email = $3, email_consent = $4 WHERE id = $1`,
    [attendee.id, name || null, email || null, emailConsent === true]
  );
  return res.json({ success: true });
});

// GET /api/booths?attendeeToken=xxx  — list all booths with visit status
router.get("/booths", async (req: Request, res: Response) => {
  const token = (req.query.attendeeToken as string) || "";
  const attendee = token ? await resolveAttendee(token, req.conferenceId) : null;
  const attendeeId = attendee?.id ?? null;

  const { rows } = await pool.query(
    `SELECT b.id, b.name, b.company, b.booth_number, b.description, b.created_at,
            (SELECT COUNT(*) FROM congress_booth_visits v WHERE v.booth_id = b.id AND v.attendee_id IS NOT NULL) AS visit_count,
            CASE WHEN $1::integer IS NOT NULL
              THEN EXISTS(SELECT 1 FROM congress_booth_visits v WHERE v.booth_id = b.id AND v.attendee_id = $1)
              ELSE FALSE
            END AS visited
     FROM congress_booths b
     WHERE b.conference_id = $2
     ORDER BY b.booth_number ASC, b.name ASC`,
    [attendeeId, req.conferenceId]
  );
  const total = rows.length;
  const visitedCount = rows.filter((r) => r.visited).length;
  res.json({ booths: rows, total, visitedCount, complete: total > 0 && visitedCount === total });
});

// POST /api/booths/admin/:id/scan-code — issue a fresh short-lived one-time scan code for a booth (admin only)
router.post("/booths/admin/:id/scan-code", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res, 403)) return;
  if (typeof req.params.id !== "string") return res.status(400).json({ error: "Invalid booth ID" });
  const boothId = parseInt(String(req.params.id), 10);
  if (isNaN(boothId)) return res.status(400).json({ error: "Invalid booth ID" });

  const boothRes = await pool.query(
    "SELECT id FROM congress_booths WHERE id = $1 AND conference_id = $2",
    [boothId, req.conferenceId]
  );
  if (boothRes.rows.length === 0) return res.status(404).json({ error: "Booth not found" });

  const code = crypto.randomBytes(16).toString("hex");

  // Expiry is computed in the database so it is compared against the same clock at check-in.
  const { rows } = await pool.query(
    `INSERT INTO congress_booth_scan_codes (code, booth_id, expires_at)
     VALUES ($1, $2, NOW() + make_interval(secs => $3))
     RETURNING expires_at`,
    [code, boothId, SCAN_CODE_TTL_SECONDS]
  );
  // Clean up long-expired codes opportunistically.
  pool.query(`DELETE FROM congress_booth_scan_codes WHERE expires_at < NOW() - INTERVAL '1 day'`).catch(() => {});

  return res.json({
    code,
    boothId,
    expiresAt: rows[0].expires_at,
    ttlSeconds: SCAN_CODE_TTL_SECONDS,
    // What the booth screen should render as a QR code for attendees to scan.
    qrPayload: `uoa2026:boothcode:${boothId}:${code}`,
  });
});

// POST /api/booths/checkin-nonce — issue a booth-scoped, single-use nonce tied to a server attendee ID
router.post("/booths/checkin-nonce", async (req: Request, res: Response) => {
  const { attendeeToken, boothId } = req.body as { attendeeToken?: string; boothId?: number };

  const attendee = await resolveAttendee(attendeeToken ?? "", req.conferenceId);
  if (!attendee) return res.status(403).json({ error: "Invalid attendee token" });

  if (!boothId || isNaN(Number(boothId))) {
    return res.status(400).json({ error: "Missing boothId" });
  }

  const boothRes = await pool.query(
    "SELECT id FROM congress_booths WHERE id = $1 AND conference_id = $2",
    [boothId, req.conferenceId]
  );
  if (boothRes.rows.length === 0) return res.status(404).json({ error: "Booth not found" });

  const nonce = crypto.randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

  await pool.query(
    `INSERT INTO congress_checkin_nonces (nonce, attendee_id, booth_id, expires_at) VALUES ($1, $2, $3, $4)`,
    [nonce, attendee.id, boothId, expiresAt]
  );

  return res.json({ nonce });
});

// POST /api/booths/checkin — record a booth visit.
// Accepts either a short-lived rotating `scanCode` (from /booths/admin/:id/scan-code,
// valid ~30 s) or, unless BOOTH_REQUIRE_ROTATING_CODE=true, the booth's permanent
// printed-QR `secretToken`. New stamps are velocity-limited per attendee.
router.post("/booths/checkin", async (req: Request, res: Response) => {
  const { boothId, secretToken, scanCode, attendeeToken, attendeeName, attendeeEmail, emailConsent } = req.body as {
    boothId: number;
    secretToken?: string;
    scanCode?: string;
    attendeeToken: string;
    attendeeName?: string;
    attendeeEmail?: string;
    emailConsent?: boolean;
  };

  if (!boothId || (!secretToken && !scanCode) || !attendeeToken) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  const attendee = await resolveAttendee(attendeeToken, req.conferenceId);
  if (!attendee) return res.status(403).json({ error: "Invalid attendee token" });

  const boothRes = await pool.query(
    "SELECT id, name, company, booth_number, secret_token FROM congress_booths WHERE id = $1 AND conference_id = $2",
    [boothId, req.conferenceId]
  );
  if (boothRes.rows.length === 0) {
    return res.status(404).json({ error: "Booth not found" });
  }
  const booth = boothRes.rows[0];

  let codeValid = false;
  if (typeof scanCode === "string" && scanCode.length > 0) {
    const codeRes = await pool.query(
      `SELECT 1 FROM congress_booth_scan_codes
       WHERE code = $1 AND booth_id = $2 AND expires_at > NOW()`,
      [scanCode, booth.id]
    );
    codeValid = codeRes.rows.length > 0;
    if (!codeValid) {
      return res.status(403).json({ error: "This booth code has expired. Please scan the code on the booth screen again." });
    }
  } else if (typeof secretToken === "string") {
    if (rotatingCodesRequired()) {
      return res.status(403).json({ error: "Please scan the live code shown on the booth's screen." });
    }
    codeValid = safeEqual(secretToken, String(booth.secret_token));
  }

  if (!codeValid) {
    return res.status(403).json({ error: "Invalid booth QR code" });
  }

  // Velocity check (only for booths this attendee has not visited yet).
  const { rows: velocity } = await pool.query(
    `SELECT
       EXISTS(SELECT 1 FROM congress_booth_visits WHERE booth_id = $1 AND attendee_id = $2) AS already,
       (SELECT COUNT(*)::int FROM congress_booth_visits
         WHERE attendee_id = $2 AND visited_at > NOW() - make_interval(mins => $3)) AS recent`,
    [booth.id, attendee.id, CHECKIN_WINDOW_MINUTES]
  );
  if (!velocity[0].already && velocity[0].recent >= MAX_NEW_CHECKINS_PER_WINDOW) {
    return res.status(429).json({
      error: "You're checking in very quickly. Please wait a few minutes and scan this booth again.",
    });
  }

  const consent = emailConsent === true;
  const name = attendeeName || null;
  const email = attendeeEmail || null;

  try {
    await pool.query(
      `INSERT INTO congress_booth_visits (booth_id, attendee_id, attendee_name, attendee_email, email_consent)
       VALUES ($1, $2, $3, $4, $5)`,
      [boothId, attendee.id, name, email, consent]
    );
  } catch (err: any) {
    if (err.code === "23505") {
      await pool.query(
        `UPDATE congress_booth_visits
         SET attendee_name = $3, attendee_email = $4, email_consent = $5
         WHERE booth_id = $1 AND attendee_id = $2`,
        [boothId, attendee.id, name, email, consent]
      );
      return res.json({ success: true, alreadyVisited: true, booth: { id: booth.id, name: booth.name, company: booth.company } });
    }
    throw err;
  }

  return res.json({ success: true, alreadyVisited: false, booth: { id: booth.id, name: booth.name, company: booth.company } });
});

// GET /api/booths/admin — admin view with tokens and visit counts
router.get("/booths/admin", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res, 403)) return;
  const { rows } = await pool.query(
    `SELECT b.id, b.name, b.company, b.booth_number, b.description, b.created_at,
            (SELECT COUNT(*) FROM congress_booth_visits v WHERE v.booth_id = b.id AND v.attendee_id IS NOT NULL) AS visit_count
     FROM congress_booths b
     WHERE b.conference_id = $1
     ORDER BY b.booth_number ASC, b.name ASC`,
    [req.conferenceId]
  );
  return res.json({ booths: rows });
});

// GET /api/booths/admin/analytics — per-booth visitor details for sponsor reporting
router.get("/booths/admin/analytics", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res, 403)) return;
  const { rows: booths } = await pool.query(
    `SELECT b.id, b.name, b.company, b.booth_number,
            (SELECT COUNT(*) FROM congress_booth_visits v WHERE v.booth_id = b.id AND v.attendee_id IS NOT NULL) AS visit_count
     FROM congress_booths b
     WHERE b.conference_id = $1
     ORDER BY visit_count DESC, b.booth_number ASC`,
    [req.conferenceId]
  );
  const { rows: visits } = await pool.query(
    `SELECT v.booth_id, v.attendee_name,
            CASE WHEN v.email_consent = TRUE THEN v.attendee_email ELSE NULL END AS attendee_email,
            v.email_consent, v.attendee_id, v.visited_at
     FROM congress_booth_visits v
     JOIN congress_booths b ON b.id = v.booth_id
     WHERE v.attendee_id IS NOT NULL AND b.conference_id = $1
     ORDER BY v.visited_at ASC`,
    [req.conferenceId]
  );
  const visitsByBooth: Record<number, typeof visits> = {};
  for (const v of visits) {
    if (!visitsByBooth[v.booth_id]) visitsByBooth[v.booth_id] = [];
    visitsByBooth[v.booth_id].push(v);
  }
  const result = booths.map((b) => ({
    ...b,
    visitors: visitsByBooth[b.id] ?? [],
  }));
  const totalVisits = visits.length;
  const uniqueAttendees = new Set(visits.map((v) => v.attendee_id)).size;
  return res.json({ booths: result, totalVisits, uniqueAttendees });
});

// GET /api/booths/admin/entries — raffle entries (attendees that visited all booths)
router.get("/booths/admin/entries", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res, 403)) return;
  const totalRes = await pool.query(
    "SELECT COUNT(*) as count FROM congress_booths WHERE conference_id = $1",
    [req.conferenceId]
  );
  const total = parseInt(totalRes.rows[0].count, 10);
  if (total === 0) return res.json({ entries: [], total: 0 });

  const { rows } = await pool.query(
    `SELECT v.attendee_id,
            MAX(v.attendee_name) AS attendee_name,
            COUNT(DISTINCT v.booth_id) AS booths_visited,
            MAX(v.visited_at) AS last_visit
     FROM congress_booth_visits v
     JOIN congress_booths b ON b.id = v.booth_id
     WHERE v.attendee_id IS NOT NULL AND b.conference_id = $1
     GROUP BY v.attendee_id
     HAVING COUNT(DISTINCT v.booth_id) = $2
     ORDER BY last_visit ASC`,
    [req.conferenceId, total]
  );
  return res.json({ entries: rows, total, raffleCount: rows.length });
});

// POST /api/booths — create booth (admin)
router.post("/booths", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res, 403)) return;
  const { name, company, boothNumber, description } = req.body as {
    name: string;
    company: string;
    boothNumber?: string;
    description?: string;
  };
  if (!name || !company) {
    return res.status(400).json({ error: "name and company are required" });
  }
  const secretToken = crypto.randomBytes(16).toString("hex");
  const { rows } = await pool.query(
    `INSERT INTO congress_booths (name, company, booth_number, description, secret_token, conference_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [name, company, boothNumber || null, description || null, secretToken, req.conferenceId]
  );
  return res.json({ booth: rows[0] });
});

// DELETE /api/booths/:id — delete booth (admin)
router.delete("/booths/:id", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res, 403)) return;
  await pool.query(
    "DELETE FROM congress_booths WHERE id = $1 AND conference_id = $2",
    [req.params.id, req.conferenceId]
  );
  return res.json({ success: true });
});

export default router;
