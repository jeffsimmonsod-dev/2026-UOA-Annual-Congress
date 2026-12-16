import { Router, type Request, type Response } from "express";
import { pool } from "../lib/db";
import { clientIp, requireAdmin } from "../lib/adminAuth";
import { SlidingWindowLimiter, envInt } from "../lib/rateLimit";
import { EXHIBITOR_CODE_LENGTH, formatCode, generateCode, normalizeCode, parseBadgeInput } from "../lib/badgeCode";
import { ClaimFailureLimits, sessionKey } from "../lib/badgeClaimLimits";
import { toCsv } from "../lib/csv";
import { sharedCard } from "../lib/registrants";
import { logRegistrantEvent } from "../lib/registrantTables";
import { ensureExhibitorTables, hashAccessCode, issueExhibitorSession, requireExhibitor, type ExhibitorSession } from "../lib/exhibitorAuth";
import { LEAD_AGREEMENT_VERSION, leadAgreement } from "../lib/leadAgreement";
import { exhibitorExportOpen, exhibitorScanningOpen, exportDeadlineLabel } from "../lib/retentionSchedule";

/*
 * Exhibitor lead scanning (Release 2 spec section 6).
 * Admin (PIN): create / edit / regenerate code / disable / enable accounts,
 * lead counts, any exhibitor's lead CSV, sponsor-report totals (counts only).
 * Exhibitor (X-Exhibitor-Token): sign in with the company access code, accept
 * the lead-use agreement, scan a badge (saves a snapshot of what the attendee
 * shares at that moment), list, note + rating, CSV export.
 */
const router = Router();

// Generous on purpose (Gerald's review, Dec 16, 2026): a booth hall on one
// Wi-Fi must not lock itself out. Only wrong codes count.
const loginFailures = new ClaimFailureLimits(envInt("EXHIBITOR_LOGIN_FAILURES_PER_IP_PER_10_MIN", 60));
const scanLimiter = new SlidingWindowLimiter(envInt("EXHIBITOR_SCANS_PER_SESSION_PER_HOUR", 300), 60 * 60 * 1000);
setInterval(() => {
  loginFailures.prune();
  scanLimiter.prune();
}, 5 * 60 * 1000).unref();

const NOTE_MAX = 300;
const RATINGS = new Set(["hot", "warm", "cold"]);
const LEAD_COLUMNS = `id, first_name, last_name, credentials, practice, city, email, phone, privacy_level_at_scan,
                      note, rating, scanned_at, updated_at`;

function positiveId(v: unknown): number | null {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function cleanText(v: unknown, max: number): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") return undefined;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
  return s || null;
}

function leadView(r: Record<string, unknown>) {
  return {
    id: r["id"],
    firstName: r["first_name"],
    lastName: r["last_name"],
    credentials: r["credentials"],
    practice: r["practice"],
    city: r["city"],
    email: r["email"],
    phone: r["phone"],
    privacyLevelAtScan: r["privacy_level_at_scan"],
    note: r["note"],
    rating: r["rating"],
    scannedAt: r["scanned_at"],
    updatedAt: r["updated_at"],
  };
}

function exhibitorAdminView(r: Record<string, unknown>) {
  return {
    id: r["id"],
    companyName: r["company_name"],
    boothId: r["booth_id"],
    contactEmail: r["contact_email"],
    codeHint: r["code_hint"],
    disabledAt: r["disabled_at"],
    agreementVersion: r["agreement_version"],
    agreementAcceptedAt: r["agreement_accepted_at"],
    leadCount: Number(r["lead_count"] ?? 0),
    createdAt: r["created_at"],
  };
}

function leadsCsv(rows: Record<string, unknown>[]): string {
  const header = ["scanned_at", "first_name", "last_name", "practice", "city", "email", "phone", "rating", "note", "privacy_level_at_scan"];
  return toCsv([header, ...rows.map((r) => [r["scanned_at"], r["first_name"], r["last_name"], r["practice"], r["city"],
    r["email"], r["phone"], r["rating"], r["note"], r["privacy_level_at_scan"] === "full" ? "Full profile" : "Name only"])]);
}

/** A fresh code, stored only as its HMAC; retries on the (very unlikely) collision. */
async function newCode(conferenceId: number): Promise<{ code: string; hash: string }> {
  for (let i = 0; i < 8; i++) {
    const code = generateCode(EXHIBITOR_CODE_LENGTH);
    const hash = await hashAccessCode(conferenceId, code);
    const { rows } = await pool.query(`SELECT 1 FROM conference_exhibitors WHERE code_hash = $1`, [hash]);
    if (!rows[0]) return { code, hash };
  }
  throw new Error("Could not generate a unique access code");
}

