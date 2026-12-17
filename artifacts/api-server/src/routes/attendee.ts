import { Router, type Request, type Response } from "express";
import { pool } from "../lib/db";
import { clientIp } from "../lib/adminAuth";
import { SlidingWindowLimiter, envInt } from "../lib/rateLimit";
import { badgePayload, formatCode, parseBadgeInput } from "../lib/badgeCode";
import { claimLimitsFromEnv, sessionKey } from "../lib/badgeClaimLimits";
import { ensureRegistrantTables, logRegistrantEvent } from "../lib/registrantTables";
import { issueAttendeeSession, requireAttendee, type AttendeeRow } from "../lib/attendeeSession";
import { isPrivacyLevel, normalizeRegistrantRow, sharedCard } from "../lib/registrants";
import { ensureExhibitorTables } from "../lib/exhibitorAuth";

/*
 * Phone-facing Release 2 routes: claim a badge, my profile and privacy level,
 * delete my details, attendee directory, scan someone, people who scanned me.
 * The server applies each person's privacy level to every response; the
 * phone never receives a field it should not show.
 */
const router = Router();

const claimLimits = claimLimitsFromEnv();
const FAILURE_DELAY_MS = envInt("BADGE_CLAIM_FAILURE_DELAY_MS", 300);
const directoryLimiter = new SlidingWindowLimiter(envInt("DIRECTORY_REQUESTS_PER_SESSION_PER_10_MIN", 120), 10 * 60 * 1000);
const scanLimiter = new SlidingWindowLimiter(envInt("ATTENDEE_SCANS_PER_SESSION_PER_HOUR", 300), 60 * 60 * 1000);
setInterval(() => {
  claimLimits.prune();
  directoryLimiter.prune();
  scanLimiter.prune();
}, 5 * 60 * 1000).unref();

const DIRECTORY_PAGE = 50;
const NOT_FOUND = "We couldn't find a badge with that code. Check it and try again, or ask the registration desk.";
const ALREADY_CLAIMED = "This badge is already claimed. If this is your badge, ask the registration desk to reset it.";
const BLOCKED = "Too many wrong codes from this network. Please wait a few minutes and try again, or ask the registration desk.";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The attendee's own view of their record (only ever sent to their own session). */
function meView(r: AttendeeRow & { badge_code: string }) {
  return {
    firstName: r.first_name,
    lastName: r.last_name,
    credentials: r.credentials,
    practice: r.practice,
    city: r.city,
    state: r.state,
    email: r.email,
    phone: r.phone,
    attendeeType: r.attendee_type,
    privacyLevel: r.privacy_level,
    privacyConfirmed: r.privacy_confirmed_at !== null,
    badgeCode: formatCode(r.badge_code),
    qrPayload: badgePayload(r.conference_id, r.badge_code),
  };
}

/** Uniform failure: same message and similar timing whether the code exists or not. */
async function claimFailure(req: Request, res: Response, status: 404 | 409, message: string): Promise<void> {
  claimLimits.recordFailure(req.conferenceId, clientIp(req));
  await sleep(FAILURE_DELAY_MS);
  res.status(status).json({ error: message, code: status === 409 ? "already_claimed" : "not_found" });
}

/** Parses { code } (scanned payload or typed code) for this conference, or null. */
function codeFromBody(req: Request): string | null {
  const parsed = parseBadgeInput(req.body?.code);
  if (!parsed) return null;
  if (parsed.conferenceId !== null && parsed.conferenceId !== req.conferenceId) return null;
  return parsed.code;
}

function blocked(req: Request, res: Response): boolean {
  if (!claimLimits.isBlocked(req.conferenceId, clientIp(req))) return false;
  res.setHeader("Retry-After", "600");
  res.status(429).json({ error: BLOCKED, code: "too_many_failures" });
  return true;
}

