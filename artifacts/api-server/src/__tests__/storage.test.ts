import { test } from "node:test";
import assert from "node:assert/strict";
import {
  StorageConfigError,
  driveMirrorFromEnv,
  normalizeKeyPrefix,
  s3SettingsFromEnv,
  storageProviderFromEnv,
  validateStorageConfig,
} from "../lib/storageConfig";
import { S3ObjectStorage } from "../lib/s3ObjectStorage";
import { ObjectStorageService } from "../lib/objectStorage";
import { getObjectStorage, resetObjectStorageForTests } from "../lib/storageProvider";

// Fake values for tests only (no real account behind them).
const FAKE = {
  OBJECT_STORAGE_PROVIDER: "s3",
  S3_ENDPOINT: "https://example-account.r2.cloudflarestorage.com",
  S3_BUCKET: "test-bucket",
  S3_ACCESS_KEY_ID: "test-key-id-value",
  S3_SECRET_ACCESS_KEY: "test-secret-value-should-never-appear",
};

test("no setting means Replit storage (Replit unchanged)", () => {
  assert.equal(storageProviderFromEnv({}), "replit");
  assert.equal(storageProviderFromEnv({ OBJECT_STORAGE_PROVIDER: "" }), "replit");
  assert.equal(storageProviderFromEnv({ OBJECT_STORAGE_PROVIDER: "replit" }), "replit");
  assert.equal(storageProviderFromEnv({ OBJECT_STORAGE_PROVIDER: " S3 " }), "s3");
  assert.throws(() => storageProviderFromEnv({ OBJECT_STORAGE_PROVIDER: "gcs" }), StorageConfigError);
  assert.equal(validateStorageConfig({}), "replit", "Replit needs no S3 settings");

  const saved = process.env["OBJECT_STORAGE_PROVIDER"];
  delete process.env["OBJECT_STORAGE_PROVIDER"];
  resetObjectStorageForTests();
  assert.ok(getObjectStorage() instanceof ObjectStorageService, "routes get the existing Replit class");
  if (saved !== undefined) process.env["OBJECT_STORAGE_PROVIDER"] = saved;
  resetObjectStorageForTests();
});

test("missing S3 settings: the error names the settings, never a value", () => {
  try {
    validateStorageConfig({ OBJECT_STORAGE_PROVIDER: "s3", S3_SECRET_ACCESS_KEY: FAKE.S3_SECRET_ACCESS_KEY });
    assert.fail("should throw");
  } catch (err) {
    assert.ok(err instanceof StorageConfigError);
    const msg = (err as Error).message;
    assert.match(msg, /S3_ENDPOINT/);
    assert.match(msg, /S3_BUCKET/);
    assert.match(msg, /S3_ACCESS_KEY_ID/);
    assert.doesNotMatch(msg, /S3_SECRET_ACCESS_KEY/, "that one is set");
    assert.ok(!msg.includes(FAKE.S3_SECRET_ACCESS_KEY), "never echoes a value");
  }
  for (const bad of ["http://example.com", "https://example.com/test-bucket", "not a url"]) {
    assert.throws(() => s3SettingsFromEnv({ ...FAKE, S3_ENDPOINT: bad }), (e: Error) => e instanceof StorageConfigError && !e.message.includes(FAKE.S3_SECRET_ACCESS_KEY));
  }
  assert.equal(s3SettingsFromEnv({ ...FAKE, S3_ENDPOINT: "http://127.0.0.1:9000" }).endpoint, "http://127.0.0.1:9000", "local test server allowed");
  const s = s3SettingsFromEnv(FAKE);
  assert.equal(s.region, "auto", "R2's region default");
  assert.equal(s.keyPrefix, "");
});

test("key prefix is a plain folder", () => {
  assert.equal(normalizeKeyPrefix(undefined), "");
  assert.equal(normalizeKeyPrefix("/congress/"), "congress/");
  assert.equal(normalizeKeyPrefix("a/b"), "a/b/");
  assert.throws(() => normalizeKeyPrefix("a/../b"), StorageConfigError);
  assert.throws(() => normalizeKeyPrefix("a//b"), StorageConfigError);
});

test("S3 backend keeps the stored /objects/... paths", async () => {
  for (const prefix of ["", "congress"]) {
    const store = new S3ObjectStorage(s3SettingsFromEnv({ ...FAKE, S3_KEY_PREFIX: prefix }));
    const url = await store.getObjectEntityUploadURL();
    const u = new URL(url);
    assert.equal(u.origin, FAKE.S3_ENDPOINT);
    assert.match(u.pathname, new RegExp(`^/test-bucket/${prefix ? prefix + "/" : ""}uploads/[0-9a-f-]{36}$`));
    assert.ok(!url.includes(FAKE.S3_SECRET_ACCESS_KEY), "signed URL never contains the secret");
    assert.ok(!u.searchParams.has("x-amz-checksum-crc32"), "no checksum signed into the upload URL");
    // Both ways the routes call it: photos.ts strips the query, conferences.ts passes the full URL.
    const stripped = `${u.protocol}//${u.host}${u.pathname}`;
    const path = store.normalizeObjectEntityPath(stripped);
    assert.match(path, /^\/objects\/uploads\/[0-9a-f-]{36}$/);
    assert.equal(store.normalizeObjectEntityPath(url), path);
    assert.equal(store.keyForObjectPath(path), `${prefix ? prefix + "/" : ""}${path.slice("/objects/".length)}`);
  }
  const store = new S3ObjectStorage(s3SettingsFromEnv(FAKE));
  // Same contract as Replit: anything that isn't our upload URL is not turned into /objects/...
  assert.equal(store.normalizeObjectEntityPath("/objects/uploads/abc"), "/objects/uploads/abc");
  assert.equal(store.normalizeObjectEntityPath("https://evil.example.com/test-bucket/uploads/x"), "https://evil.example.com/test-bucket/uploads/x");
  assert.equal(store.normalizeObjectEntityPath(`${FAKE.S3_ENDPOINT}/other-bucket/uploads/x`), "/other-bucket/uploads/x");
  // URLs resolve ".." before we see them, so climbing out of the bucket lands outside it.
  assert.ok(!store.normalizeObjectEntityPath(`${FAKE.S3_ENDPOINT}/test-bucket/../other/uploads/x`).startsWith("/objects/"));
  for (const bad of ["/objects/", "/objects/../x", "/objects/a//b", "/storage/x", "objects/x"]) {
    assert.equal(store.keyForObjectPath(bad), null, bad);
  }
  await assert.rejects(store.getObjectEntityFile("/objects/../secret"), { name: "ObjectNotFoundError" });
  await store.deleteObjectEntity("/not-ours"); // no request, no error
});

test("Drive copies: unset keeps Replit's behavior, off turns them off", () => {
  assert.equal(driveMirrorFromEnv({}), "replit");
  assert.equal(driveMirrorFromEnv({ DRIVE_MIRROR: "OFF" }), "off");
  assert.throws(() => driveMirrorFromEnv({ DRIVE_MIRROR: "service-account" }), StorageConfigError);
});
