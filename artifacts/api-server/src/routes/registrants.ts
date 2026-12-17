import { Router, type Request, type Response } from "express";
import QRCode from "qrcode";
import type { PoolClient } from "pg";
import { pool } from "../lib/db";
import { requireAdmin } from "../lib/adminAuth";
import { badgePayload, formatCode, generateCode, normalizeCode } from "../lib/badgeCode";
import { toCsv } from "../lib/csv";
import { ensureRegistrantTables, logRegistrantEvent } from "../lib/registrantTables";
import { DEFAULT_ATTENDEE_TYPE, nameKey, normalizeRegistrantRow, type RegistrantInput } from "../lib/registrants";
import { IMPORT_MAX_ROWS, loadExisting, planImport, publicPlan, type RowPlan } from "../lib/registrantImport";

/*
 * Admin (shared PIN) routes for Release 2 badge identity: registration-list
 * import (preview, then commit), people list, add person at the desk, edit,
 * void/restore, release claim, issue new code, CSV export and badge print data.
 * All for the conference in X-Conference-Id. Nothing here hard-deletes a row.
 */
const router = Router();

const PAGE_SIZE_MAX = 200;
const PRINT_MAX = 600;

type Db = Pick<PoolClient, "query">;

function adminRow(r: Record<string, unknown>) {
  return {
    id: r["id"],
    firstName: r["first_name"],
    lastName: r["last_name"],
    credentials: r["credentials"],
    practice: r["practice"],
    city: r["city"],
    state: r["state"],
    email: r["email"],
    phone: r["phone"],
    attendeeType: r["attendee_type"],
    source: r["source"],
    privacyLevel: r["privacy_level"],
    badgeCode: formatCode(String(r["badge_code"])),
    claimedAt: r["claimed_at"],
    printedAt: r["printed_at"],
    voidedAt: r["voided_at"],
    detailsDeletedAt: r["details_deleted_at"],
    createdAt: r["created_at"],
    updatedAt: r["updated_at"],
  };
}

function positiveId(v: unknown): number | null {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Inserts a registrant with a fresh random code, retrying on the (very unlikely) code collision. */
async function insertRegistrant(db: Db, conferenceId: number, row: RegistrantInput, source: "import" | "late_add") {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { rows } = await db.query(
      `INSERT INTO conference_registrants
         (conference_id, badge_code, first_name, last_name, credentials, practice, city, state,
          email, phone, attendee_type, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (conference_id, badge_code) DO NOTHING
       RETURNING *`,
      [conferenceId, generateCode(), row.firstName, row.lastName, row.credentials, row.practice, row.city,
       row.state, row.email, row.phone, row.attendeeType ?? DEFAULT_ATTENDEE_TYPE, source],
    );
    if (rows[0]) return rows[0] as Record<string, unknown>;
  }
  throw new Error("Could not generate a unique badge code");
}

/**
 * Inserts many new people with fresh random codes using a few multi-row
 * statements (a 5,000-row file would otherwise be 10,000 round trips to the
 * database). Rows whose random code happened to collide are retried one by
 * one. Returns plan index -> new registrant id.
 */
async function bulkInsertRegistrants(db: Db, conferenceId: number, plans: RowPlan[]): Promise<Map<number, number>> {
  const ids = new Map<number, number>();
  const CHUNK = 1000;
  for (let start = 0; start < plans.length; start += CHUNK) {
    const chunk = plans.slice(start, start + CHUNK);
    const codes = new Set<string>();
    while (codes.size < chunk.length) codes.add(generateCode());
    const codeList = [...codes];
    const byCode = new Map(chunk.map((p, i) => [codeList[i], p]));
    const col = (f: (p: RowPlan) => unknown) => chunk.map(f);
    const { rows } = await db.query(
      `INSERT INTO conference_registrants
         (conference_id, badge_code, first_name, last_name, credentials, practice, city, state,
          email, phone, attendee_type, source)
       SELECT $1::int, *, 'import' FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                                     $7::text[], $8::text[], $9::text[], $10::text[], $11::text[])
       ON CONFLICT (conference_id, badge_code) DO NOTHING
       RETURNING id, badge_code`,
      [
        conferenceId, codeList,
        col((p) => p.row!.firstName), col((p) => p.row!.lastName), col((p) => p.row!.credentials),
        col((p) => p.row!.practice), col((p) => p.row!.city), col((p) => p.row!.state),
        col((p) => p.row!.email), col((p) => p.row!.phone),
        col((p) => p.row!.attendeeType ?? DEFAULT_ATTENDEE_TYPE),
      ],
    );
    for (const r of rows) ids.set(byCode.get(r.badge_code)!.index, Number(r.id));
    for (const p of chunk) {
      if (ids.has(p.index)) continue;
      const created = await insertRegistrant(db, conferenceId, p.row!, "import");
      ids.set(p.index, Number(created["id"]));
    }
  }
  return ids;
}

