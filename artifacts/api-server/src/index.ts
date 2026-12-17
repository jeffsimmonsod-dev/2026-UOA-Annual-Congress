import app from "./app";
import { logger } from "./lib/logger";
import { logAdminPinStatus } from "./lib/adminAuth";
import { driveMirrorFromEnv, validateStorageConfig } from "./lib/storageConfig";
import { trustProxyHopsFromEnv } from "./lib/proxyTrust";
import { adminDashboardSettings } from "./lib/adminDashboardStatic";

// Stop at startup with the names of any missing storage settings (never values).
const storageProvider = validateStorageConfig();
const driveMirror = driveMirrorFromEnv();

const adminPin = process.env["ADMIN_PIN"];
if (!adminPin) {
  const message =
    "ADMIN_PIN environment variable is not set. " +
    "All admin-protected routes will reject every request until this is configured.";
  if (process.env["NODE_ENV"] === "production") {
    throw new Error(message);
  }
  logger.warn(message);
}

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

logAdminPinStatus();

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  // Settings that differ between hosts, names and choices only (never values of secrets).
  logger.info(
    { port, storageProvider, driveMirror, trustProxyHops: trustProxyHopsFromEnv(), adminDashboard: adminDashboardSettings().enabled },
    "Server listening",
  );
});
