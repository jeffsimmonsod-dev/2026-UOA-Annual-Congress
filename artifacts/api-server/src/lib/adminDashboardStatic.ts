import fs from "fs";
import path from "path";
import express, { type Express, type Request, type Response } from "express";
import { defaultAdminDashboardDir } from "./hostPaths";

/*
 * Serves the built admin dashboard at /admin-dashboard/ from this same server.
 *
 * On Replit, Replit's router serves the dashboard separately, so this is OFF
 * by default and Replit is unchanged. On Render there is one service, so
 * render.yaml sets SERVE_ADMIN_DASHBOARD=true.
 *
 * - SERVE_ADMIN_DASHBOARD=true  turns it on.
 * - ADMIN_DASHBOARD_DIR         optional; default artifacts/admin-dashboard/dist/public
 *                               (built with BASE_PATH=/admin-dashboard/).
 * Only paths under /admin-dashboard are touched, so /api/* is never shadowed.
 * Any deep link (/admin-dashboard/conference/1) gets index.html, like Replit's
 * "rewrite /* to /index.html".
 */

export const ADMIN_DASHBOARD_MOUNT = "/admin-dashboard";

export class AdminDashboardConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminDashboardConfigError";
  }
}

export function adminDashboardSettings(env: NodeJS.ProcessEnv = process.env): { enabled: false } | { enabled: true; dir: string } {
  const raw = (env["SERVE_ADMIN_DASHBOARD"] ?? "").trim().toLowerCase();
  if (raw === "" || raw === "false") return { enabled: false };
  if (raw !== "true") throw new AdminDashboardConfigError(`SERVE_ADMIN_DASHBOARD must be "true" or "false" (unset means false).`);
  const dir = path.resolve(env["ADMIN_DASHBOARD_DIR"]?.trim() || defaultAdminDashboardDir());
  return { enabled: true, dir };
}

/** Installs the dashboard routes if switched on. Returns whether it did. */
export function installAdminDashboard(app: Express, env: NodeJS.ProcessEnv = process.env): boolean {
  const settings = adminDashboardSettings(env);
  if (!settings.enabled) return false;
  const indexFile = path.join(settings.dir, "index.html");
  if (!fs.existsSync(indexFile)) {
    throw new AdminDashboardConfigError(
      `SERVE_ADMIN_DASHBOARD=true but the built dashboard was not found at ${indexFile}. ` +
        "Build it with BASE_PATH=/admin-dashboard/ (see render.yaml) or set ADMIN_DASHBOARD_DIR.",
    );
  }

  const sendIndex = (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(indexFile);
  };

  // "/admin-dashboard" -> "/admin-dashboard/" (Express matches both by default,
  // so only redirect the exact path without the slash).
  app.get(ADMIN_DASHBOARD_MOUNT, (req, res, next) => {
    if (req.path !== ADMIN_DASHBOARD_MOUNT) return next();
    const q = req.originalUrl.indexOf("?");
    res.redirect(301, `${ADMIN_DASHBOARD_MOUNT}/${q >= 0 ? req.originalUrl.slice(q) : ""}`);
  });
  app.use(
    ADMIN_DASHBOARD_MOUNT,
    express.static(settings.dir, {
      index: false, // index.html goes through sendIndex (no-cache)
      fallthrough: true,
      setHeaders(res, filePath) {
        // Vite gives built files content-hashed names under assets/: safe to cache.
        if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        else res.setHeader("Cache-Control", "no-cache");
      },
    }),
  );
  // Deep links: anything else under /admin-dashboard/ that isn't a file.
  // A missing file with an extension (a stale asset) is a real 404, not the app.
  app.get(`${ADMIN_DASHBOARD_MOUNT}/{*rest}`, (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (/\.[a-z0-9]{1,8}$/i.test(req.path)) {
      res.status(404).send("Not found");
      return;
    }
    sendIndex(req, res);
  });
  return true;
}