async function bulkLogEvents(db: Db, conferenceId: number, registrantIds: number[], event: string): Promise<void> {
  if (!registrantIds.length) return;
  await db.query(
    `INSERT INTO conference_registrant_events (conference_id, registrant_id, event, actor)
     SELECT $1, unnest($2::int[]), $3, 'admin'`,
    [conferenceId, registrantIds, event],
  );
}

const UPDATE_COLUMN: Record<string, string> = {
  firstName: "first_name", lastName: "last_name", credentials: "credentials", practice: "practice",
  city: "city", state: "state", email: "email", phone: "phone", attendeeType: "attendee_type",
};

async function updateFields(db: Db, conferenceId: number, id: number, row: RegistrantInput, fields: string[]) {
  if (!fields.length) return;
  const sets = fields.map((f, i) => `${UPDATE_COLUMN[f]} = $${i + 3}`);
  await db.query(
    `UPDATE conference_registrants SET ${sets.join(", ")}, updated_at = NOW() WHERE conference_id = $1 AND id = $2`,
    [conferenceId, id, ...fields.map((f) => (row as unknown as Record<string, unknown>)[f])],
  );
}

function rowsFromBody(req: Request, res: Response): unknown[] | null {
  const rows = req.body?.rows;
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: "rows must be a non-empty list" });
    return null;
  }
  if (rows.length > IMPORT_MAX_ROWS) {
    res.status(400).json({ error: `A file can have at most ${IMPORT_MAX_ROWS} people. Split it into smaller files.` });
    return null;
  }
  return rows;
}