// POST /api/badges/lookup { code } -> "Hi, <name>. Is this you?" (writes nothing)
router.post("/badges/lookup", async (req: Request, res: Response) => {
  if (blocked(req, res)) return;
  const code = codeFromBody(req);
  try {
    await ensureRegistrantTables();
    if (!code) return claimFailure(req, res, 404, NOT_FOUND);
    const { rows } = await pool.query(
      `SELECT first_name, last_name, claimed_at FROM conference_registrants
       WHERE conference_id = $1 AND badge_code = $2 AND voided_at IS NULL`,
      [req.conferenceId, code],
    );
    if (!rows[0]) return claimFailure(req, res, 404, NOT_FOUND);
    if (rows[0].claimed_at) return claimFailure(req, res, 409, ALREADY_CLAIMED);
    res.json({ firstName: rows[0].first_name, lastName: rows[0].last_name });
  } catch (err) {
    req.log.error({ err }, "badge lookup error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/badges/claim { code } -> claims it for this phone; returns the attendee session token.
// One UPDATE with "claimed_at IS NULL" in the WHERE: if two phones claim at the
// same instant, Postgres lets exactly one of them change the row.
router.post("/badges/claim", async (req: Request, res: Response) => {
  if (blocked(req, res)) return;
  const code = codeFromBody(req);
  try {
    await ensureRegistrantTables();
    if (!code) return claimFailure(req, res, 404, NOT_FOUND);
    const { token, sessionId } = await issueAttendeeSession(req.conferenceId);
    const { rows } = await pool.query(
      `UPDATE conference_registrants
       SET claimed_at = NOW(), claim_session_id = $3, updated_at = NOW()
       WHERE conference_id = $1 AND badge_code = $2 AND voided_at IS NULL AND claimed_at IS NULL
       RETURNING *`,
      [req.conferenceId, code, sessionId],
    );
    if (!rows[0]) {
      const { rows: exists } = await pool.query(
        `SELECT 1 FROM conference_registrants WHERE conference_id = $1 AND badge_code = $2 AND voided_at IS NULL`,
        [req.conferenceId, code],
      );
      return claimFailure(req, res, exists[0] ? 409 : 404, exists[0] ? ALREADY_CLAIMED : NOT_FOUND);
    }
    await logRegistrantEvent(pool, req.conferenceId, rows[0].id, "claimed", "attendee");
    res.json({ attendeeToken: token, me: meView(rows[0]) });
  } catch (err) {
    req.log.error({ err }, "badge claim error");
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/attendee/me
router.get("/attendee/me", async (req: Request, res: Response) => {
  try {
    const me = await requireAttendee(req, res);
    if (!me) return;
    res.json(meView(me));
  } catch (err) {
    req.log.error({ err }, "attendee me error");
    res.status(500).json({ error: "Server error" });
  }
});

// PUT /api/attendee/privacy { level: hidden|name|full } (also records that the consent screen was seen)
router.put("/attendee/privacy", async (req: Request, res: Response) => {
  const level = req.body?.level;
  if (!isPrivacyLevel(level)) {
    res.status(400).json({ error: "level must be hidden, name or full" });
    return;
  }
  try {
    const me = await requireAttendee(req, res);
    if (!me) return;
    const { rows } = await pool.query(
      `UPDATE conference_registrants
       SET privacy_level = $2, privacy_confirmed_at = COALESCE(privacy_confirmed_at, NOW()), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [me.id, level],
    );
    if (me.privacy_level !== level) await logRegistrantEvent(pool, req.conferenceId, me.id, "privacy_changed", "attendee");
    res.json(meView(rows[0]));
  } catch (err) {
    req.log.error({ err }, "attendee privacy error");
    res.status(500).json({ error: "Server error" });
  }
});

// PATCH /api/attendee/profile { practice?, city?, phone?, email? } (name is set by registration)
const PROFILE_FIELDS: Record<string, string> = { practice: "practice", city: "city", phone: "phone", email: "email" };
router.patch("/attendee/profile", async (req: Request, res: Response) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const keys = Object.keys(body).filter((k) => k in PROFILE_FIELDS);
  if (!keys.length) {
    res.status(400).json({ error: "Nothing to update (practice, city, phone or email)" });
    return;
  }
  try {
    const me = await requireAttendee(req, res);
    if (!me) return;
    const check = normalizeRegistrantRow({ firstName: me.first_name || "x", lastName: me.last_name, ...Object.fromEntries(keys.map((k) => [k, body[k]])) });
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    const values = keys.map((k) => (check.row as unknown as Record<string, unknown>)[k] ?? null);
    const sets = keys.map((k, i) => `${PROFILE_FIELDS[k]} = $${i + 2}`);
    const { rows } = await pool.query(
      `UPDATE conference_registrants SET ${sets.join(", ")}, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [me.id, ...values],
    );
    await logRegistrantEvent(pool, req.conferenceId, me.id, "profile_edited", "attendee");
    res.json(meView(rows[0]));
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      res.status(409).json({ error: "That email is already used by another attendee. Ask the registration desk." });
      return;
    }
    req.log.error({ err }, "attendee profile error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/attendee/delete-details -> Hidden + clear email, phone, practice, city (name stays).
router.post("/attendee/delete-details", async (req: Request, res: Response) => {
  try {
    const me = await requireAttendee(req, res);
    if (!me) return;
    const { rows } = await pool.query(
      `UPDATE conference_registrants
       SET email = NULL, phone = NULL, practice = NULL, city = NULL, privacy_level = 'hidden',
           privacy_confirmed_at = COALESCE(privacy_confirmed_at, NOW()),
           details_deleted_at = NOW(), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [me.id],
    );
    await logRegistrantEvent(pool, req.conferenceId, me.id, "details_deleted", "attendee");
    res.json(meView(rows[0]));
  } catch (err) {
    req.log.error({ err }, "attendee delete-details error");
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/attendee/directory?q=&page=  -> claimed people at Name only or Full who have seen the consent screen.
router.get("/attendee/directory", async (req: Request, res: Response) => {
  try {
    const me = await requireAttendee(req, res);
    if (!me) return;
    if (!directoryLimiter.tryHit(sessionKey(req.conferenceId, "dir", me.id))) {
      res.status(429).json({ error: "Please slow down and try again in a few minutes." });
      return;
    }
    const q = typeof req.query["q"] === "string" ? req.query["q"].trim().slice(0, 100) : "";
    const page = Math.max(1, Math.min(1000, Number.parseInt(String(req.query["page"] ?? "1"), 10) || 1));
    const params: unknown[] = [req.conferenceId];
    let search = "";
    if (q) {
      params.push(`%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      search = `AND (lower(first_name || ' ' || last_name) LIKE $2 OR lower(coalesce(practice, '')) LIKE $2
                     OR lower(coalesce(city, '')) LIKE $2)`;
    }
    const { rows } = await pool.query(
      `SELECT id, first_name, last_name, credentials, practice, city, email, phone, privacy_level
       FROM conference_registrants
       WHERE conference_id = $1 AND voided_at IS NULL AND claimed_at IS NOT NULL AND claim_session_id IS NOT NULL
         AND privacy_confirmed_at IS NOT NULL AND privacy_level IN ('name', 'full') ${search}
       ORDER BY lower(last_name), lower(first_name), id
       LIMIT ${DIRECTORY_PAGE + 1} OFFSET ${(page - 1) * DIRECTORY_PAGE}`,
      params,
    );
    res.json({
      people: rows.slice(0, DIRECTORY_PAGE).map((r) => ({ id: r.id, ...sharedCard(r) })),
      page,
      hasMore: rows.length > DIRECTORY_PAGE,
    });
  } catch (err) {
    req.log.error({ err }, "attendee directory error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/attendee/scan { code } -> the scanned person's card, by their level.
router.post("/attendee/scan", async (req: Request, res: Response) => {
  try {
    const me = await requireAttendee(req, res);
    if (!me) return;
    if (!scanLimiter.tryHit(sessionKey(req.conferenceId, "scan", me.id))) {
      res.status(429).json({ error: "Please slow down and try again in a few minutes." });
      return;
    }
    const code = codeFromBody(req);
    if (!code) {
      res.status(404).json({ error: "That isn't a UOA Congress badge code.", code: "not_found" });
      return;
    }
    const { rows } = await pool.query(
      `SELECT id, first_name, last_name, credentials, practice, city, email, phone, privacy_level
       FROM conference_registrants WHERE conference_id = $1 AND badge_code = $2 AND voided_at IS NULL`,
      [req.conferenceId, code],
    );
    const target = rows[0];
    if (!target) {
      res.status(404).json({ error: "We couldn't find that badge.", code: "not_found" });
      return;
    }
    const card = sharedCard(target);
    // Hidden people are never recorded; scanning yourself is not recorded either.
    if (card.sharing && target.id !== me.id) {
      await pool.query(
        `INSERT INTO conference_badge_scans (conference_id, scanned_registrant_id, scanner_key, scanner_registrant_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (conference_id, scanned_registrant_id, scanner_key) DO UPDATE SET last_scanned_at = NOW()`,
        [req.conferenceId, target.id, `a:${me.id}`, me.id],
      );
    }
    res.json(card);
  } catch (err) {
    req.log.error({ err }, "attendee scan error");
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/attendee/scanned-me -> who scanned my badge: exhibitors by company name,
// attendees by name unless they are Hidden ("An attendee").
router.get("/attendee/scanned-me", async (req: Request, res: Response) => {
  try {
    const me = await requireAttendee(req, res);
    if (!me) return;
    await ensureExhibitorTables();
    const { rows } = await pool.query(
      `SELECT s.scanner_key, s.last_scanned_at, r.first_name, r.last_name, r.privacy_level, r.voided_at,
              e.company_name
       FROM conference_badge_scans s
       LEFT JOIN conference_registrants r ON r.id = s.scanner_registrant_id
       LEFT JOIN conference_exhibitors e ON e.id = s.exhibitor_id
       WHERE s.conference_id = $1 AND s.scanned_registrant_id = $2
       ORDER BY s.last_scanned_at DESC LIMIT 500`,
      [req.conferenceId, me.id],
    );
    res.json({
      scans: rows.map((r) => {
        if (String(r.scanner_key).startsWith("e:")) {
          return { kind: "exhibitor", name: r.company_name ?? "An exhibitor", scannedAt: r.last_scanned_at };
        }
        return {
          kind: "attendee",
          name: r.first_name !== null && !r.voided_at && r.privacy_level !== "hidden"
            ? `${r.first_name} ${r.last_name}`.trim()
            : "An attendee",
          scannedAt: r.last_scanned_at,
        };
      }),
    });
  } catch (err) {
    req.log.error({ err }, "attendee scanned-me error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
