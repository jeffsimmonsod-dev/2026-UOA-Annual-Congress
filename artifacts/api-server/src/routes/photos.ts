import { Router, type NextFunction, type Request, type Response } from "express";
import { Readable } from "stream";
import { randomUUID } from "crypto";
import multer from "multer";
import { ObjectNotFoundError } from "../lib/objectStorage";
import { lazyObjectStorage } from "../lib/storageProvider";
import { uploadPhotoToDrive, deleteDriveFile } from "../lib/googleDrive";
import { pool } from "../lib/db";
import { checkAdminPin, clientIp, hasAdminAccess, requireAdmin, sendAdminFailure } from "../lib/adminAuth";
import { ensureConferencesTable } from "../lib/ensureConferences";
import { findServableObject } from "../lib/storageObjectAccess";
import { envInt } from "../lib/rateLimit";
import { ensureCommunityFeedTables } from "../lib/communityFeedTables";

const router = Router();
// Replit Object Storage unless OBJECT_STORAGE_PROVIDER=s3 (Cloudflare R2); same /objects/... paths either way.
const objectStorageService = lazyObjectStorage();

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/heic",
  "image/heif",
]);

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "mif1", "msf1"]);

function detectMimeFromMagicBytes(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  // GIF: 47 49 46 38
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "image/gif";
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return "image/webp";
  // HEIC/HEIF: ISO BMFF — "ftyp" box at offset 4, then major brand
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    const brand = buf.slice(8, 12).toString("ascii").replace(/\0/g, "").toLowerCase();
    if (HEIC_BRANDS.has(brand)) return "image/heic";
  }
  return null;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  // Accept all MIME types here — Android often sends application/octet-stream.
  // Real validation is done via magic bytes after multer parses the body.
});

async function ensureTables() {
  // Ensure the full conferences table exists before adding FKs to it
  await ensureConferencesTable().catch(() => {});

  await pool.query(`
    CREATE TABLE IF NOT EXISTS congress_photos (
      id                 TEXT PRIMARY KEY,
      object_path        TEXT NOT NULL,
      uploader_name      TEXT NOT NULL,
      uploader_device_id TEXT NOT NULL,
      caption            TEXT NOT NULL DEFAULT '',
      drive_file_id      TEXT,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS congress_photo_likes (
      photo_id   TEXT NOT NULL REFERENCES congress_photos(id) ON DELETE CASCADE,
      device_id  TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (photo_id, device_id)
    );
    CREATE TABLE IF NOT EXISTS congress_sessions (
      session_token TEXT PRIMARY KEY,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    DROP INDEX IF EXISTS idx_congress_photos_created;
    CREATE INDEX idx_congress_photos_created ON congress_photos(created_at);
    CREATE INDEX IF NOT EXISTS idx_congress_photo_likes_photo ON congress_photo_likes(photo_id);
  `);
  await pool.query(`
    ALTER TABLE congress_photos ADD COLUMN IF NOT EXISTS drive_file_id TEXT;
  `);
  await pool.query(`
    ALTER TABLE congress_photos ADD COLUMN IF NOT EXISTS conference_id INTEGER NOT NULL DEFAULT 1;
  `).catch(() => {});
  await pool.query(`
    ALTER TABLE congress_sessions ADD COLUMN IF NOT EXISTS conference_id INTEGER NOT NULL DEFAULT 1;
  `).catch(() => {});
  await pool.query(`
    DO $$ BEGIN
      ALTER TABLE congress_photos
        ADD CONSTRAINT fk_photos_conf
        FOREIGN KEY (conference_id) REFERENCES conferences(id);
    EXCEPTION WHEN others THEN NULL; END $$;
  `).catch(() => {});
  await pool.query(`
    DO $$ BEGIN
      ALTER TABLE congress_sessions
        ADD CONSTRAINT fk_sessions_conf
        FOREIGN KEY (conference_id) REFERENCES conferences(id);
    EXCEPTION WHEN others THEN NULL; END $$;
  `).catch(() => {});
  await pool.query(`
    ALTER TABLE congress_photos ADD COLUMN IF NOT EXISTS delete_token TEXT;
  `);
  // Backfill any existing photos that were uploaded before delete_token was introduced
  await pool.query(`
    UPDATE congress_photos SET delete_token = gen_random_uuid()::text WHERE delete_token IS NULL;
  `);
  await ensureCommunityFeedTables(pool);
}

ensureTables().catch(console.error);

