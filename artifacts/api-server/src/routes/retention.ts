import { Router, type Request, type Response } from "express";
import { checkAdminPin, clientIp, requireAdmin, safeEqual, sendAdminFailure } from "../lib/adminAuth";
import {
  isRuleId,
  retentionEnabled,
  retentionOverview,
  runDueRetention,
  runRule,
  setPaused,
  startRetentionScheduler,
  wakeRetentionScheduler,
  QuietRetentionScheduler,
  nextRuleTimeAfter,
  retentionSchedulerNextCheck,
  RULES,
} from "../lib/retention";
import { scheduleFor } from "../lib/retentionSchedule";

/*
 * Admin "Data cleanup" (Release 2 spec section 9): preview, schedule status,
 * pause/resume (all rules or one), optional manual run (type CLEAR + admin
 * PIN), plus a protected "check now" endpoint. The built-in quiet timer is
 * what runs the schedule.
 */
const router = Router();

startRetentionScheduler();

// GET /api/retention -> schedule, status, preview counts and past runs (counts only).
router.get("/retention", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  try {
    res.json(await retentionOverview(req.conferenceId));
  } catch (err) {
    req.log.error({ err }, "retention overview error");
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/retention/pause|resume { ruleId? }  (no ruleId = the whole schedule)
for (const [path, paused] of [["/retention/pause", true], ["/retention/resume", false]] as const) {
  router.post(path, async (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const ruleId = req.body?.ruleId ?? null;
    if (ruleId !== null && !isRuleId(ruleId)) {
      res.status(400).json({ error: "Unknown cleanup rule" });
      return;
    }
    if (!scheduleFor(req.conferenceId)) {
      res.status(404).json({ error: "This event has no cleanup schedule" });
      return;
    }
    try {
      await setPaused(req.conferenceId, ruleId, paused);
      wakeRetentionScheduler(); // a resumed rule whose date passed runs within minutes
      res.json(await retentionOverview(req.conferenceId));
    } catch (err) {
      req.log.error({ err }, "retention pause error");
      res.status(500).json({ error: "Server error" });
    }
  });
}

// POST /api/retention/run { ruleId, confirm: "CLEAR", pin } -> manual run of a rule whose date has come.
router.post("/retention/run", async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  // The PIN is typed again on the confirmation screen (counts toward the PIN lockout).
  const pinCheck = checkAdminPin(clientIp(req), req.body?.pin);
  if (!pinCheck.ok) {
    sendAdminFailure(res, pinCheck);
    return;
  }
  const ruleId = req.body?.ruleId;
  if (!isRuleId(ruleId)) {
    res.status(400).json({ error: "Unknown cleanup rule" });
    return;
  }
  if (req.body?.confirm !== "CLEAR") {
    res.status(400).json({ error: "Type CLEAR to confirm" });
    return;
  }
  if (!retentionEnabled()) {
    res.status(503).json({ error: "Data cleanup is switched off on this server (RETENTION_TOOL_ENABLED=false)" });
    return;
  }
  const schedule = scheduleFor(req.conferenceId);
  if (!schedule) {
    res.status(404).json({ error: "This event has no cleanup schedule" });
    return;
  }
  if (Date.now() < Date.parse(schedule.rules[ruleId])) {
    res.status(409).json({ error: "This rule's date has not come yet" });
    return;
  }
  try {
    const counts = await runRule(req.conferenceId, ruleId, "manual");
    wakeRetentionScheduler();
    res.json({ ran: true, counts, overview: await retentionOverview(req.conferenceId) });
  } catch (err) {
    req.log.error({ err }, "retention manual run error");
    res.status(500).json({ error: "Cleanup failed; nothing was changed" });
  }
});

// POST /api/retention/run-scheduled -> runs every due, unpaused rule once (all events).
// Normally not needed: on the always-on Render server the built-in quiet timer
// (startRetentionScheduler) is the scheduler (Jarf, Dec 16, 2026; no outside
// scheduler). Kept for a manual check with the admin PIN, or header
// x-cron-secret: $PUSH_CRON_SECRET. Safe to call often.
router.post("/retention/run-scheduled", async (req: Request, res: Response) => {
  const secret = process.env.PUSH_CRON_SECRET;
  const supplied = req.headers["x-cron-secret"];
  if (!(secret && secret.length >= 24 && typeof supplied === "string" && safeEqual(supplied, secret))) {
    if (typeof supplied === "string" && secret) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!requireAdmin(req, res)) return;
  }
  try {
    const ran = await runDueRetention();
    res.json({ success: true, enabled: retentionEnabled(), ran: ran.map((r) => ({ conferenceId: r.conferenceId, ruleId: r.ruleId, counts: r.counts })) });
  } catch (err) {
    req.log.error({ err }, "retention run-scheduled error");
    res.status(500).json({ success: false, error: "Scheduled cleanup failed" });
  }
});

// Re-exported for the DB tests (test clock and the date-cutoff test).
export { runDueRetention, runRule, RULES, QuietRetentionScheduler, nextRuleTimeAfter, retentionSchedulerNextCheck };
export default router;
