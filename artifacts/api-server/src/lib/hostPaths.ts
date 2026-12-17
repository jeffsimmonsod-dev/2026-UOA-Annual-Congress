import path from "path";
import { fileURLToPath } from "url";

/*
 * Folders the server reads files from, found the same way on Replit and on
 * any other host. Replit's absolute paths stay first, so Replit is unchanged.
 */

/** Folder of the running server file (dist/ after the build). */
export function serverDir(): string {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
}

const REPLIT_ASSET_DIRS = [
  "/home/runner/workspace/artifacts/conference-app/events/uoa-2026/assets",
  "/home/runner/workspace/artifacts/conference-app/assets/images",
];

/**
 * Where the admin map-calibration images live, in the order they are tried:
 * MAP_ASSETS_DIR (optional setting), Replit's paths, then the same folders
 * relative to the repo (from the working folder and from the server file).
 */
export function mapAssetDirs(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd(), fromDir = serverDir()): string[] {
  const rel = ["artifacts/conference-app/events/uoa-2026/assets", "artifacts/conference-app/assets/images"];
  const dirs = [
    ...(env["MAP_ASSETS_DIR"]?.trim() ? [path.resolve(env["MAP_ASSETS_DIR"]!.trim())] : []),
    ...REPLIT_ASSET_DIRS,
    ...rel.map((r) => path.resolve(cwd, r)),
    // dist/index.mjs sits in artifacts/api-server/dist, so the repo root is ../../..
    ...rel.map((r) => path.resolve(fromDir, "../../..", r)),
  ];
  return [...new Set(dirs)];
}

/**
 * Safe join: the file must stay inside `dir` (the callers pass fixed names,
 * this is belt and braces).
 */
export function insideDir(dir: string, relativePath: string): string | null {
  const abs = path.resolve(dir, relativePath);
  return abs === dir || abs.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep) ? abs : null;
}

/** Default built admin dashboard folder, next to the API in the repo. */
export function defaultAdminDashboardDir(fromDir = serverDir()): string {
  return path.resolve(fromDir, "../../admin-dashboard/dist/public");
}
