import crypto from "crypto";
import { Router, type Request, type Response } from "express";
import multer from "multer";
import { pool } from "../lib/db";
import { logger } from "../lib/logger";
import { hasAdminAccess, requireAdmin } from "../lib/adminAuth";
import { ensureConferencesTable } from "../lib/ensureConferences";
import { lazyObjectStorage } from "../lib/storageProvider";
import { parseSlidesUrl } from "../lib/slidesUrl";
import { SUPPORT_FIELDS, ensureSupportColumns, parseSupportField, supportConfig } from "../lib/supportLinks";
import {
  SEED_SPEAKERS,
  SEED_DOC_SESSIONS,
  SEED_PARA_SESSIONS,
  SEED_SPONSORS,
} from "../data/uoa2026";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
// Replit Object Storage unless OBJECT_STORAGE_PROVIDER=s3 (Cloudflare R2); same /objects/... paths either way.
const objectStorageService = lazyObjectStorage();

const ALLOWED_IMAGE_MIME = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/svg+xml",
  "image/heic",
  "image/heif",
];

async function fetchAndStorePhoto(remoteUrl: string): Promise<string | null> {
  try {
    const res = await fetch(remoteUrl, {
      signal: AbortSignal.timeout(10_000),
      headers: { Accept: "image/*" },
    });
    if (!res.ok) return null;
    const rawContentType = res.headers.get("content-type") || "";
    const contentType = rawContentType.split(";")[0]?.trim() ?? "";
    if (!ALLOWED_IMAGE_MIME.includes(contentType)) return null;
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength > 10 * 1024 * 1024) return null;
    const buffer = Buffer.from(arrayBuf);

    const uploadURL = await objectStorageService.getObjectEntityUploadURL();
    const objectPath = objectStorageService.normalizeObjectEntityPath(uploadURL);

    const gcsRes = await fetch(uploadURL, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: buffer,
    });
    if (!gcsRes.ok) return null;

    return `/api/storage${objectPath}`;
  } catch {
    return null;
  }
}

const router = Router();

function positiveId(value: string | undefined): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