// POST /api/registrants/import/preview { rows } -> what a commit of this whole file would do. Writes nothing.
router.post("/registrants/import/preview", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const rows = rowsFromBody(req, res);
  if (!rows) return;
  try {
    await ensureRegistrantTables();
    const plan = planImport(await loadExisting(pool, req.conferenceId), rows);
    res.json(publicPlan(plan));
  } catch (err) {
    req.log.error({ err }, "registrant import preview error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/registrants/import/commit { rows } -> saves the whole file (up to 5,000 rows) in ONE
// transaction: either every row is applied or nothing is (spec 3.8).
router.post("/registrants/import/commit", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const rows = rowsFromBody(req, res);
  if (!rows) return;
  let client: PoolClient | null = null;
  try {
    await ensureRegistrantTables();
    client = await pool.connect();
    await client.query("BEGIN");
    // One import at a time per conference, so two staff laptops cannot race.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('registrant-import'), $1)`, [req.conferenceId]);
    const plan = planImport(await loadExisting(client, req.conferenceId), rows);
    const insertedIds = await bulkInsertRegistrants(client, req.conferenceId, plan.rows.filter((p) => p.status === "new" && p.row));
    const updatedIds: number[] = [];
    for (const p of plan.rows) {
      if (p.status === "update" && p.row && p.matchId) {
        await updateFields(client, req.conferenceId, p.matchId, p.row, p.changes ?? []);
        updatedIds.push(p.matchId);
      } else if (p.status === "duplicate_in_file" && p.row && p.mergesInto !== undefined) {
        const id = insertedIds.get(p.mergesInto);
        if (id) await updateFields(client, req.conferenceId, id, p.row, p.changes ?? []);
      }
    }
    await bulkLogEvents(client, req.conferenceId, [...insertedIds.values()], "imported");
    await bulkLogEvents(client, req.conferenceId, updatedIds, "updated_by_import");
    await client.query("COMMIT");
    res.json(publicPlan(plan));
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    req.log.error({ err }, "registrant import commit error");
    res.status(500).json({ error: "Import failed; nothing from this file was saved" });
  } finally {
    client?.release();
  }
});

// GET /api/registrants?q=&status=all|unprinted|claimed|unclaimed|voided&type=&page=&pageSize=
router.get("/registrants", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const q = typeof req.query["q"] === "string" ? req.query["q"].trim().slice(0, 100) : "";
  const status = String(req.query["status"] ?? "all");
  const type = typeof req.query["type"] === "string" ? req.query["type"].trim() : "";
  const page = Math.max(1, Number.parseInt(String(req.query["page"] ?? "1"), 10) || 1);
  const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(1, Number.parseInt(String(req.query["pageSize"] ?? "50"), 10) || 50));
  const where = ["conference_id = $1"];
  const params: unknown[] = [req.conferenceId];
  const statusSql: Record<string, string> = {
    all: "voided_at IS NULL",
    unprinted: "voided_at IS NULL AND printed_at IS NULL",
    claimed: "voided_at IS NULL AND claimed_at IS NOT NULL",
    unclaimed: "voided_at IS NULL AND claimed_at IS NULL",
    voided: "voided_at IS NOT NULL",
  };
  if (!statusSql[status]) {
    res.status(400).json({ error: "Unknown status filter" });
    return;
  }
  where.push(statusSql[status]);
  if (type) {
    params.push(type.toLowerCase());
    where.push(`lower(attendee_type) = $${params.length}`);
  }
  if (q) {
    params.push(`%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const likeRef = `$${params.length}`;
    const code = normalizeCode(q);
    let codeClause = "";
    if (code) {
      params.push(code);
      codeClause = ` OR badge_code = $${params.length}`;
    }
    where.push(`(lower(first_name || ' ' || last_name) LIKE ${likeRef} OR lower(coalesce(practice, '')) LIKE ${likeRef}
                 OR lower(coalesce(email, '')) LIKE ${likeRef}${codeClause})`);
  }
  try {
    await ensureRegistrantTables();
    const whereSql = where.join(" AND ");
    const { rows } = await pool.query(
      `SELECT *, COUNT(*) OVER () AS total_matching FROM conference_registrants WHERE ${whereSql}
       ORDER BY lower(last_name), lower(first_name), id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    const { rows: counts } = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE voided_at IS NULL)::int AS total,
              COUNT(*) FILTER (WHERE voided_at IS NULL AND printed_at IS NULL)::int AS unprinted,
              COUNT(*) FILTER (WHERE voided_at IS NULL AND claimed_at IS NOT NULL)::int AS claimed,
              COUNT(*) FILTER (WHERE voided_at IS NOT NULL)::int AS voided
       FROM conference_registrants WHERE conference_id = $1`,
      [req.conferenceId],
    );
    res.json({
      people: rows.map(adminRow),
      page,
      pageSize,
      totalMatching: Number(rows[0]?.total_matching ?? 0),
      counts: counts[0],
    });
  } catch (err) {
    req.log.error({ err }, "registrant list error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/registrants  { ...person, force? } -> add one person at the desk (late registrant).
router.post("/registrants", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const n = normalizeRegistrantRow(req.body);
  if (!n.ok) {
    res.status(400).json({ error: n.error });
    return;
  }
  try {
    await ensureRegistrantTables();
    const existing = await loadExisting(pool, req.conferenceId);
    if (n.row.email) {
      const same = existing.find((e) => (e.email ?? "").toLowerCase() === n.row.email);
      if (same) {
        res.status(409).json({ error: "Someone with this email is already on the list", code: "email_exists", existingId: same.id });
        return;
      }
    }
    if (req.body?.force !== true) {
      const key = nameKey(n.row);
      const similar = existing.filter((e) => !e.voided_at && nameKey({ firstName: e.first_name, lastName: e.last_name }) === key);
      if (similar.length) {
        res.status(409).json({
          error: "Someone with this name is already on the list. Check before adding a second badge.",
          code: "possible_duplicate",
          possibleDuplicates: similar.map((e) => ({ id: e.id, firstName: e.first_name, lastName: e.last_name, practice: e.practice, city: e.city })),
        });
        return;
      }
    }
    const created = await insertRegistrant(pool, req.conferenceId, n.row, "late_add");
    await logRegistrantEvent(pool, req.conferenceId, Number(created["id"]), "added_at_desk", "admin");
    res.status(201).json(adminRow(created));
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      res.status(409).json({ error: "Someone with this email is already on the list", code: "email_exists" });
      return;
    }
    req.log.error({ err }, "registrant add error");
    res.status(500).json({ error: "Server error" });
  }
});

// PATCH /api/registrants/:id  (typo fixes; admins may edit any field)
router.patch("/registrants/:id", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const id = positiveId(req.params["id"]);
  const body = req.body;
  if (!id || !body || typeof body !== "object") {
    res.status(400).json({ error: "Invalid request" });
    return;
  }
  const keys = Object.keys(body).filter((k) => k in UPDATE_COLUMN);
  if (!keys.length) {
    res.status(400).json({ error: "No fields to update" });
    return;
  }
  try {
    await ensureRegistrantTables();
    const { rows: cur } = await pool.query(`SELECT * FROM conference_registrants WHERE conference_id = $1 AND id = $2`, [req.conferenceId, id]);
    if (!cur[0]) {
      res.status(404).json({ error: "Person not found" });
      return;
    }
    // Validate the merged record with the same rules as an import.
    const merged: Record<string, unknown> = {
      firstName: cur[0].first_name, lastName: cur[0].last_name, credentials: cur[0].credentials,
      practice: cur[0].practice, city: cur[0].city, state: cur[0].state, email: cur[0].email,
      phone: cur[0].phone, attendeeType: cur[0].attendee_type,
    };
    for (const k of keys) merged[k] = body[k];
    const n = normalizeRegistrantRow(merged);
    if (!n.ok) {
      res.status(400).json({ error: n.error });
      return;
    }
    const sets = keys.map((k, i) => `${UPDATE_COLUMN[k]} = $${i + 3}`);
    const values = keys.map((k) => {
      const v = (n.row as unknown as Record<string, unknown>)[k];
      return k === "attendeeType" ? (v ?? DEFAULT_ATTENDEE_TYPE) : v;
    });
    const { rows } = await pool.query(
      `UPDATE conference_registrants SET ${sets.join(", ")}, updated_at = NOW()
       WHERE conference_id = $1 AND id = $2 RETURNING *`,
      [req.conferenceId, id, ...values],
    );
    await logRegistrantEvent(pool, req.conferenceId, id, "edited", "admin");
    res.json(adminRow(rows[0]));
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      res.status(409).json({ error: "Someone else on the list already has this email", code: "email_exists" });
      return;
    }
    req.log.error({ err }, "registrant edit error");
    res.status(500).json({ error: "Server error" });
  }
});

/** Runs a one-row admin action and logs it. */
function adminAction(path: string, event: string, sql: string) {
  router.post(path, async (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const id = positiveId(req.params["id"]);
    if (!id) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    try {
      await ensureRegistrantTables();
      const { rows } = await pool.query(sql, [req.conferenceId, id]);
      if (!rows[0]) {
        res.status(404).json({ error: "Person not found" });
        return;
      }
      await logRegistrantEvent(pool, req.conferenceId, id, event, "admin");
      res.json(adminRow(rows[0]));
    } catch (err) {
      req.log.error({ err, event }, "registrant admin action error");
      res.status(500).json({ error: "Server error" });
    }
  });
}

// Void hides the person everywhere and ends any phone session; the row is kept.
adminAction("/registrants/:id/void", "voided",
  `UPDATE conference_registrants
   SET voided_at = COALESCE(voided_at, NOW()), claimed_at = NULL, claim_session_id = NULL, updated_at = NOW()
   WHERE conference_id = $1 AND id = $2 RETURNING *`);
adminAction("/registrants/:id/restore", "restored",
  `UPDATE conference_registrants SET voided_at = NULL, updated_at = NOW()
   WHERE conference_id = $1 AND id = $2 RETURNING *`);
// Release: the person can claim again on a new phone; the old phone's session stops working.
adminAction("/registrants/:id/release", "released",
  `UPDATE conference_registrants SET claimed_at = NULL, claim_session_id = NULL, updated_at = NOW()
   WHERE conference_id = $1 AND id = $2 RETURNING *`);

// New code for a lost or photographed badge: old code stops working, claim is
// released, and the badge needs printing again.
router.post("/registrants/:id/new-code", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const id = positiveId(req.params["id"]);
  if (!id) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    await ensureRegistrantTables();
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        const { rows } = await pool.query(
          `UPDATE conference_registrants
           SET badge_code = $3, claimed_at = NULL, claim_session_id = NULL, printed_at = NULL, updated_at = NOW()
           WHERE conference_id = $1 AND id = $2 RETURNING *`,
          [req.conferenceId, id, generateCode()],
        );
        if (!rows[0]) {
          res.status(404).json({ error: "Person not found" });
          return;
        }
        await logRegistrantEvent(pool, req.conferenceId, id, "code_regenerated", "admin");
        res.json(adminRow(rows[0]));
        return;
      } catch (err) {
        if ((err as { code?: string; constraint?: string }).code !== "23505") throw err;
      }
    }
    res.status(500).json({ error: "Could not generate a unique badge code" });
  } catch (err) {
    req.log.error({ err }, "registrant new-code error");
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/registrants/:id/events  -> "why does this badge not work?" history
router.get("/registrants/:id/events", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const id = positiveId(req.params["id"]);
  if (!id) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    await ensureRegistrantTables();
    const { rows } = await pool.query(
      `SELECT event, actor, created_at AS "createdAt" FROM conference_registrant_events
       WHERE conference_id = $1 AND registrant_id = $2 ORDER BY created_at DESC, id DESC LIMIT 200`,
      [req.conferenceId, id],
    );
    res.json({ events: rows });
  } catch (err) {
    req.log.error({ err }, "registrant events error");
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/registrants/export  -> CSV of the list with claim status.
// Badge codes are left out on purpose: a leaked file must not let anyone claim badges.
router.get("/registrants/export", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  try {
    await ensureRegistrantTables();
    const { rows } = await pool.query(
      `SELECT * FROM conference_registrants WHERE conference_id = $1 ORDER BY lower(last_name), lower(first_name), id`,
      [req.conferenceId],
    );
    const header = ["Last name", "First name", "Credentials", "Practice", "City", "State", "Email", "Phone", "Type",
      "Added by", "Claimed", "Claimed at", "Printed at", "Removed (voided) at"];
    const data = rows.map((r) => [r.last_name, r.first_name, r.credentials, r.practice, r.city, r.state, r.email, r.phone,
      r.attendee_type, r.source === "late_add" ? "Desk" : "Import", r.claimed_at ? "Yes" : "No", r.claimed_at, r.printed_at, r.voided_at]);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="registrants-${req.conferenceId}.csv"`);
    res.send(toCsv([header, ...data]));
  } catch (err) {
    req.log.error({ err }, "registrant export error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/registrants/print { filter: unprinted|all|type|ids, type?, ids? }
// -> badge data with a server-made QR SVG (error correction M). Fetched with
// the admin PIN header; nothing sensitive ever goes into a URL.
router.post("/registrants/print", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const filter = String(req.body?.filter ?? "unprinted");
  const params: unknown[] = [req.conferenceId];
  let clause: string;
  if (filter === "unprinted") clause = "printed_at IS NULL";
  else if (filter === "all") clause = "TRUE";
  else if (filter === "type" && typeof req.body?.type === "string") {
    params.push(req.body.type.trim().toLowerCase());
    clause = "lower(attendee_type) = $2";
  } else if (filter === "ids" && Array.isArray(req.body?.ids) && req.body.ids.length) {
    const ids = req.body.ids.map(positiveId);
    if (ids.some((x: number | null) => x === null) || ids.length > PRINT_MAX) {
      res.status(400).json({ error: "Invalid ids" });
      return;
    }
    params.push(ids);
    clause = "id = ANY($2::int[])";
  } else {
    res.status(400).json({ error: "Unknown print filter" });
    return;
  }
  try {
    await ensureRegistrantTables();
    const { rows } = await pool.query(
      `SELECT * FROM conference_registrants WHERE conference_id = $1 AND voided_at IS NULL AND ${clause}
       ORDER BY lower(last_name), lower(first_name), id LIMIT ${PRINT_MAX + 1}`,
      params,
    );
    if (rows.length > PRINT_MAX) {
      res.status(400).json({ error: `Print at most ${PRINT_MAX} badges at a time; use a narrower filter` });
      return;
    }
    const badges = await Promise.all(rows.map(async (r) => ({
      id: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      credentials: r.credentials,
      practice: r.practice,
      city: r.city,
      attendeeType: r.attendee_type,
      code: formatCode(r.badge_code),
      qrSvg: await QRCode.toString(badgePayload(req.conferenceId, r.badge_code), { type: "svg", errorCorrectionLevel: "M", margin: 0 }),
      printedAt: r.printed_at,
    })));
    res.json({ badges });
  } catch (err) {
    req.log.error({ err }, "registrant print error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/registrants/mark-printed { ids } -> only after staff confirm "Printed OK".
router.post("/registrants/mark-printed", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(positiveId) : [];
  if (!ids.length || ids.length > PRINT_MAX || ids.some((x: number | null) => x === null)) {
    res.status(400).json({ error: "ids must be a list of people" });
    return;
  }
  try {
    await ensureRegistrantTables();
    const { rows } = await pool.query(
      `UPDATE conference_registrants SET printed_at = NOW(), updated_at = NOW()
       WHERE conference_id = $1 AND id = ANY($2::int[]) AND voided_at IS NULL RETURNING id`,
      [req.conferenceId, ids],
    );
    for (const r of rows) await logRegistrantEvent(pool, req.conferenceId, r.id, "printed", "admin");
    res.json({ marked: rows.length });
  } catch (err) {
    req.log.error({ err }, "registrant mark-printed error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