// App versions before 2.3.0 show only a caption, so a post's title is folded
// into it (and long messages are shortened for their two-line cards).
const LEGACY_CAPTION_MAX = 300;
function legacyCaption(title: unknown, caption: unknown): string {
  const text = [title, caption].filter((part) => typeof part === "string" && part).join("\n");
  return text.length > LEGACY_CAPTION_MAX ? `${text.slice(0, LEGACY_CAPTION_MAX - 1)}…` : text;
}

function photoToJSON(row: any, deviceId?: string) {
  return {
    id: row.id,
    objectPath: row.object_path,
    uploaderName: row.uploader_name,
    caption: legacyCaption(row.title, row.caption),
    hidden: row.hidden === true,
    likes: parseInt(row.likes ?? "0", 10),
    likedByMe: deviceId ? (row.liked_by_me === true || row.liked_by_me === "true") : false,
    createdAt: row.created_at,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

// Simple in-memory sliding-window rate limiter
const rateLimitWindows = new Map<string, number[]>();

function isRateLimited(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const timestamps = (rateLimitWindows.get(key) ?? []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxRequests) return true;
  timestamps.push(now);
  rateLimitWindows.set(key, timestamps);
  return false;
}

// Periodically clean up stale rate-limit entries to avoid unbounded memory growth
setInterval(() => {
  const cutoff = Date.now() - 3_600_000; // 1 hour
  for (const [key, timestamps] of rateLimitWindows.entries()) {
    const fresh = timestamps.filter((t) => t > cutoff);
    if (fresh.length === 0) rateLimitWindows.delete(key);
    else rateLimitWindows.set(key, fresh);
  }
}, 300_000); // every 5 minutes

// Issue a new server-generated session token
// Rate-limited: max 30 sessions per IP per hour to prevent Sybil identity farming
// while allowing conference NAT environments where many users share an IP
const MAX_SESSIONS_PER_IP_PER_HOUR = envInt("COMMUNITY_SESSIONS_PER_IP_PER_HOUR", 1000);

router.post("/photos/session", async (req: Request, res: Response) => {
  const ip = `${req.conferenceId}:${clientIp(req)}`;
  // No attendee is known yet, so this can only count per network. The whole
  // venue shares one address: it must fit everyone's first visit in one hour.
  if (isRateLimited(`session:${ip}`, MAX_SESSIONS_PER_IP_PER_HOUR, 3_600_000)) {
    res.status(429).json({ error: "Too many session requests. Please try again later." });
    return;
  }
  try {
    const sessionToken = randomUUID();
    await pool.query(
      `INSERT INTO congress_sessions (session_token, conference_id) VALUES ($1, $2)`,
      [sessionToken, req.conferenceId]
    );
    res.status(201).json({ sessionToken });
  } catch (err) {
    req.log.error({ err }, "photo session error");
    res.status(500).json({ error: "Failed to create session" });
  }
});

/** Puts an image in object storage and returns its internal "/objects/..." path. */
async function storeImage(
  buffer: Buffer,
  mime: string,
  log: Request["log"],
): Promise<{ objectPath: string } | { status: number; error: string }> {
  const uploadURL = await objectStorageService.getObjectEntityUploadURL();
  const u = new URL(uploadURL);
  const rawUrl = `${u.protocol}//${u.host}${u.pathname}`;
  // Upload with the server-detected MIME type
  const putResp = await fetch(uploadURL, {
    method: "PUT",
    headers: { "Content-Type": mime },
    body: buffer,
  });
  if (!putResp.ok) return { status: 502, error: `GCS upload failed: ${putResp.status}` };
  const objectPath = objectStorageService.normalizeObjectEntityPath(rawUrl);
  if (!objectPath.startsWith("/objects/")) {
    log.error({ rawUrl, objectPath }, "photo upload path normalization failed");
    return { status: 500, error: "Upload failed" };
  }
  return { objectPath };
}

/** Community posting check shared by the feed's photo upload: session, then restriction. */
async function postingRefusal(conferenceId: number, sessionToken: string): Promise<string | null> {
  const session = await pool.query(
    `SELECT 1 FROM congress_sessions WHERE session_token = $1 AND conference_id = $2 LIMIT 1`,
    [sessionToken, conferenceId],
  );
  if (session.rows.length === 0) return "Invalid session token";
  const profile = await pool.query(
    `SELECT restricted FROM community_profiles WHERE conference_id = $1 AND session_token = $2`,
    [conferenceId, sessionToken],
  );
  return profile.rows[0]?.restricted ? "Community posting is restricted" : null;
}

// Photos uploaded for a post that was never shared are removed after a day.
async function removeAbandonedPostPhotos(conferenceId: number, log: Request["log"]) {
  const abandoned = await pool.query(
    `DELETE FROM community_post_photos
     WHERE conference_id = $1 AND photo_id IS NULL AND created_at < NOW() - INTERVAL '24 hours'
     RETURNING object_path`,
    [conferenceId],
  );
  for (const row of abandoned.rows) await removeStoredFiles(row.object_path, null, log);
}

/*
 * Feed step 1 (app 2.3.0+): upload one photo for a post being written. Nobody
 * can see it until POST /community/posts attaches it, so a post with several
 * photos appears all at once or not at all.
 */
router.post(
  "/community/post-photos",
  (req: Request, res: Response, next: NextFunction) => {
    upload.single("photo")(req, res, (err: unknown) => {
      if (!err) { next(); return; }
      if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({ error: "That photo is too large (10 MB maximum). Please choose another." });
        return;
      }
      res.status(400).json({ error: "The photo could not be read. Please try again." });
    });
  },
  async (req: Request, res: Response) => {
    const sessionToken = req.body?.sessionToken;
    if (typeof sessionToken !== "string" || !sessionToken) {
      res.status(400).json({ error: "sessionToken required" });
      return;
    }
    if (!req.file) { res.status(400).json({ error: "photo file is required" }); return; }
    try {
      const refusal = await postingRefusal(req.conferenceId, sessionToken);
      if (refusal) { res.status(403).json({ error: refusal }); return; }
      if (isRateLimited(`post-photo:${sessionToken}`, 40, 10 * 60_000)) {
        res.status(429).json({ error: "Too many photo uploads. Please try again later." });
        return;
      }
      const mime = detectMimeFromMagicBytes(req.file.buffer);
      if (!mime) { res.status(400).json({ error: "File content does not match a supported image format" }); return; }
      const stored = await storeImage(req.file.buffer, mime, req.log);
      if ("error" in stored) { res.status(stored.status).json({ error: stored.error }); return; }
      const id = randomUUID();
      await pool.query(
        `INSERT INTO community_post_photos (id, conference_id, session_token, object_path) VALUES ($1, $2, $3, $4)`,
        [id, req.conferenceId, sessionToken, stored.objectPath],
      );
      res.status(201).json({ id, objectPath: stored.objectPath });
      void removeAbandonedPostPhotos(req.conferenceId, req.log)
        .catch((err) => req.log.error({ err }, "abandoned post photo cleanup failed"));
    } catch (err) {
      req.log.error({ err }, "post photo upload error");
      res.status(500).json({ error: "Upload failed" });
    }
  },
);

// Upload image through server → GCS, register in DB, return photo
// (app versions before 2.3.0; newer ones use /community/post-photos + /community/posts)
router.post("/photos/upload", upload.single("photo"), async (req: Request, res: Response) => {
  const { uploaderName, caption, sessionToken } = req.body as {
    uploaderName?: string;
    caption?: string;
    sessionToken?: string;
  };

  req.log.info({
    hasFile: !!req.file,
    fileSize: req.file?.size,
    fileMime: req.file?.mimetype,
    bodyKeys: Object.keys(req.body ?? {}),
    hasUploaderName: !!uploaderName,
    hasSessionToken: !!sessionToken,
    contentType: req.headers["content-type"]?.slice(0, 80),
  }, "photos/upload debug");

  if (!req.file && !uploaderName && !sessionToken) {
    res.status(400).json({ error: "Request body was empty or not multipart — check Content-Type header", contentType: req.headers["content-type"]?.slice(0, 80) ?? "missing" });
    return;
  }
  if (!req.file || !uploaderName || !sessionToken) {
    res.status(400).json({ error: "photo file, uploaderName, and sessionToken are required", missing: { file: !req.file, uploaderName: !uploaderName, sessionToken: !sessionToken } });
    return;
  }
  const cleanName = uploaderName.trim().slice(0, 50);
  if (!cleanName) {
    res.status(400).json({ error: "uploaderName must contain at least one non-space character" });
    return;
  }

  // Verify the session token was issued by this server for this conference
  const sessionCheck = await pool.query(
    `SELECT 1 FROM congress_sessions WHERE session_token = $1 AND conference_id = $2 LIMIT 1`,
    [sessionToken, req.conferenceId]
  );
  if (sessionCheck.rows.length === 0) {
    res.status(403).json({ error: "Invalid session token" });
    return;
  }
  const profileCheck = await pool.query(
    `SELECT restricted FROM community_profiles WHERE conference_id = $1 AND session_token = $2`,
    [req.conferenceId, sessionToken],
  );
  if (profileCheck.rows[0]?.restricted) {
    res.status(403).json({ error: "Community posting is restricted" });
    return;
  }
  if (isRateLimited(`photo-upload:${sessionToken}`, 10, 10 * 60_000)) {
    res.status(429).json({ error: "Too many photo uploads. Please try again later." });
    return;
  }

  const detectedMime = detectMimeFromMagicBytes(req.file.buffer);
  if (!detectedMime) {
    res.status(400).json({ error: "File content does not match a supported image format" });
    return;
  }

  try {
    const stored = await storeImage(req.file.buffer, detectedMime, req.log);
    if ("error" in stored) {
      res.status(stored.status).json({ error: stored.error });
      return;
    }
    const { objectPath } = stored;

    const id = Date.now().toString() + Math.random().toString(36).slice(2, 7);
    const deleteToken = randomUUID();
    const cleanCaption = (caption ?? "").trim().slice(0, 200);
    await pool.query(
      `INSERT INTO community_profiles (conference_id, session_token, name)
       VALUES ($1, $2, $3)
       ON CONFLICT (conference_id, session_token) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()`,
      [req.conferenceId, sessionToken, cleanName],
    );

    const extMap: Record<string, string> = {
      "image/png": "png", "image/gif": "gif", "image/webp": "webp",
      "image/heic": "heic", "image/heif": "heif",
    };
    const ext = extMap[detectedMime] ?? "jpg";
    const driveFileName = `${new Date().toISOString().replace(/[:.]/g, "-")}_${cleanName.replace(/\s+/g, "_")}.${ext}`;

    // Mirror to Google Drive before storing the record so drive_file_id is
    // captured in the INSERT and is available immediately if the user deletes.
    // Capped at 5 s so a slow Drive response does not block the upload.
    let driveFileId: string | null = null;
    try {
      const driveResult = await withTimeout(
        uploadPhotoToDrive(req.file.buffer, detectedMime, driveFileName, cleanName, cleanCaption),
        5000
      );
      driveFileId = driveResult?.fileId ?? null;
    } catch (err) {
      req.log.error({ err }, "photo Drive mirror failed");
    }

    await pool.query(
      `INSERT INTO congress_photos (id, object_path, uploader_name, uploader_device_id, caption, drive_file_id, delete_token, conference_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, objectPath, cleanName, sessionToken, cleanCaption, driveFileId, deleteToken, req.conferenceId]
    );

    const row = {
      id,
      object_path: objectPath,
      uploader_name: cleanName,
      uploader_device_id: sessionToken,
      caption: cleanCaption,
      likes: "0",
      liked_by_me: false,
      created_at: new Date().toISOString(),
    };

    res.status(201).json({ ...photoToJSON(row), deleteToken });
  } catch (err) {
    req.log.error({ err }, "photo upload error");
    res.status(500).json({ error: "Upload failed" });
  }
});

router.get("/photos", async (req: Request, res: Response) => {
  const sessionToken = req.query.sessionToken as string | undefined;
  try {
    // Validate the session token if provided (unknown tokens get no likedByMe data)
    let validatedToken: string | undefined;
    if (sessionToken) {
      const check = await pool.query(
        `SELECT 1 FROM congress_sessions WHERE session_token = $1 AND conference_id = $2 LIMIT 1`,
        [sessionToken, req.conferenceId]
      );
      if (check.rows.length > 0) validatedToken = sessionToken;
    }
    const result = await pool.query(
      `SELECT
         p.*,
         COUNT(l.device_id) AS likes,
         EXISTS(
           SELECT 1 FROM congress_photo_likes
           WHERE photo_id = p.id AND device_id = $1
         ) AS liked_by_me
       FROM congress_photos p
       LEFT JOIN congress_photo_likes l ON l.photo_id = p.id
       WHERE p.conference_id = $2 AND p.hidden = false
       GROUP BY p.id
       ORDER BY p.created_at DESC`,
      [validatedToken ?? "", req.conferenceId]
    );
    res.json({ photos: result.rows.map((r) => photoToJSON(r, validatedToken)) });
  } catch (err) {
    req.log.error({ err }, "photo list error");
    res.status(500).json({ error: "Failed to fetch photos" });
  }
});

router.post("/photos/:id/like", async (req: Request, res: Response) => {
  const { sessionToken } = req.body as { sessionToken?: string };
  if (!sessionToken) {
    res.status(400).json({ error: "sessionToken required" });
    return;
  }
  try {
    // Validate the session token was issued by this server for this conference
    const sessionCheck = await pool.query(
      `SELECT 1 FROM congress_sessions WHERE session_token = $1 AND conference_id = $2 LIMIT 1`,
      [sessionToken, req.conferenceId]
    );
    if (sessionCheck.rows.length === 0) {
      res.status(403).json({ error: "Invalid session token" });
      return;
    }
    // Per attendee, not per network (everyone at the venue shares one address);
    // same limit as likes on posts without photos.
    if (isRateLimited(`like:${req.conferenceId}:${sessionToken}`, 60, 600_000)) {
      res.status(429).json({ error: "Too many like requests. Please slow down." });
      return;
    }
    const profileCheck = await pool.query(
      `SELECT restricted FROM community_profiles WHERE conference_id = $1 AND session_token = $2`,
      [req.conferenceId, sessionToken],
    );
    if (profileCheck.rows[0]?.restricted) {
      res.status(403).json({ error: "Community posting is restricted" });
      return;
    }
    // Verify the photo belongs to this conference before mutating likes
    const photoCheck = await pool.query(
      `SELECT 1 FROM congress_photos p WHERE p.id = $1 AND p.conference_id = $2 AND p.hidden = false`,
      [req.params.id, req.conferenceId]
    );
    if (photoCheck.rows.length === 0) {
      res.status(404).json({ error: "Photo not found" });
      return;
    }
    const existing = await pool.query(
      `SELECT 1 FROM congress_photo_likes WHERE photo_id = $1 AND device_id = $2`,
      [req.params.id, sessionToken]
    );
    if (existing.rows.length > 0) {
      await pool.query(
        `DELETE FROM congress_photo_likes WHERE photo_id = $1 AND device_id = $2`,
        [req.params.id, sessionToken]
      );
    } else {
      await pool.query(
        `INSERT INTO congress_photo_likes (photo_id, device_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [req.params.id, sessionToken]
      );
    }
    const result = await pool.query(
      `SELECT p.*, COUNT(l.device_id) AS likes,
         EXISTS(SELECT 1 FROM congress_photo_likes WHERE photo_id = p.id AND device_id = $1) AS liked_by_me
       FROM congress_photos p
       LEFT JOIN congress_photo_likes l ON l.photo_id = p.id
       WHERE p.id = $2 AND p.conference_id = $3 AND p.hidden = false
       GROUP BY p.id`,
      [sessionToken, req.params.id, req.conferenceId]
    );
    if (result.rows.length === 0) { res.status(404).json({ error: "Photo not found" }); return; }
    res.json(photoToJSON(result.rows[0], sessionToken));
  } catch (err) {
    req.log.error({ err }, "photo like error");
    res.status(500).json({ error: "Failed to toggle like" });
  }
});

// A post's other photos (community_post_photos) go with it by foreign key; this
// returns their files so they can be removed from storage too.
const EXTRA_PATHS_SQL = `ARRAY(SELECT e.object_path FROM community_post_photos e WHERE e.photo_id = congress_photos.id) AS extra_paths`;

async function removeStoredFiles(objectPath: string | null, driveFileId: string | null, log: Request["log"]) {
  // Delete the GCS object synchronously (bounded timeout) so the file is
  // revoked as close to the DB delete as possible.
  if (objectPath) {
    try {
      await withTimeout(objectStorageService.deleteObjectEntity(objectPath), 8000);
    } catch (err) {
      log.error({ err }, "photo delete: GCS object delete failed");
    }
  }
  // Delete the Google Drive mirror if we have its ID (non-blocking)
  if (driveFileId) {
    deleteDriveFile(driveFileId)
      .catch((err) => log.error({ err }, "photo delete: Drive delete failed"));
  }
}

router.delete("/photos/:id", async (req: Request, res: Response) => {
  const photoId = String(req.params.id);

  // Requests that carry an x-admin-pin header are treated as admin deletes and
  // go through the same lockout + constant-time check as other admin routes.
  if (req.headers["x-admin-pin"] !== undefined) {
    const auth = checkAdminPin(clientIp(req), req.headers["x-admin-pin"]);
    if (!auth.ok) {
      sendAdminFailure(res, auth, 403);
      return;
    }
    try {
      const result = await pool.query(
        `DELETE FROM congress_photos WHERE id = $1 AND conference_id = $2 RETURNING id, object_path, drive_file_id, ${EXTRA_PATHS_SQL}`,
        [photoId, req.conferenceId]
      );
      if (result.rows.length === 0) {
        res.status(404).json({ error: "Photo not found" }); return;
      }
      const { object_path, drive_file_id, extra_paths } = result.rows[0];
      await removeStoredFiles(object_path, drive_file_id, req.log);
      for (const path of extra_paths ?? []) await removeStoredFiles(path, null, req.log);
      res.json({ success: true });
    } catch (err) {
      req.log.error({ err }, "photo delete error");
      res.status(500).json({ error: "Failed to delete photo" });
    }
    return;
  }

  // The uploader proves ownership with the delete token saved on the phone, or
  // (app 2.3.0+) with the community session that shared the post.
  const { deleteToken, sessionToken } = (req.body ?? {}) as { deleteToken?: unknown; sessionToken?: unknown };
  const byToken = typeof deleteToken === "string" && deleteToken ? deleteToken : null;
  const bySession = typeof sessionToken === "string" && sessionToken ? sessionToken : null;
  if (!byToken && !bySession) { res.status(400).json({ error: "deleteToken required" }); return; }
  try {
    const result = await pool.query(
      `DELETE FROM congress_photos WHERE id = $1 AND conference_id = $3
         AND (delete_token = $2::text OR uploader_device_id = $4::text)
       RETURNING id, object_path, drive_file_id, ${EXTRA_PATHS_SQL}`,
      [photoId, byToken, req.conferenceId, bySession]
    );
    if (result.rows.length === 0) {
      res.status(403).json({ error: "Photo not found or no permission" }); return;
    }

    const { object_path, drive_file_id, extra_paths } = result.rows[0];
    await removeStoredFiles(object_path, drive_file_id, req.log);
    for (const path of extra_paths ?? []) await removeStoredFiles(path, null, req.log);

    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "photo delete error");
    res.status(500).json({ error: "Failed to delete photo" });
  }
});

