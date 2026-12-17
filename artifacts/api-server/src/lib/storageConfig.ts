/*
 * Which photo/image storage the server uses, chosen by settings (env vars).
 *
 * - OBJECT_STORAGE_PROVIDER unset or "replit": Replit Object Storage through
 *   the Replit sidecar, exactly as before (lib/objectStorage.ts). Nothing new
 *   needs to be set on Replit.
 * - OBJECT_STORAGE_PROVIDER=s3: any S3-compatible bucket, here Cloudflare R2
 *   (lib/s3ObjectStorage.ts). The bucket stays private; the server keeps
 *   serving images through /api/storage/objects/... as today.
 *
 * This file only reads settings; it never logs or returns their values
 * (except the non-secret region, endpoint host check and prefix shape).
 */

export type StorageProvider = "replit" | "s3";

export interface S3Settings {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Optional folder inside the bucket, normalized to "" or "something/". */
  keyPrefix: string;
}

export class StorageConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageConfigError";
  }
}

export const REQUIRED_S3_SETTINGS = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const;

export function storageProviderFromEnv(env: NodeJS.ProcessEnv = process.env): StorageProvider {
  const raw = (env["OBJECT_STORAGE_PROVIDER"] ?? "").trim().toLowerCase();
  if (raw === "" || raw === "replit") return "replit";
  if (raw === "s3") return "s3";
  throw new StorageConfigError(`OBJECT_STORAGE_PROVIDER must be "replit" or "s3" (or unset for Replit).`);
}

/** "" stays ""; "a/b" and "/a/b/" become "a/b/". Refuses ".." segments. */
export function normalizeKeyPrefix(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return "";
  if (trimmed.split("/").some((part) => part === "" || part === "." || part === "..")) {
    throw new StorageConfigError("S3_KEY_PREFIX must be a plain folder name like uploads-2027 (no empty, . or .. parts).");
  }
  return `${trimmed}/`;
}

/**
 * Reads the S3 settings. Throws a StorageConfigError that names the missing
 * settings (never their values).
 */
export function s3SettingsFromEnv(env: NodeJS.ProcessEnv = process.env): S3Settings {
  const missing = REQUIRED_S3_SETTINGS.filter((name) => !(env[name] ?? "").trim());
  if (missing.length) {
    throw new StorageConfigError(
      `OBJECT_STORAGE_PROVIDER=s3 needs these settings, which are not set: ${missing.join(", ")}.`,
    );
  }
  const endpoint = env["S3_ENDPOINT"]!.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new StorageConfigError("S3_ENDPOINT must be a full address starting with https:// (for R2: https://<account-id>.r2.cloudflarestorage.com).");
  }
  const localTest = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if (parsed.protocol !== "https:" && !localTest) {
    throw new StorageConfigError("S3_ENDPOINT must start with https:// (plain http is allowed only for a local test server).");
  }
  if (parsed.pathname !== "/" && parsed.pathname !== "") {
    throw new StorageConfigError("S3_ENDPOINT must be just the address, without the bucket name or a path after it.");
  }
  return {
    endpoint: parsed.origin,
    region: (env["S3_REGION"] ?? "").trim() || "auto",
    bucket: env["S3_BUCKET"]!.trim(),
    accessKeyId: env["S3_ACCESS_KEY_ID"]!.trim(),
    secretAccessKey: env["S3_SECRET_ACCESS_KEY"]!.trim(),
    keyPrefix: normalizeKeyPrefix(env["S3_KEY_PREFIX"]),
  };
}

/**
 * Called once at startup (index.ts) so a missing setting stops the server
 * with a clear message instead of failing on the first photo upload.
 */
export function validateStorageConfig(env: NodeJS.ProcessEnv = process.env): StorageProvider {
  const provider = storageProviderFromEnv(env);
  if (provider === "s3") s3SettingsFromEnv(env);
  return provider;
}

/*
 * Google Drive photo copies. Decided by Jarf on Dec 16, 2026: no Drive copies
 * on the new server. DRIVE_MIRROR unset or "replit" keeps today's behavior
 * (copy each community photo through Replit's Google Drive connector);
 * DRIVE_MIRROR=off turns the copies off (photos stay in storage only).
 */
export type DriveMirror = "replit" | "off";

export function driveMirrorFromEnv(env: NodeJS.ProcessEnv = process.env): DriveMirror {
  const raw = (env["DRIVE_MIRROR"] ?? "").trim().toLowerCase();
  if (raw === "" || raw === "replit") return "replit";
  if (raw === "off") return "off";
  throw new StorageConfigError(`DRIVE_MIRROR must be "replit" or "off" (or unset for Replit).`);
}
