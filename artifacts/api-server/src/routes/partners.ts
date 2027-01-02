import { Router, type Request, type Response } from "express";
import { pool } from "../lib/db";
import { clientIp, requireAdmin } from "../lib/adminAuth";
import { ensureExhibitorTables } from "../lib/exhibitorAuth";
import { ensurePartnerTables, findListing, groupPartners, type BoothRow, type ExhibitorRow, type SponsorRow } from "../lib/partnerReport";
import { SlidingWindowLimiter, envInt } from "../lib/rateLimit";
import { scheduleFor } from "../lib/retentionSchedule";

/*
 * Sponsor and exhibitor report: anonymous counting from the app, and the
 * dashboard's report (counts only). See lib/partnerReport.ts.
 */
const router = Router();

// The app sends nothing about the attendee, so this can only be per network. High
// enough for a whole venue; it stops a script from running the numbers up.
const trackLimiter = new SlidingWindowLimiter(envInt("LISTING_COUNTS_PER_IP_PER_10_MIN", 6000), 10 * 60_000);
setInterval(() => trackLimiter.prune(), 5 * 60_000).unref();

let ensured: Promise<void> | null = null;
function ensureTables(): Promise<void> {
  ensured ??= ensurePartnerTables(pool).catch((err) => { ensured = null; throw err; });
  return ensured;
}

async function sponsorRows(conferenceId: number): Promise<SponsorRow[]> {
  return (await pool.query(`SELECT external_id AS id, name, tier FROM conference_sponsors WHERE conference_id = $1 ORDER BY id`, [conferenceId])).rows;
}
async function boothRows(conferenceId: number): Promise<BoothRow[]> {
  return (await pool.query(`SELECT id, company, booth_number AS "boothNumber" FROM congress_booths WHERE conference_id = $1 ORDER BY id`, [conferenceId])).rows;
}

// POST /api/partners/count { event: "view" | "link", sponsorId } or { event, company, booth }.
// Always a quiet 204 for anything well formed: the app never waits for or shows this.
router.post("/partners/count", async (req: Request, res: Response) => {
  const { event, sponsorId, company, booth } = req.body ?? {};
  if ((event !== "view" && event !== "link") || (typeof sponsorId !== "string" && typeof company !== "string")) {
    res.status(400).json({ error: "event and a listing are required" }); return;
  }
  if (!trackLimiter.tryHit(`${req.conferenceId}:${clientIp(req)}`)) { res.status(429).json({ error: "Too many requests" }); return; }
  try {
    await ensureTables();
    const [sponsors, booths] = typeof sponsorId === "string"
      ? [await sponsorRows(req.conferenceId), []] : [[], await boothRows(req.conferenceId)];
    const key = findListing({ sponsorId, company, booth }, sponsors, booths);
    if (key) {
      await pool.query(
        `INSERT INTO conference_partner_stats (conference_id, record_key, metric, day, count)
         VALUES ($1, $2, $3, (NOW() AT TIME ZONE 'America/Denver')::date, 1)
         ON CONFLICT (conference_id, record_key, metric, day) DO UPDATE SET count = conference_partner_stats.count + 1`,
        [req.conferenceId, key, event]);
    }
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "listing count error");
    res.status(500).json({ error: "Server error" });
  }
});

function dayParam(value: unknown): string | null | undefined {
  if (value === undefined || value === "") return null;
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value) ? value : undefined;
}