router.get("/photos/admin", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res, 403)) return;
  try {
    const result = await pool.query(
      `SELECT p.id, p.object_path, p.uploader_name, p.title, p.caption, p.hidden, p.created_at,
              ARRAY(SELECT e.object_path FROM community_post_photos e WHERE e.photo_id = p.id ORDER BY e.position) AS extra_paths,
              COUNT(l.photo_id)::int AS likes
       FROM congress_photos p
       LEFT JOIN congress_photo_likes l ON l.photo_id = p.id
       WHERE p.conference_id = $1
       GROUP BY p.id
       ORDER BY p.created_at DESC`,
      [req.conferenceId]
    );
    res.json({ photos: result.rows.map((r) => ({ ...photoToJSON(r), objectPaths: [r.object_path, ...r.extra_paths] })) });
  } catch (err) {
    req.log.error({ err }, "photo list error");
    res.status(500).json({ error: "Failed to fetch photos" });
  }
});

router.get("/storage/objects/*path", async (req: Request, res: Response) => {
  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join("/") : raw;
    const objectPath = `/objects/${wildcardPath}`;
    const isAdmin = hasAdminAccess(req);

    // Served only if the database says it's meant to be seen: a visible
    // community photo of this conference (moderators may inspect hidden ones),
    // or a conference logo / speaker headshot pointing at exactly this file.
    const conferenceId = req.objectConferenceId === undefined ? req.conferenceId : req.objectConferenceId;
    const servable = await findServableObject(pool, objectPath, conferenceId, isAdmin);
    if (!servable) {
      res.status(404).json({ error: "Object not found" });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
    const response = await objectStorageService.downloadObject(objectFile);
    res.status(response.status);
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === "content-type") {
        const ct = value.toLowerCase().split(";")[0].trim();
        const safeType = ALLOWED_MIME_TYPES.has(ct) ? ct : "application/octet-stream";
        res.setHeader("Content-Type", safeType);
        if (!ALLOWED_MIME_TYPES.has(ct)) {
          res.setHeader("Content-Disposition", "attachment");
        }
      } else {
        res.setHeader(key, value);
      }
    });
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) { res.status(404).json({ error: "Object not found" }); return; }
    res.status(500).json({ error: "Failed to serve object" });
  }
});

export default router;
