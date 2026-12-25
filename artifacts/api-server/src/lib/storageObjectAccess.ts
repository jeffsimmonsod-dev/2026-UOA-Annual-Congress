/*
 * Which stored files GET /api/storage/objects/* may serve (docs/KNOWN_ISSUES.md #26).
 *
 * A file is served only when the database says it is meant to be seen:
 *   1. a community photo (congress_photos.object_path) of the requested
 *      conference, visible, or hidden only for moderators, including the
 *      extra photos of a multi-photo post (community_post_photos); or
 *   2. a conference logo (conferences.logo_url) or speaker headshot
 *      (conference_speakers.photo_url) that points at exactly this file.
 * Any other key in the bucket (old uploads, files of a deleted photo, a
 * guessed name) is "not found", as before.
 *
 * Logos and headshots are public: /api/conferences/* already returns their
 * addresses to anyone. The admin dashboard shows the logo with a plain
 * <img src="/api/storage/objects/...">, which cannot send X-Conference-Id, so
 * for these two kinds the conference is optional; when one is given, only
 * that conference's logo or speakers match. Community photos still need the
 * conference.
 */

export type ServableKind = "photo" | "conference-logo" | "speaker-photo";

type Queryable = {
  query(text: string, values: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
};

const OBJECTS_PREFIX = "/objects/";
const SERVING_PREFIX = "/api/storage";

/**
 * A stored logo/headshot address -> the "/objects/..." path it serves, or null
 * when it isn't one of our stored files (an outside image link, empty, ...).
 * Accepts what the dashboard saves ("/api/storage/objects/uploads/<id>"), the
 * same with a host in front ("https://<any host>/api/storage/objects/..."),
 * and the bare "/objects/..." form; a query string or #fragment is ignored.
 */
export function objectPathFromStoredUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let path = value.trim();
  if (!path) return null;
  const absolute = /^https?:\/\/[^/?#]+(\/[^?#]*)?/i.exec(path);
  path = absolute ? (absolute[1] ?? "") : path.split(/[?#]/, 1)[0];
  if (path.startsWith(`${SERVING_PREFIX}${OBJECTS_PREFIX}`)) path = path.slice(SERVING_PREFIX.length);
  if (!path.startsWith(OBJECTS_PREFIX) || path.length === OBJECTS_PREFIX.length) return null;
  if (path.split("/").some((segment) => segment === "." || segment === "..")) return null;
  return path;
}

function isGiven(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(isGiven);
  return typeof value === "string" ? value.trim() !== "" : value !== undefined && value !== null;
}

function positiveId(value: unknown): number | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (typeof candidate !== "string" || !/^[1-9]\d*$/.test(candidate.trim())) return null;
  const parsed = Number(candidate);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * Conference for a /api/storage/objects/* request: the X-Conference-Id header,
 * else the conferenceId query parameter. Neither given -> null (only public
 * logos and headshots can match). Given but not a positive whole number ->
 * invalid (400, as before).
 */
export function objectRequestConference(
  header: unknown,
  query: unknown,
): { ok: true; conferenceId: number | null } | { ok: false } {
  const fromHeader = positiveId(header);
  if (fromHeader !== null) return { ok: true, conferenceId: fromHeader };
  const fromQuery = positiveId(query);
  if (fromQuery !== null) return { ok: true, conferenceId: fromQuery };
  if (isGiven(header) || isGiven(query)) return { ok: false };
  return { ok: true, conferenceId: null };
}

function isMissingTable(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "42P01";
}

/** Why this object may be served, or null (respond "not found"). */
export async function findServableObject(
  db: Queryable,
  objectPath: string,
  conferenceId: number | null,
  isAdmin: boolean,
): Promise<ServableKind | null> {
  if (!objectPath.startsWith(OBJECTS_PREFIX)) return null;

  if (conferenceId !== null) {
    const photo = await db.query(
      `SELECT 1 FROM congress_photos
       WHERE object_path = $1 AND conference_id = $2 AND ($3::boolean OR hidden = false)
       LIMIT 1`,
      [objectPath, conferenceId, isAdmin],
    );
    if (photo.rows.length > 0) return "photo";
    // The 2nd, 3rd... photo of a post: visible exactly when the post is. A photo
    // uploaded for a post that was never shared matches nothing.
    try {
      const extra = await db.query(
        `SELECT 1 FROM community_post_photos e
         JOIN congress_photos p ON p.id = e.photo_id AND p.conference_id = e.conference_id
         WHERE e.object_path = $1 AND e.conference_id = $2 AND ($3::boolean OR p.hidden = false)
         LIMIT 1`,
        [objectPath, conferenceId, isAdmin],
      );
      if (extra.rows.length > 0) return "photo";
    } catch (error) {
      // Created at server start (lib/communityFeedTables.ts).
      if (!isMissingTable(error)) throw error;
    }
  }

  // strpos is a plain substring test (no LIKE wildcards); the exact match is
  // checked below after normalizing each stored address.
  const candidates: Array<{ kind: ServableKind; url: unknown }> = [];
  const logos = await db.query(
    `SELECT logo_url AS url FROM conferences
     WHERE logo_url IS NOT NULL AND strpos(logo_url, $1) > 0 AND ($2::int IS NULL OR id = $2)
     LIMIT 50`,
    [objectPath, conferenceId],
  );
  for (const row of logos.rows) candidates.push({ kind: "conference-logo", url: row.url });
  try {
    const speakers = await db.query(
      `SELECT photo_url AS url FROM conference_speakers
       WHERE photo_url IS NOT NULL AND strpos(photo_url, $1) > 0 AND ($2::int IS NULL OR conference_id = $2)
       LIMIT 50`,
      [objectPath, conferenceId],
    );
    for (const row of speakers.rows) candidates.push({ kind: "speaker-photo", url: row.url });
  } catch (error) {
    // conference_speakers is created on first use of the conferences routes.
    if (!isMissingTable(error)) throw error;
  }
  return candidates.find((candidate) => objectPathFromStoredUrl(candidate.url) === objectPath)?.kind ?? null;
}
