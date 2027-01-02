import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import compression from "compression";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { corsOptions } from "./lib/cors";
import { trustProxyHopsFromEnv } from "./lib/proxyTrust";
import { installAdminDashboard } from "./lib/adminDashboardStatic";
import { installJsonParsers } from "./lib/bodyParsers";
import { objectRequestConference } from "./lib/storageObjectAccess";
import { redactPresenterLink } from "./lib/sessionQuestions";

const app: Express = express();
// Proxy hops to trust for the visitor's address: 1 on Replit (unset), set per
// host with TRUST_PROXY_HOPS (lib/proxyTrust.ts).
app.set("trust proxy", trustProxyHopsFromEnv());
app.use(compression());

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: redactPresenterLink(req.url?.split("?")[0]),
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// Built admin dashboard at /admin-dashboard/ when SERVE_ADMIN_DASHBOARD=true
// (Render). Off on Replit, whose router serves it. Installed before the
// conference-header check below, which only concerns the API.
installAdminDashboard(app);

// Only our own web origins may call the API from a browser. Native apps send
// no Origin header and are unaffected.
app.use(cors(corsOptions()));
installJsonParsers(app);
app.use(express.urlencoded({ extended: true }));

// Paths that do not use the conference header middleware's standard requirement:
// - /api/healthz: infrastructure health check
// - /api/conferences: creating/listing conferences (no tenant yet)
// - /api/conferences/*: fetching config for a specific conference (bootstrap)
// - /api/admin/qr-codes: browser-facing HTML admin page (PIN-protected, no custom headers)
// - /api/push/run-scheduled: cron entry point, processes every conference
// - /api/retention/run-scheduled: cron entry point for the data cleanup schedule, every conference
// - /api/present/*: a course's private presenter page, opened in a browser; the link names the course
// - /api/storage/objects/*: image clients may pass the conference via query instead
const CONFERENCE_EXEMPT = [
  /^\/api\/healthz$/,
  /^\/api\/livez$/,
  /^\/api\/conferences(\/|$)/,
  /^\/api\/admin\/qr-codes/,
  /^\/api\/admin\/verify$/,
  /^\/api\/admin\/client-address$/,
  /^\/api\/push\/run-scheduled$/,
  /^\/api\/retention\/run-scheduled$/,
  /^\/api\/storage\/objects\//,
  /^\/api\/storage\/uploads\//,
  /^\/api\/present\//,
];

function parsePositiveConferenceId(value: unknown): number | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (typeof candidate !== "string" || !/^[1-9]\d*$/.test(candidate.trim())) return null;
  const parsed = Number(candidate);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

app.use((req: Request, res: Response, next: NextFunction) => {
  const isPhotoObjectPath = /^\/api\/storage\/objects\//.test(req.path);
  const raw = req.headers["x-conference-id"];
  const headerConferenceId = parsePositiveConferenceId(raw);

  if (isPhotoObjectPath) {
    // Optional here: logos and speaker headshots are public and are shown with
    // plain image links (KNOWN_ISSUES #26). Community photos still need it.
    const resolved = objectRequestConference(raw, req.query.conferenceId);
    if (!resolved.ok) {
      res.status(400).json({
        error: "X-Conference-Id header or conferenceId query parameter must be a positive integer",
      });
      return;
    }
    req.objectConferenceId = resolved.conferenceId;
    // No conference has id 0, so nothing conference-scoped matches without one.
    req.conferenceId = resolved.conferenceId ?? 0;
    return next();
  }

  const isValid = headerConferenceId !== null;

  if (CONFERENCE_EXEMPT.some((re) => re.test(req.path))) {
    req.conferenceId = isValid ? headerConferenceId : 1;
    return next();
  }

  if (!isValid) {
    res.status(400).json({
      error: "X-Conference-Id header is required and must be a positive integer",
    });
    return;
  }

  req.conferenceId = headerConferenceId;
  next();
});

app.use("/api", router);

export default app;