// GET /api/partners/report?from=YYYY-MM-DD&to=YYYY-MM-DD (both optional, Mountain Time days, inclusive)
router.get("/partners/report", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const from = dayParam(req.query["from"]);
  const to = dayParam(req.query["to"]);
  if (from === undefined || to === undefined || (from && to && from > to)) {
    res.status(400).json({ error: "Choose a valid start and end date" }); return;
  }
  const c = req.conferenceId;
  try {
    await ensureTables();
    await ensureExhibitorTables();
    const inRange = (day: string) => `($2::date IS NULL OR ${day} >= $2::date) AND ($3::date IS NULL OR ${day} <= $3::date)`;
    const visitDay = "(v.visited_at AT TIME ZONE current_setting('TimeZone') AT TIME ZONE 'America/Denver')::date"; // stored without a zone
    const leadDay = "(l.scanned_at AT TIME ZONE 'America/Denver')::date";
    const [sponsors, booths, exhibitors, links, stats, visits, leads, people, conference, cleanup] = await Promise.all([
      sponsorRows(c),
      boothRows(c),
      pool.query(`SELECT id, company_name AS name, booth_id AS "boothId" FROM conference_exhibitors WHERE conference_id = $1 ORDER BY id`, [c]),
      pool.query(`SELECT record_key AS key, joined_to AS "joinedTo" FROM conference_partner_links WHERE conference_id = $1`, [c]),
      pool.query(`SELECT record_key AS key, metric, SUM(count)::int AS n FROM conference_partner_stats WHERE conference_id = $1 AND ${inRange("day")} GROUP BY 1, 2`, [c, from, to]),
      pool.query(`SELECT v.booth_id AS id, COUNT(*)::int AS n FROM congress_booth_visits v JOIN congress_booths b ON b.id = v.booth_id
                  WHERE b.conference_id = $1 AND v.attendee_id IS NOT NULL AND ${inRange(visitDay)} GROUP BY 1`, [c, from, to]),
      pool.query(`SELECT l.exhibitor_id AS id, COUNT(*)::int AS n FROM conference_exhibitor_leads l WHERE l.conference_id = $1 AND ${inRange(leadDay)} GROUP BY 1`, [c, from, to]),
      pool.query(`SELECT COUNT(DISTINCT v.attendee_id)::int AS n FROM congress_booth_visits v JOIN congress_booths b ON b.id = v.booth_id
                  WHERE b.conference_id = $1 AND v.attendee_id IS NOT NULL AND ${inRange(visitDay)}`, [c, from, to]),
      pool.query(`SELECT name, dates FROM conferences WHERE id = $1`, [c]),
      // After the scheduled cleanup the leads are gone: "0" would be untrue.
      pool.query(`SELECT to_regclass('conference_retention_runs') IS NOT NULL AS has`).then(async ({ rows }) => rows[0].has
        ? (await pool.query(`SELECT MAX(ran_at) AS at FROM conference_retention_runs WHERE conference_id = $1 AND rule_id IN ('exhibitor_leads_deleted', 'exhibitor_accounts_deleted')`, [c])).rows[0].at : null),
    ]);
    const leadsDeletedAt: Date | null = leads.rows.length ? null : cleanup;
    const statOf = new Map(stats.rows.map((r) => [`${r.key}|${r.metric}`, r.n as number]));
    const visitsOf = new Map(visits.rows.map((r) => [`booth:${r.id}`, r.n as number]));
    const leadsOf = new Map(leads.rows.map((r) => [`exhibitor:${r.id}`, r.n as number]));
    const partners = groupPartners(sponsors, booths, exhibitors.rows as ExhibitorRow[], links.rows).map((group) => {
      const sum = (of: (key: string) => number | undefined) => group.records.reduce((n, record) => n + (of(record.key) ?? 0), 0);
      const has = (kind: string) => group.records.some((record) => record.kind === kind);
      return {
        ...group,
        listingViews: sum((key) => statOf.get(`${key}|view`)),
        linkTaps: sum((key) => statOf.get(`${key}|link`)),
        // null = does not apply to this company (no booth / no lead scanning account).
        passportScans: has("booth") ? sum((key) => visitsOf.get(key)) : null,
        leads: has("exhibitor") && !leadsDeletedAt ? sum((key) => leadsOf.get(key)) : null,
      };
    });
    const total = (key: "listingViews" | "linkTaps" | "passportScans" | "leads") => partners.reduce((n, p) => n + (p[key] ?? 0), 0);
    const schedule = scheduleFor(c);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      conference: conference.rows[0] ?? null,
      from, to,
      partners,
      totals: {
        companies: partners.length, listingViews: total("listingViews"), linkTaps: total("linkTaps"),
        passportScans: total("passportScans"), attendeesInExhibitHall: people.rows[0].n,
        leads: leadsDeletedAt ? null : total("leads"),
      },
      leadsDeletedAt,
      leadsDeleteOn: schedule?.rules.exhibitor_leads_deleted ?? null,
    });
  } catch (err) {
    req.log.error({ err }, "partner report error");
    res.status(500).json({ error: "Server error" });
  }
});

// PUT /api/partners/join { record, joinTo }: joinTo = another record, the record
// itself (keep separate), or null (back to automatic).
router.put("/partners/join", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const { record, joinTo } = req.body ?? {};
  const isKey = (v: unknown): v is string => typeof v === "string" && /^(sponsor|booth|exhibitor):.{1,200}$/.test(v);
  if (!isKey(record) || (joinTo !== null && !isKey(joinTo))) { res.status(400).json({ error: "Choose a company to join" }); return; }
  try {
    await ensureTables();
    if (joinTo === null) await pool.query("DELETE FROM conference_partner_links WHERE conference_id = $1 AND record_key = $2", [req.conferenceId, record]);
    else {
      await pool.query(
        `INSERT INTO conference_partner_links (conference_id, record_key, joined_to) VALUES ($1, $2, $3)
         ON CONFLICT (conference_id, record_key) DO UPDATE SET joined_to = EXCLUDED.joined_to`, [req.conferenceId, record, joinTo]);
    }
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "partner join error");
    res.status(500).json({ error: "Server error" });
  }
});

ensureTables().catch(() => {});

export default router;