async function ensureStructuralTables(): Promise<void> {
  await ensureConferencesTable();
  await ensureSupportColumns(pool);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS conference_speakers (
      id           SERIAL PRIMARY KEY,
      conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
      external_id  TEXT NOT NULL,
      name         TEXT NOT NULL,
      title        TEXT,
      company      TEXT,
      bio          TEXT,
      photo_url    TEXT,
      session_ids  TEXT[] NOT NULL DEFAULT '{}',
      UNIQUE (conference_id, external_id)
    );

    CREATE TABLE IF NOT EXISTS conference_sessions (
      id            SERIAL PRIMARY KEY,
      conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
      external_id   TEXT NOT NULL,
      title         TEXT NOT NULL,
      description   TEXT,
      start_time    TEXT,
      end_time      TEXT,
      day           TEXT,
      room          TEXT,
      track         TEXT,
      speaker_ids   TEXT[] NOT NULL DEFAULT '{}',
      tags          TEXT[] NOT NULL DEFAULT '{}',
      is_para       BOOLEAN NOT NULL DEFAULT false,
      cope_id       TEXT,
      ce_hours      DOUBLE PRECISION,
      slides_url    TEXT,
      UNIQUE (conference_id, external_id, is_para)
    );

    CREATE TABLE IF NOT EXISTS conference_sponsors (
      id            SERIAL PRIMARY KEY,
      conference_id INTEGER NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
      external_id   TEXT NOT NULL,
      name          TEXT NOT NULL,
      tier          TEXT NOT NULL,
      website       TEXT,
      logo_url      TEXT,
      description   TEXT,
      UNIQUE (conference_id, external_id)
    );
  `);

  await pool.query(`
    ALTER TABLE conference_sessions
      ADD COLUMN IF NOT EXISTS cope_id TEXT,
      ADD COLUMN IF NOT EXISTS ce_hours DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS slides_url TEXT
  `);

  await seedConference1();
}

// Fixed advisory lock key used exclusively for the conference-1 seed operation.
// Using a session-level lock: the first instance to acquire it runs the seed;
// any other concurrent instance skips (the first will have populated the rows).
const SEED_ADVISORY_LOCK_KEY = 8_473_920_001n;

async function seedConference1(): Promise<void> {
  const client = await pool.connect();
  try {
    // Try to acquire a session-level advisory lock.  If another instance
    // already holds it we skip — they are responsible for seeding.
    const { rows: lockRows } = await client.query(
      `SELECT pg_try_advisory_lock($1) AS acquired`,
      [SEED_ADVISORY_LOCK_KEY]
    );
    const acquired: boolean = lockRows[0]?.acquired === true;
    if (!acquired) {
      logger.info("Conference 1 seed skipped — another instance is seeding");
      return;
    }

    try {
      // Re-check inside the lock so a restart after a successful seed is a no-op.
      const { rows: countRows } = await client.query(
        `SELECT COUNT(*) FROM conference_speakers WHERE conference_id = 1`
      );
      if (parseInt(countRows[0].count, 10) > 0) {
        logger.info("Conference 1 seed skipped — data already present");
        return;
      }

      await client.query("BEGIN");

      for (const sp of SEED_SPEAKERS) {
        await client.query(
          `INSERT INTO conference_speakers
             (conference_id, external_id, name, title, company, bio, photo_url, session_ids)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (conference_id, external_id) DO NOTHING`,
          [1, sp.id, sp.name, sp.title, sp.company, sp.bio, sp.photoUrl, sp.sessionIds]
        );
      }

      for (const s of [...SEED_DOC_SESSIONS, ...SEED_PARA_SESSIONS]) {
        await client.query(
          `INSERT INTO conference_sessions
             (conference_id, external_id, title, description, start_time, end_time,
              day, room, track, speaker_ids, tags, is_para)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (conference_id, external_id, is_para) DO NOTHING`,
          [
            1, s.id, s.title, s.description, s.startTime, s.endTime,
            s.day, s.room, s.track, s.speakerIds, s.tags, s.isPara,
          ]
        );
      }

      for (const sp of SEED_SPONSORS) {
        await client.query(
          `INSERT INTO conference_sponsors
             (conference_id, external_id, name, tier, website, logo_url, description)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (conference_id, external_id) DO NOTHING`,
          [1, sp.id, sp.name, sp.tier, sp.website, sp.logoUrl, sp.description]
        );
      }

      await client.query("COMMIT");
      logger.info("Conference 1 structural data seeded");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      logger.error({ err }, "Failed to seed conference 1 structural data");
    } finally {
      // Release the advisory lock so the key is available on next startup if needed.
      await client.query(`SELECT pg_advisory_unlock($1)`, [SEED_ADVISORY_LOCK_KEY]).catch(() => undefined);
    }
  } finally {
    client.release();
  }
}

ensureStructuralTables().catch((err) =>
  logger.error({ err }, "conferences ensureStructuralTables error")
);

// GET /api/conferences — list all conferences (admin only)
router.get("/conferences", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  try {
    const { rows } = await pool.query(
      `SELECT * FROM conferences ORDER BY id ASC`
    );
    res.json({ conferences: rows });
  } catch (err) {
    req.log.error({ err }, "conferences list error");
    res.status(500).json({ error: "Server error" });
  }
});

// PATCH /api/conferences/:id — update conference settings and branding
router.patch("/conferences/:id", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const id = parseInt(req.params["id"] as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid conference id" });
    return;
  }

  const {
    name,
    organization,
    dates,
    location,
    primaryColor,
    primaryDarkColor,
    secondaryColor,
    secondaryDarkColor,
    accentColor,
    accentForegroundColor,
    logoUrl,
    featureVoting,
    featurePhotos,
    featureExhibitHall,
    published,
  } = req.body as Record<string, unknown>;

  // Build dynamic SET clause
  const fields: string[] = [];
  const values: unknown[] = [];
  let idx = 1;

  if (name !== undefined) { fields.push(`name = $${idx++}`); values.push(name); }
  if (organization !== undefined) { fields.push(`organization = $${idx++}`); values.push(organization); }
  if (dates !== undefined) { fields.push(`dates = $${idx++}`); values.push(dates); }
  if (location !== undefined) { fields.push(`location = $${idx++}`); values.push(location); }
  if (primaryColor !== undefined) { fields.push(`primary_color = $${idx++}`); values.push(primaryColor); }
  if (primaryDarkColor !== undefined) { fields.push(`primary_dark_color = $${idx++}`); values.push(primaryDarkColor); }
  if (secondaryColor !== undefined) { fields.push(`secondary_color = $${idx++}`); values.push(secondaryColor); }
  if (secondaryDarkColor !== undefined) { fields.push(`secondary_dark_color = $${idx++}`); values.push(secondaryDarkColor); }
  if (accentColor !== undefined) { fields.push(`accent_color = $${idx++}`); values.push(accentColor); }
  if (accentForegroundColor !== undefined) { fields.push(`accent_foreground_color = $${idx++}`); values.push(accentForegroundColor); }
  if (logoUrl !== undefined) { fields.push(`logo_url = $${idx++}`); values.push(logoUrl); }
  if (featureVoting !== undefined) { fields.push(`feature_voting = $${idx++}`); values.push(featureVoting); }
  if (featurePhotos !== undefined) { fields.push(`feature_photos = $${idx++}`); values.push(featurePhotos); }
  if (featureExhibitHall !== undefined) { fields.push(`feature_exhibit_hall = $${idx++}`); values.push(featureExhibitHall); }
  if (published !== undefined) { fields.push(`published = $${idx++}`); values.push(published); }
  for (const [key, column] of Object.entries(SUPPORT_FIELDS)) {
    const value = (req.body as Record<string, unknown>)[key];
    if (value === undefined) continue;
    const parsed = parseSupportField(key as keyof typeof SUPPORT_FIELDS, value);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    fields.push(`${column} = $${idx++}`); values.push(parsed.value);
  }
  const { supportCardOnHome } = req.body as Record<string, unknown>;
  if (supportCardOnHome !== undefined) { fields.push(`support_card_on_home = $${idx++}`); values.push(supportCardOnHome === true); }

  if (fields.length === 0) {
    res.status(400).json({ error: "No fields to update" });
    return;
  }

  values.push(id);
  try {
    const { rows } = await pool.query(
      `UPDATE conferences SET ${fields.join(", ")} WHERE id = $${idx} RETURNING *`,
      values
    );
    if (rows.length === 0) {
      res.status(404).json({ error: "Conference not found" });
      return;
    }
    logger.info({ id, fields }, "conference updated");
    res.json(rows[0]);
  } catch (err) {
    req.log.error({ err }, "conferences update error");
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/conferences/:id/speakers — list speakers (public)
/**
 * Public content of an unpublished conference is only visible to admins.
 * Sends 404 (same as an unknown conference) and returns false otherwise.
 */
async function ensureVisible(req: Request, res: Response, conferenceId: number): Promise<boolean> {
  const { rows } = await pool.query(`SELECT published FROM conferences WHERE id = $1`, [conferenceId]);
  if (rows.length === 0 || (!rows[0].published && !hasAdminAccess(req))) {
    res.status(404).json({ error: "Conference not found" });
    return false;
  }
  return true;
}

router.get("/conferences/:id/speakers", async (req: Request, res: Response) => {
  const id = parseInt(req.params["id"] as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid conference id" });
    return;
  }
  try {
    if (!(await ensureVisible(req, res, id))) return;
    const { rows } = await pool.query(
      `SELECT * FROM conference_speakers WHERE conference_id = $1 ORDER BY id ASC`,
      [id]
    );
    res.json({ speakers: rows });
  } catch (err) {
    req.log.error({ err }, "speakers list error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/conferences/:id/speakers/bulk — bulk import speakers
router.post("/conferences/:id/speakers/bulk", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const id = parseInt(req.params["id"] as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid conference id" });
    return;
  }

  const { speakers, replaceAll } = req.body as {
    speakers?: Array<{
      externalId?: string;
      name?: string;
      title?: string;
      organization?: string;
      bio?: string;
      photoUrl?: string;
    }>;
    replaceAll?: boolean;
  };

  if (!Array.isArray(speakers)) {
    res.status(400).json({ error: "speakers must be an array" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (replaceAll) {
      await client.query(`DELETE FROM conference_speakers WHERE conference_id = $1`, [id]);
    }
    let imported = 0;
    const errors: Array<{ row: number; message: string }> = [];
    for (let i = 0; i < speakers.length; i++) {
      const sp = speakers[i]!;
      if (!sp.name?.trim()) {
        errors.push({ row: i + 1, message: "name is required" });
        continue;
      }
      const externalId = sp.externalId ?? `sp-${Date.now()}-${i}`;

      let resolvedPhotoUrl: string | null = sp.photoUrl ?? null;
      if (sp.photoUrl && /^https?:\/\//.test(sp.photoUrl)) {
        const stored = await fetchAndStorePhoto(sp.photoUrl);
        if (stored) {
          resolvedPhotoUrl = stored;
        } else {
          errors.push({
            row: i + 1,
            message: `Photo could not be fetched/stored for "${sp.name}" — original URL kept`,
          });
          resolvedPhotoUrl = sp.photoUrl;
        }
      }

      try {
        await client.query(
          `INSERT INTO conference_speakers
             (conference_id, external_id, name, title, company, bio, photo_url)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (conference_id, external_id)
           DO UPDATE SET name=$3, title=$4, company=$5, bio=$6, photo_url=$7`,
          [id, externalId, sp.name.trim(), sp.title ?? null, sp.organization ?? null, sp.bio ?? null, resolvedPhotoUrl]
        );
        imported++;
      } catch (rowErr) {
        errors.push({ row: i + 1, message: String(rowErr) });
      }
    }
    await client.query("COMMIT");
    res.json({ imported, errors });
  } catch (err) {
    await client.query("ROLLBACK");
    req.log.error({ err }, "speakers bulk import error");
    res.status(500).json({ error: "Server error" });
  } finally {
    client.release();
  }
});

// GET /api/conferences/:id/sessions — list sessions (public)
router.get("/conferences/:id/sessions", async (req: Request, res: Response) => {
  const id = parseInt(req.params["id"] as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid conference id" });
    return;
  }
  try {
    if (!(await ensureVisible(req, res, id))) return;
    const { rows } = await pool.query(
      `SELECT * FROM conference_sessions WHERE conference_id = $1 ORDER BY day, start_time, id ASC`,
      [id]
    );
    res.json({ sessions: rows });
  } catch (err) {
    req.log.error({ err }, "sessions list error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/conferences/:id/sessions/bulk — bulk import sessions
router.post("/conferences/:id/sessions/bulk", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const id = parseInt(req.params["id"] as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid conference id" });
    return;
  }

  const { sessions, replaceAll } = req.body as {
    sessions?: Array<{
      externalId?: string;
      title?: string;
      description?: string;
      day?: string;
      startTime?: string;
      endTime?: string;
      track?: string;
      speakerIds?: string[];
      room?: string;
      tags?: string[];
      isPara?: boolean;
      copeId?: string | null;
      ceHours?: number | null;
      slidesUrl?: string | null;
    }>;
    replaceAll?: boolean;
  };

  if (!Array.isArray(sessions)) {
    res.status(400).json({ error: "sessions must be an array" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (replaceAll) {
      await client.query(`DELETE FROM conference_sessions WHERE conference_id = $1`, [id]);
    }
    let imported = 0;
    const errors: Array<{ row: number; message: string }> = [];
    for (let i = 0; i < sessions.length; i++) {
      const s = sessions[i]!;
      if (!s.title?.trim()) {
        errors.push({ row: i, message: "title is required" });
        continue;
      }
      const externalId = s.externalId ?? `sess-${Date.now()}-${i}`;
      const isPara = s.isPara ?? false;
      const copeProvided = Object.prototype.hasOwnProperty.call(s, "copeId");
      const hoursProvided = Object.prototype.hasOwnProperty.call(s, "ceHours");
      let copeId: string | null = null;
      if (copeProvided) {
        copeId = typeof s.copeId === "string" ? s.copeId.trim() || null : null;
      }
      let ceHours: number | null = null;
      if (hoursProvided) {
        if (s.ceHours === null || s.ceHours === ("" as unknown)) {
          ceHours = null;
        } else {
          const n = typeof s.ceHours === "number" ? s.ceHours : Number(s.ceHours);
          if (!Number.isFinite(n) || n < 0 || n > 99) {
            errors.push({ row: i, message: "ceHours must be a number between 0 and 99" });
            continue;
          }
          ceHours = n;
        }
      }
      // Only overwrite the slides link when the import includes the column,
      // so re-importing an older CSV without it keeps existing links.
      const slidesProvided = Object.prototype.hasOwnProperty.call(s, "slidesUrl");
      const slides = parseSlidesUrl(slidesProvided ? s.slidesUrl : null);
      if (!slides.ok) {
        errors.push({ row: i, message: slides.error });
        continue;
      }
      try {
        await client.query(
          `INSERT INTO conference_sessions
             (conference_id, external_id, title, description, start_time, end_time,
              day, room, track, speaker_ids, tags, is_para, cope_id, ce_hours, slides_url)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$17)
           ON CONFLICT (conference_id, external_id, is_para)
           DO UPDATE SET title=$3, description=$4, start_time=$5, end_time=$6,
             day=$7, room=$8, track=$9, speaker_ids=$10, tags=$11,
             cope_id = CASE WHEN $15 THEN $13 ELSE conference_sessions.cope_id END,
             ce_hours = CASE WHEN $16 THEN $14 ELSE conference_sessions.ce_hours END,
             slides_url = CASE WHEN $18 THEN $17 ELSE conference_sessions.slides_url END`,
          [
            id, externalId, s.title.trim(), s.description ?? null,
            s.startTime ?? null, s.endTime ?? null, s.day ?? null,
            s.room ?? null, s.track ?? null,
            s.speakerIds ?? [], s.tags ?? [], isPara,
            copeId, ceHours, copeProvided, hoursProvided,
            slides.url, slidesProvided,
          ]
        );
        imported++;
      } catch (rowErr) {
        errors.push({ row: i, message: String(rowErr) });
      }
    }
    await client.query("COMMIT");
    res.json({ imported, errors });
  } catch (err) {
    await client.query("ROLLBACK");
    req.log.error({ err }, "sessions bulk import error");
    res.status(500).json({ error: "Server error" });
  } finally {
    client.release();
  }
});

// GET /api/conferences/:id/sponsors — list sponsors (public)
router.get("/conferences/:id/sponsors", async (req: Request, res: Response) => {
  const id = parseInt(req.params["id"] as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid conference id" });
    return;
  }
  try {
    if (!(await ensureVisible(req, res, id))) return;
    const { rows } = await pool.query(
      `SELECT * FROM conference_sponsors WHERE conference_id = $1 ORDER BY tier, name ASC`,
      [id]
    );
    res.json({ sponsors: rows });
  } catch (err) {
    req.log.error({ err }, "sponsors list error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/conferences/:id/sponsors/bulk — bulk import sponsors
router.post("/conferences/:id/sponsors/bulk", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const id = parseInt(req.params["id"] as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid conference id" });
    return;
  }

  const { sponsors, replaceAll } = req.body as {
    sponsors?: Array<{
      externalId?: string;
      name?: string;
      tier?: string;
      website?: string;
      logoUrl?: string;
      description?: string;
    }>;
    replaceAll?: boolean;
  };

  if (!Array.isArray(sponsors)) {
    res.status(400).json({ error: "sponsors must be an array" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (replaceAll) {
      await client.query(`DELETE FROM conference_sponsors WHERE conference_id = $1`, [id]);
    }
    let imported = 0;
    const errors: Array<{ row: number; message: string }> = [];
    for (let i = 0; i < sponsors.length; i++) {
      const sp = sponsors[i]!;
      if (!sp.name?.trim()) {
        errors.push({ row: i, message: "name is required" });
        continue;
      }
      if (!sp.tier?.trim()) {
        errors.push({ row: i, message: "tier is required" });
        continue;
      }
      const externalId = sp.externalId ?? `spon-${Date.now()}-${i}`;
      try {
        await client.query(
          `INSERT INTO conference_sponsors
             (conference_id, external_id, name, tier, website, logo_url, description)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (conference_id, external_id)
           DO UPDATE SET name=$3, tier=$4, website=$5, logo_url=$6, description=$7`,
          [id, externalId, sp.name.trim(), sp.tier.trim(), sp.website ?? null, sp.logoUrl ?? null, sp.description ?? null]
        );
        imported++;
      } catch (rowErr) {
        errors.push({ row: i, message: String(rowErr) });
      }
    }
    await client.query("COMMIT");
    res.json({ imported, errors });
  } catch (err) {
    await client.query("ROLLBACK");
    req.log.error({ err }, "sponsors bulk import error");
    res.status(500).json({ error: "Server error" });
  } finally {
    client.release();
  }
});

router.get("/conferences/:id/config", async (req: Request, res: Response) => {
  const id = parseInt(req.params["id"] as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid conference id" });
    return;
  }
  try {
    const { rows } = await pool.query(
      `SELECT * FROM conferences WHERE id = $1`,
      [id]
    );
    if (rows.length === 0) {
      res.status(404).json({ error: "Conference not found" });
      return;
    }
    const c = rows[0];
    const adminAccess = hasAdminAccess(req);
    if (!c.published && !adminAccess) {
      res.status(404).json({ error: "Conference not found" });
      return;
    }
    res.json({
      conferenceId: c.id,
      conferenceName: c.name,
      organizationName: c.organization,
      dates: c.dates ?? "",
      location: c.location ?? "",
      primaryColor: c.primary_color ?? "#4f46e5",
      primaryDarkColor: c.primary_dark_color ?? "#818cf8",
      secondaryColor: c.secondary_color ?? "#f1f5f9",
      secondaryDarkColor: c.secondary_dark_color ?? "#1e293b",
      accentColor: c.accent_color ?? "#e0e7ff",
      accentForegroundColor: c.accent_foreground_color ?? "#3730a3",
      logoUrl: c.logo_url ?? null,
      featureVoting: c.feature_voting ?? false,
      featurePhotos: c.feature_photos ?? false,
      featureExhibitHall: c.feature_exhibit_hall ?? false,
      published: c.published ?? false,
      ...supportConfig(c),
      createdAt: c.created_at,
    });
  } catch (err) {
    req.log.error({ err }, "conferences config error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/conferences", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const {
    name,
    organization,
    dates,
    location,
    primaryColor,
    primaryDarkColor,
    secondaryColor,
    secondaryDarkColor,
    accentColor,
    accentForegroundColor,
    logoUrl,
    featureVoting,
    featurePhotos,
    featureExhibitHall,
  } = req.body as {
    name?: string;
    organization?: string;
    dates?: string;
    location?: string;
    primaryColor?: string;
    primaryDarkColor?: string;
    secondaryColor?: string;
    secondaryDarkColor?: string;
    accentColor?: string;
    accentForegroundColor?: string;
    logoUrl?: string;
    featureVoting?: boolean;
    featurePhotos?: boolean;
    featureExhibitHall?: boolean;
  };

  if (!name?.trim() || !organization?.trim()) {
    res.status(400).json({ error: "name and organization are required" });
    return;
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO conferences
         (name, organization, dates, location, primary_color, primary_dark_color,
          secondary_color, secondary_dark_color, accent_color, accent_foreground_color,
          logo_url, feature_voting, feature_photos, feature_exhibit_hall)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING *`,
      [
        name.trim(),
        organization.trim(),
        dates ?? null,
        location ?? null,
        primaryColor ?? "#4f46e5",
        primaryDarkColor ?? "#818cf8",
        secondaryColor ?? "#f1f5f9",
        secondaryDarkColor ?? "#1e293b",
        accentColor ?? "#e0e7ff",
        accentForegroundColor ?? "#3730a3",
        logoUrl ?? null,
        featureVoting ?? false,
        featurePhotos ?? false,
        featureExhibitHall ?? false,
      ]
    );
    logger.info({ id: rows[0].id, name }, "conference created");
    res.status(201).json(rows[0]);
  } catch (err) {
    req.log.error({ err }, "conferences create error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/conferences/:id/clone", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const sourceId = parseInt(req.params["id"] as string, 10);
  if (isNaN(sourceId)) {
    res.status(400).json({ error: "Invalid conference id" });
    return;
  }

  const {
    name,
    organization,
    cloneTheme = true,
    cloneSpeakers = true,
    cloneSessions = true,
    cloneSponsors = true,
    cloneBooths = false,
  } = req.body as {
    name?: string;
    organization?: string;
    cloneTheme?: boolean;
    cloneSpeakers?: boolean;
    cloneSessions?: boolean;
    cloneSponsors?: boolean;
    cloneBooths?: boolean;
  };
  if (!name?.trim()) {
    res.status(400).json({ error: "name is required for the cloned conference" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const srcRes = await client.query(
      `SELECT * FROM conferences WHERE id = $1`,
      [sourceId]
    );
    if (srcRes.rows.length === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Source conference not found" });
      return;
    }
    const src = srcRes.rows[0];

    const newConfRes = await client.query(
      `INSERT INTO conferences
         (name, organization, dates, location, primary_color, primary_dark_color,
          secondary_color, secondary_dark_color, accent_color, accent_foreground_color,
          logo_url, feature_voting, feature_photos, feature_exhibit_hall)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING *`,
      [
        name.trim(),
        (organization ?? src.organization).trim(),
        src.dates,
        src.location,
        cloneTheme ? src.primary_color : "#4f46e5",
        cloneTheme ? src.primary_dark_color : "#818cf8",
        cloneTheme ? src.secondary_color : "#f1f5f9",
        cloneTheme ? src.secondary_dark_color : "#1e293b",
        cloneTheme ? src.accent_color : "#e0e7ff",
        cloneTheme ? src.accent_foreground_color : "#3730a3",
        cloneTheme ? src.logo_url : null,
        src.feature_voting,
        src.feature_photos,
        src.feature_exhibit_hall,
      ]
    );
    const newConf = newConfRes.rows[0];
    const newId = newConf.id;
    // Membership and PAC links belong to the association, not to one year.
    const supportColumns = [...Object.values(SUPPORT_FIELDS), "support_card_on_home"];
    await client.query(
      `UPDATE conferences SET ${supportColumns.map((column, i) => `${column} = $${i + 2}`).join(", ")} WHERE id = $1`,
      [newId, ...supportColumns.map((column) => src[column])],
    );

    // Conditionally clone booths with fresh secret tokens
    let boothsCopied = 0;
    if (cloneBooths) {
      const boothsRes = await client.query(
        `SELECT name, company, booth_number, description FROM congress_booths WHERE conference_id = $1`,
        [sourceId]
      );
      for (const b of boothsRes.rows) {
        const newToken = crypto.randomBytes(16).toString("hex");
        await client.query(
          `INSERT INTO congress_booths (conference_id, name, company, booth_number, description, secret_token)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [newId, b.name, b.company, b.booth_number, b.description, newToken]
        );
      }
      boothsCopied = boothsRes.rows.length;
    }

    // Conditionally clone speakers
    let speakersCopied = 0;
    if (cloneSpeakers) {
      const speakersRes = await client.query(
        `SELECT external_id, name, title, company, bio, photo_url, session_ids
         FROM conference_speakers WHERE conference_id = $1`,
        [sourceId]
      );
      for (const sp of speakersRes.rows) {
        await client.query(
          `INSERT INTO conference_speakers
             (conference_id, external_id, name, title, company, bio, photo_url, session_ids)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [newId, sp.external_id, sp.name, sp.title, sp.company, sp.bio, sp.photo_url, sp.session_ids]
        );
      }
      speakersCopied = speakersRes.rows.length;
    }

    // Conditionally clone sessions (both doc and para)
    let sessionsCopied = 0;
    if (cloneSessions) {
      const sessionsRes = await client.query(
        `SELECT external_id, title, description, start_time, end_time,
                day, room, track, speaker_ids, tags, is_para, cope_id, ce_hours, slides_url
         FROM conference_sessions WHERE conference_id = $1`,
        [sourceId]
      );
      for (const s of sessionsRes.rows) {
        await client.query(
          `INSERT INTO conference_sessions
             (conference_id, external_id, title, description, start_time, end_time,
              day, room, track, speaker_ids, tags, is_para, cope_id, ce_hours, slides_url)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            newId, s.external_id, s.title, s.description, s.start_time, s.end_time,
            s.day, s.room, s.track, s.speaker_ids, s.tags, s.is_para,
            s.cope_id, s.ce_hours, s.slides_url,
          ]
        );
      }
      sessionsCopied = sessionsRes.rows.length;
    }

    // Conditionally clone sponsors
    let sponsorsCopied = 0;
    if (cloneSponsors) {
      const sponsorsRes = await client.query(
        `SELECT external_id, name, tier, website, logo_url, description
         FROM conference_sponsors WHERE conference_id = $1`,
        [sourceId]
      );
      for (const sp of sponsorsRes.rows) {
        await client.query(
          `INSERT INTO conference_sponsors
             (conference_id, external_id, name, tier, website, logo_url, description)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [newId, sp.external_id, sp.name, sp.tier, sp.website, sp.logo_url, sp.description]
        );
      }
      sponsorsCopied = sponsorsRes.rows.length;
    }

    await client.query("COMMIT");

    logger.info(
      { sourceId, newId, name, boothsCopied, speakersCopied, sessionsCopied, sponsorsCopied },
      "conference cloned"
    );

    res.status(201).json({
      conference: newConf,
      boothsCopied,
      speakersCopied,
      sessionsCopied,
      sponsorsCopied,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    req.log.error({ err }, "conferences clone error");
    res.status(500).json({ error: "Server error" });
  } finally {
    client.release();
  }
});

const ALLOWED_LOGO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml"];

router.post("/conferences/:id/logo", upload.single("logo"), async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  if (!req.file) {
    res.status(400).json({ error: "No file uploaded. Send a multipart/form-data request with field 'logo'." });
    return;
  }
  if (!ALLOWED_LOGO_TYPES.includes(req.file.mimetype)) {
    res.status(400).json({ error: "Invalid file type. Accepted: JPEG, PNG, WebP, GIF, SVG." });
    return;
  }
  try {
    const uploadURL = await objectStorageService.getObjectEntityUploadURL();
    const objectPath = objectStorageService.normalizeObjectEntityPath(uploadURL);

    const gcsRes = await fetch(uploadURL, {
      method: "PUT",
      headers: { "Content-Type": req.file.mimetype },
      body: req.file.buffer,
    });
    if (!gcsRes.ok) {
      throw new Error(`GCS upload failed with status ${gcsRes.status}`);
    }

    const servingUrl = `/api/storage${objectPath}`;
    res.json({ logoUrl: servingUrl });
  } catch (err) {
    req.log.error({ err }, "logo upload error");
    res.status(500).json({ error: "Upload failed" });
  }
});

router.patch("/conferences/:id/speakers/:speakerId", (req, res) =>
  patchStructuralRow(req, res, "conference_speakers", "speakerId", {
    name: "name", title: "title", bio: "bio", photoUrl: "photo_url",
  }));

router.patch("/conferences/:id/sessions/:sessionId", (req, res) =>
  patchStructuralRow(req, res, "conference_sessions", "sessionId", {
    title: "title", description: "description", day: "day",
    startTime: "start_time", endTime: "end_time", room: "room",
    track: "track", speakerIds: "speaker_ids",
    copeId: "cope_id", ceHours: "ce_hours", slidesUrl: "slides_url",
  }));

export default router;

async function patchStructuralRow(
  req: Request,
  res: Response,
  table: "conference_speakers" | "conference_sessions",
  rowParam: string,
  columns: Record<string, string>,
): Promise<void> {
  if (!requireAdmin(req, res)) return;
  const conferenceId = positiveId(req.params["id"] as string);
  const rowId = positiveId(req.params[rowParam] as string);
  if (!conferenceId || !rowId) {
    res.status(400).json({ error: "Invalid conference or row id" });
    return;
  }
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    res.status(400).json({ error: "Expected an update object" });
    return;
  }
  const keys = Object.keys(body);
  if (!keys.length || keys.some((key) => !Object.hasOwn(columns, key))) {
    res.status(400).json({ error: "No valid fields to update" });
    return;
  }
  for (const key of keys) {
    const value = body[key];
    if (key === "speakerIds") {
      if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) {
        res.status(400).json({ error: "speakerIds must be an array of speaker IDs" });
        return;
      }
    } else if (key === "ceHours") {
      if (value !== null && (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 99)) {
        res.status(400).json({ error: "ceHours must be a number between 0 and 99, or null" });
        return;
      }
    } else if (key === "slidesUrl") {
      const slides = parseSlidesUrl(value);
      if (!slides.ok) {
        res.status(400).json({ error: slides.error });
        return;
      }
    } else if (value !== null && typeof value !== "string") {
      res.status(400).json({ error: `${key} must be text or null` });
      return;
    }
  }
  if ((keys.includes("title") && table === "conference_sessions" && !body.title?.trim()) ||
      (keys.includes("name") && table === "conference_speakers" && !body.name?.trim())) {
    res.status(400).json({ error: "Name or title cannot be empty" });
    return;
  }
  if (table === "conference_sessions") {
    for (const field of ["startTime", "endTime"]) {
      if (body[field] && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(body[field])) {
        res.status(400).json({ error: `${field} must be HH:MM` });
        return;
      }
    }
  }
  const values = keys.map((key) => key === "speakerIds"
    ? [...new Set((body[key] as string[]).map((s) => s.trim()))]
    : key === "ceHours" ? body[key]
    : typeof body[key] === "string" ? body[key].trim() || null : body[key]);
  const assignments = keys.map((key, index) => `${columns[key]} = $${index + 1}`).join(", ");
  try {
    const { rows } = await pool.query(
      `UPDATE ${table} SET ${assignments} WHERE conference_id = $${keys.length + 1} AND id = $${keys.length + 2} RETURNING *`,
      [...values, conferenceId, rowId],
    );
    if (!rows.length) {
      res.status(404).json({ error: "Record not found in this conference" });
      return;
    }
    res.json(rows[0]);
  } catch (err) {
    req.log.error({ err }, "structural row update error");
    res.status(500).json({ error: "Server error" });
  }
}