function agreementOk(ex: ExhibitorSession, res: Response): boolean {
  if (ex.agreementVersion === LEAD_AGREEMENT_VERSION && ex.agreementAcceptedAt) return true;
  res.status(403).json({ error: "Please read and accept the Exhibitor Lead-Use Agreement first.", code: "agreement_required" });
  return false;
}

// ---------- Admin ----------

router.get("/exhibitors", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  try {
    await ensureExhibitorTables();
    const { rows } = await pool.query(
      `SELECT e.*, (SELECT COUNT(*) FROM conference_exhibitor_leads l WHERE l.exhibitor_id = e.id)::int AS lead_count
       FROM conference_exhibitors e WHERE e.conference_id = $1 ORDER BY lower(e.company_name), e.id`,
      [req.conferenceId],
    );
    res.json({ exhibitors: rows.map(exhibitorAdminView) });
  } catch (err) {
    req.log.error({ err }, "exhibitor list error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/exhibitors -> the access code is returned ONCE here (show it, print it, then it is gone).
router.post("/exhibitors", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const companyName = cleanText(req.body?.companyName, 120);
  if (!companyName) {
    res.status(400).json({ error: "Company name is required" });
    return;
  }
  const boothId = req.body?.boothId == null ? null : positiveId(req.body.boothId);
  if (req.body?.boothId != null && !boothId) {
    res.status(400).json({ error: "boothId must be a booth number id" });
    return;
  }
  try {
    await ensureExhibitorTables();
    const { code, hash } = await newCode(req.conferenceId);
    const { rows } = await pool.query(
      `INSERT INTO conference_exhibitors (conference_id, company_name, booth_id, contact_email, code_hash, code_hint)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [req.conferenceId, companyName, boothId, cleanText(req.body?.contactEmail, 254) ?? null, hash, code.slice(-3)],
    );
    res.status(201).json({ exhibitor: exhibitorAdminView(rows[0]), accessCode: formatCode(code) });
  } catch (err) {
    req.log.error({ err }, "exhibitor create error");
    res.status(500).json({ error: "Server error" });
  }
});

router.patch("/exhibitors/:id", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const id = positiveId(req.params["id"]);
  const companyName = cleanText(req.body?.companyName, 120);
  const contactEmail = cleanText(req.body?.contactEmail, 254);
  const boothId = req.body?.boothId === undefined ? undefined : req.body.boothId === null ? null : positiveId(req.body.boothId);
  if (!id || companyName === null || boothId === null && req.body?.boothId !== null) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }
  try {
    await ensureExhibitorTables();
    const { rows } = await pool.query(
      `UPDATE conference_exhibitors
       SET company_name = COALESCE($3, company_name),
           contact_email = CASE WHEN $4::boolean THEN $5 ELSE contact_email END,
           booth_id = CASE WHEN $6::boolean THEN $7::int ELSE booth_id END,
           updated_at = NOW()
       WHERE conference_id = $1 AND id = $2 RETURNING *`,
      [req.conferenceId, id, companyName ?? null, contactEmail !== undefined, contactEmail ?? null, boothId !== undefined, boothId ?? null],
    );
    if (!rows[0]) {
      res.status(404).json({ error: "Exhibitor not found" });
      return;
    }
    res.json({ exhibitor: exhibitorAdminView(rows[0]) });
  } catch (err) {
    req.log.error({ err }, "exhibitor edit error");
    res.status(500).json({ error: "Server error" });
  }
});

// Regenerate: old code and every signed-in phone stop working; new code returned once.
router.post("/exhibitors/:id/regenerate", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const id = positiveId(req.params["id"]);
  if (!id) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    await ensureExhibitorTables();
    const { code, hash } = await newCode(req.conferenceId);
    const { rows } = await pool.query(
      `UPDATE conference_exhibitors SET code_hash = $3, code_hint = $4, code_generation = code_generation + 1, updated_at = NOW()
       WHERE conference_id = $1 AND id = $2 RETURNING *`,
      [req.conferenceId, id, hash, code.slice(-3)],
    );
    if (!rows[0]) {
      res.status(404).json({ error: "Exhibitor not found" });
      return;
    }
    await pool.query(`UPDATE conference_exhibitor_sessions SET revoked_at = NOW() WHERE exhibitor_id = $1 AND revoked_at IS NULL`, [id]);
    res.json({ exhibitor: exhibitorAdminView(rows[0]), accessCode: formatCode(code) });
  } catch (err) {
    req.log.error({ err }, "exhibitor regenerate error");
    res.status(500).json({ error: "Server error" });
  }
});

for (const [path, sql] of [
  ["/exhibitors/:id/disable", "disabled_at = COALESCE(disabled_at, NOW())"],
  ["/exhibitors/:id/enable", "disabled_at = NULL"],
] as const) {
  router.post(path, async (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const id = positiveId(req.params["id"]);
    if (!id) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const client = await pool.connect();
    try {
      await ensureExhibitorTables();
      await client.query("BEGIN");
      const { rows } = await client.query(
        `UPDATE conference_exhibitors SET ${sql}, updated_at = NOW() WHERE conference_id = $1 AND id = $2 RETURNING *`,
        [req.conferenceId, id],
      );
      if (!rows[0]) {
        await client.query("ROLLBACK");
        res.status(404).json({ error: "Exhibitor not found" });
        return;
      }
      if (path.endsWith("/disable")) {
        // Disabling also signs out every phone of that company for good:
        // turning the company back on later does not bring old sessions back.
        await client.query(
          `UPDATE conference_exhibitor_sessions SET revoked_at = NOW() WHERE exhibitor_id = $1 AND revoked_at IS NULL`,
          [id],
        );
      }
      await client.query("COMMIT");
      res.json({ exhibitor: exhibitorAdminView(rows[0]) });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      req.log.error({ err }, "exhibitor enable/disable error");
      res.status(500).json({ error: "Server error" });
    } finally {
      client.release();
    }
  });
}

router.get("/exhibitors/:id/leads/export", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const id = positiveId(req.params["id"]);
  if (!id) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    await ensureExhibitorTables();
    const { rows } = await pool.query(
      `SELECT ${LEAD_COLUMNS} FROM conference_exhibitor_leads WHERE conference_id = $1 AND exhibitor_id = $2 ORDER BY scanned_at`,
      [req.conferenceId, id],
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="leads-exhibitor-${id}.csv"`);
    res.send(leadsCsv(rows));
  } catch (err) {
    req.log.error({ err }, "admin lead export error");
    res.status(500).json({ error: "Server error" });
  }
});

// Sponsor reporting: counts only (no names).
router.get("/exhibitors/scan-totals", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  try {
    await ensureExhibitorTables();
    const { rows: perExhibitor } = await pool.query(
      `SELECT e.id, e.company_name AS "companyName", COUNT(l.id)::int AS leads,
              COUNT(l.id) FILTER (WHERE l.privacy_level_at_scan = 'full')::int AS "fullProfileLeads"
       FROM conference_exhibitors e LEFT JOIN conference_exhibitor_leads l ON l.exhibitor_id = e.id
       WHERE e.conference_id = $1 GROUP BY e.id ORDER BY leads DESC, lower(e.company_name)`,
      [req.conferenceId],
    );
    const { rows: totals } = await pool.query(
      `SELECT COUNT(*)::int AS "totalLeads", COUNT(DISTINCT registrant_id)::int AS "attendeesScannedByExhibitors"
       FROM conference_exhibitor_leads WHERE conference_id = $1`,
      [req.conferenceId],
    );
    res.json({ ...totals[0], perExhibitor });
  } catch (err) {
    req.log.error({ err }, "scan totals error");
    res.status(500).json({ error: "Server error" });
  }
});

// ---------- Exhibitor (phone) ----------

router.get("/exhibitor/agreement", (_req: Request, res: Response) => {
  res.json(leadAgreement());
});

// POST /api/exhibitor/login { code } -> signed session (4 days). Failed codes limited per IP; successes never.
router.post("/exhibitor/login", async (req: Request, res: Response) => {
  const ip = clientIp(req);
  if (loginFailures.isBlocked(req.conferenceId, ip)) {
    res.status(429).json({ error: "Too many wrong codes from this network. Please wait a few minutes and try again." });
    return;
  }
  const code = normalizeCode(req.body?.code, EXHIBITOR_CODE_LENGTH);
  const fail = () => {
    loginFailures.recordFailure(req.conferenceId, ip);
    res.status(401).json({ error: "That access code didn't work. Check it, or ask UOA staff for a new one." });
  };
  try {
    await ensureExhibitorTables();
    if (!code) return fail();
    if (!exhibitorExportOpen(req.conferenceId)) {
      res.status(403).json({ error: "Exhibitor access for this event has ended.", code: "exhibitor_access_closed" });
      return;
    }
    const { rows } = await pool.query(
      `SELECT * FROM conference_exhibitors WHERE conference_id = $1 AND code_hash = $2 AND disabled_at IS NULL`,
      [req.conferenceId, await hashAccessCode(req.conferenceId, code)],
    );
    if (!rows[0]) return fail();
    const token = await issueExhibitorSession(req.conferenceId, rows[0].id, rows[0].code_generation);
    res.json({
      exhibitorToken: token,
      companyName: rows[0].company_name,
      agreementAccepted: rows[0].agreement_version === LEAD_AGREEMENT_VERSION,
      agreementVersion: LEAD_AGREEMENT_VERSION,
      exportDeadline: exportDeadlineLabel(req.conferenceId),
    });
  } catch (err) {
    req.log.error({ err }, "exhibitor login error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/exhibitor/logout", async (req: Request, res: Response) => {
  try {
    const ex = await requireExhibitor(req, res);
    if (!ex) return;
    await pool.query(`UPDATE conference_exhibitor_sessions SET revoked_at = NOW() WHERE id = $1`, [ex.sessionId]);
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "exhibitor logout error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/exhibitor/me", async (req: Request, res: Response) => {
  try {
    const ex = await requireExhibitor(req, res);
    if (!ex) return;
    res.json({
      companyName: ex.companyName,
      agreementAccepted: ex.agreementVersion === LEAD_AGREEMENT_VERSION,
      agreementAcceptedAt: ex.agreementVersion === LEAD_AGREEMENT_VERSION ? ex.agreementAcceptedAt : null,
      agreementVersion: LEAD_AGREEMENT_VERSION,
      scanningOpen: exhibitorScanningOpen(req.conferenceId),
      exportDeadline: exportDeadlineLabel(req.conferenceId),
    });
  } catch (err) {
    req.log.error({ err }, "exhibitor me error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/exhibitor/agreement/accept { version } -> stores time + version for the whole company account.
router.post("/exhibitor/agreement/accept", async (req: Request, res: Response) => {
  try {
    const ex = await requireExhibitor(req, res);
    if (!ex) return;
    if (req.body?.version !== LEAD_AGREEMENT_VERSION || req.body?.agreed !== true) {
      res.status(400).json({ error: "Please tick the box to accept the current agreement.", agreementVersion: LEAD_AGREEMENT_VERSION });
      return;
    }
    const { rows } = await pool.query(
      `UPDATE conference_exhibitors SET agreement_version = $2, agreement_accepted_at = NOW(), updated_at = NOW()
       WHERE id = $1 RETURNING agreement_accepted_at`,
      [ex.exhibitorId, LEAD_AGREEMENT_VERSION],
    );
    res.json({ agreementAccepted: true, agreementVersion: LEAD_AGREEMENT_VERSION, agreementAcceptedAt: rows[0].agreement_accepted_at });
  } catch (err) {
    req.log.error({ err }, "exhibitor agreement error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/exhibitor/leads { code, note?, rating? } -> scan + save. The attendee's level is
// applied now (also for scans queued offline). Hidden: nothing is stored.
router.post("/exhibitor/leads", async (req: Request, res: Response) => {
  try {
    const ex = await requireExhibitor(req, res);
    if (!ex || !agreementOk(ex, res)) return;
    if (!exhibitorScanningOpen(req.conferenceId)) {
      res.status(403).json({ error: "Lead scanning for this event has ended. You can still export your leads.", code: "scanning_closed" });
      return;
    }
    if (!scanLimiter.tryHit(sessionKey(req.conferenceId, "lead", ex.sessionId))) {
      res.status(429).json({ error: "Please slow down and try again in a few minutes." });
      return;
    }
    const parsed = parseBadgeInput(req.body?.code);
    if (!parsed || (parsed.conferenceId !== null && parsed.conferenceId !== req.conferenceId)) {
      res.status(404).json({ error: "That isn't a UOA Congress badge.", code: "not_found" });
      return;
    }
    const note = cleanText(req.body?.note, NOTE_MAX);
    const rating = req.body?.rating == null ? null : String(req.body.rating).toLowerCase();
    if (rating !== null && !RATINGS.has(rating)) {
      res.status(400).json({ error: "rating must be hot, warm or cold" });
      return;
    }
    const { rows } = await pool.query(
      `SELECT id, first_name, last_name, credentials, practice, city, email, phone, privacy_level
       FROM conference_registrants WHERE conference_id = $1 AND badge_code = $2 AND voided_at IS NULL`,
      [req.conferenceId, parsed.code],
    );
    if (!rows[0]) {
      res.status(404).json({ error: "We couldn't find that badge.", code: "not_found" });
      return;
    }
    const card = sharedCard(rows[0]);
    if (!card.sharing) {
      res.json({ saved: false, card });
      return;
    }
    // Snapshot of exactly what is shared right now; a rescan refreshes it and keeps the note
    // unless a new one is sent. The email/phone columns stay empty for Name only.
    const { rows: lead } = await pool.query(
      `INSERT INTO conference_exhibitor_leads
         (conference_id, exhibitor_id, registrant_id, first_name, last_name, credentials, practice, city,
          email, phone, privacy_level_at_scan, note, rating)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (exhibitor_id, registrant_id) DO UPDATE SET
         first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, credentials = EXCLUDED.credentials,
         practice = EXCLUDED.practice, city = EXCLUDED.city, email = EXCLUDED.email, phone = EXCLUDED.phone,
         privacy_level_at_scan = EXCLUDED.privacy_level_at_scan,
         note = COALESCE(EXCLUDED.note, conference_exhibitor_leads.note),
         rating = COALESCE(EXCLUDED.rating, conference_exhibitor_leads.rating),
         updated_at = NOW()
       RETURNING ${LEAD_COLUMNS}`,
      [req.conferenceId, ex.exhibitorId, rows[0].id, card.firstName, card.lastName, card.credentials, card.practice,
       card.city, card.level === "full" ? card.email ?? null : null, card.level === "full" ? card.phone ?? null : null,
       card.level, note ?? null, rating],
    );
    await pool.query(
      `INSERT INTO conference_badge_scans (conference_id, scanned_registrant_id, scanner_key, exhibitor_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (conference_id, scanned_registrant_id, scanner_key) DO UPDATE SET last_scanned_at = NOW()`,
      [req.conferenceId, rows[0].id, `e:${ex.exhibitorId}`, ex.exhibitorId],
    );
    await logRegistrantEvent(pool, req.conferenceId, rows[0].id, "scanned_by_exhibitor", "exhibitor");
    res.json({ saved: true, card, lead: leadView(lead[0]) });
  } catch (err) {
    req.log.error({ err }, "exhibitor lead scan error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/exhibitor/leads", async (req: Request, res: Response) => {
  try {
    const ex = await requireExhibitor(req, res);
    if (!ex) return;
    const { rows } = await pool.query(
      `SELECT ${LEAD_COLUMNS} FROM conference_exhibitor_leads
       WHERE conference_id = $1 AND exhibitor_id = $2 ORDER BY scanned_at DESC LIMIT 5000`,
      [req.conferenceId, ex.exhibitorId],
    );
    res.json({ leads: rows.map(leadView), agreement: leadAgreement() });
  } catch (err) {
    req.log.error({ err }, "exhibitor lead list error");
    res.status(500).json({ error: "Server error" });
  }
});

// PATCH /api/exhibitor/leads/:id { note?, rating? } -> only this exhibitor's own leads.
router.patch("/exhibitor/leads/:id", async (req: Request, res: Response) => {
  try {
    const ex = await requireExhibitor(req, res);
    if (!ex) return;
    const id = positiveId(req.params["id"]);
    const note = cleanText(req.body?.note, NOTE_MAX);
    const ratingRaw = req.body?.rating;
    const rating = ratingRaw === undefined ? undefined : ratingRaw === null ? null : String(ratingRaw).toLowerCase();
    if (!id || (rating !== undefined && rating !== null && !RATINGS.has(rating))) {
      res.status(400).json({ error: "Invalid request" });
      return;
    }
    const { rows } = await pool.query(
      `UPDATE conference_exhibitor_leads
       SET note = CASE WHEN $4::boolean THEN $5 ELSE note END,
           rating = CASE WHEN $6::boolean THEN $7 ELSE rating END,
           updated_at = NOW()
       WHERE id = $1 AND exhibitor_id = $2 AND conference_id = $3
       RETURNING ${LEAD_COLUMNS}`,
      [id, ex.exhibitorId, req.conferenceId, note !== undefined, note ?? null, rating !== undefined, rating ?? null],
    );
    if (!rows[0]) {
      res.status(404).json({ error: "Lead not found" });
      return;
    }
    res.json(leadView(rows[0]));
  } catch (err) {
    req.log.error({ err }, "exhibitor lead edit error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/exhibitor/leads/export", async (req: Request, res: Response) => {
  try {
    const ex = await requireExhibitor(req, res);
    if (!ex || !agreementOk(ex, res)) return;
    const { rows } = await pool.query(
      `SELECT ${LEAD_COLUMNS} FROM conference_exhibitor_leads
       WHERE conference_id = $1 AND exhibitor_id = $2 ORDER BY scanned_at`,
      [req.conferenceId, ex.exhibitorId],
    );
    const safeName = ex.companyName.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-") || "leads";
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}-leads.csv"`);
    res.send(leadsCsv(rows));
  } catch (err) {
    req.log.error({ err }, "exhibitor lead export error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
