import express, { type Express } from "express";

/*
 * JSON body parsing for the whole API.
 *
 * Express's default JSON limit is 100 KB. A registration-list upload sends the
 * whole file (up to 5,000 people, about 1-2 MB) in ONE request so it can be
 * saved in one transaction (Release 2 spec 3.8), so only those routes get a
 * larger limit. Everything else keeps the default. The import routes are
 * admin-PIN protected.
 */
export const LARGE_JSON_PATHS = ["/api/registrants/import"];
export const LARGE_JSON_LIMIT = "3mb";

export function installJsonParsers(app: Express): void {
  // Must run before the default parser: once a body is parsed, the default
  // parser skips the request.
  app.use(LARGE_JSON_PATHS, express.json({ limit: LARGE_JSON_LIMIT }));
  app.use(express.json());
}
