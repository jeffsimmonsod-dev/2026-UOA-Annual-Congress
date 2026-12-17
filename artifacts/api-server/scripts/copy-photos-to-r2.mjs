#!/usr/bin/env node
/*
 * Copy uploaded photos and images from Replit Object Storage to Cloudflare R2,
 * keeping the same stored paths (/objects/uploads/<id>), then verify.
 *
 *   node artifacts/api-server/scripts/copy-photos-to-r2.mjs           # DRY RUN: lists, copies nothing
 *   node artifacts/api-server/scripts/copy-photos-to-r2.mjs --go      # copy what's missing, then verify
 *   node artifacts/api-server/scripts/copy-photos-to-r2.mjs --verify  # only compare
 *
 * Where to run it: in the Replit workspace Shell (Replit's storage can only be
 * reached from inside Replit), from the repo folder. Run by Jarf or Gerald at
 * switch time (docs/MIGRATION_OFF_REPLIT.md, "Copy the photos").
 *
 * Settings (read from the environment; the R2 secret is ASKED for, hidden, if
 * it isn't set, and is never printed):
 *   S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_KEY_PREFIX (optional)
 *   PRIVATE_OBJECT_DIR is already set by Replit.
 *
 * Safety:
 * - Replit's storage is only READ. Nothing there is changed or deleted.
 * - Nothing in R2 is ever deleted or overwritten: a file already in R2 with
 *   the same size and fingerprint is skipped; one that differs is reported and
 *   left alone. Every write also carries "If-None-Match: *", so R2 itself
 *   refuses it if a file appeared at that path after the check (e.g. a photo
 *   uploaded through the new server at that moment); that is then reported
 *   like any other existing file.
 * - Safe to run again: it only copies what is still missing (e.g. a final
 *   top-up right before the switch).
 *
 * For testing only: PHOTO_SOURCE=s3 reads from another S3 bucket instead of
 * Replit (SOURCE_S3_ENDPOINT, SOURCE_S3_BUCKET, SOURCE_S3_ACCESS_KEY_ID,
 * SOURCE_S3_SECRET_ACCESS_KEY, SOURCE_S3_KEY_PREFIX).
 */

import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { HeadObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const MODE = process.argv.includes("--go") ? "copy" : process.argv.includes("--verify") ? "verify" : "dry-run";

function prefixOf(raw) {
  const t = (raw ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (t.split("/").some((p) => p === "." || p === "..")) throw new Error("A key prefix may not contain . or .. parts.");
  return t ? `${t}/` : "";
}

async function askHidden(question) {
  if (!process.stdin.isTTY) throw new Error(`${question}: not set, and there is no terminal to ask in.`);
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); }; // hide typing
  const value = await new Promise((resolve) => rl.question(`${question}: `, resolve));
  rl.close();
  process.stdout.write("\n");
  return value.trim();
}

function s3Client({ endpoint, accessKeyId, secretAccessKey, region }) {
  return new S3Client({
    region: region || "auto",
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

const etagHex = (etag) => (etag ?? "").replace(/"/g, "").toLowerCase();

/** Size and md5 of an object in the target bucket, or null if it isn't there. */
export async function headTarget(target, bucket, key) {
  try {
    const h = await target.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { size: Number(h.ContentLength), md5hex: etagHex(h.ETag).includes("-") ? null : etagHex(h.ETag) };
  } catch (err) {
    if (err?.name === "NotFound" || err?.$metadata?.httpStatusCode === 404) return null;
    throw err;
  }
}

/** Same file? Size must match; md5 too when both sides know it. */
export const sameFile = (src, dst) => Boolean(dst) && dst.size === src.size && (!src.md5hex || !dst.md5hex || src.md5hex === dst.md5hex);

const preconditionFailed = (err) => err?.name === "PreconditionFailed" || err?.$metadata?.httpStatusCode === 412;

/**
 * Copies one source file to `key` unless something is already there.
 * Returns "skipped" (same file already there), "conflict" (a different file
 * is there; left alone) or "copied". Never overwrites: the write is
 * conditional (If-None-Match: *), so a file that appears between the check
 * and the write makes R2 refuse the write (412) instead of replacing it.
 */
export async function copyOne(target, bucket, key, file) {
  const existing = await headTarget(target, bucket, key);
  if (sameFile(file, existing)) return "skipped";
  if (existing) return "conflict";
  const { bytes, contentType } = await file.read();
  const md5 = createHash("md5").update(bytes).digest("hex");
  if (file.md5hex && md5 !== file.md5hex) throw new Error(`Read of ${file.rel} came back damaged (fingerprint mismatch). Nothing more copied; run again.`);
  try {
    await target.send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: bytes, ContentLength: bytes.length,
      ContentType: contentType || file.contentType || "application/octet-stream",
      IfNoneMatch: "*",
    }));
  } catch (err) {
    if (!preconditionFailed(err)) throw err;
    // Someone else wrote this path after our check. Keep theirs; say whether it's the same file.
    return sameFile(file, await headTarget(target, bucket, key)) ? "skipped" : "conflict";
  }
  return "copied";
}

/** Lists source files under uploads/ as { rel, size, md5hex|null, contentType|null, read() }. */
async function openSource() {
  if ((process.env.PHOTO_SOURCE ?? "replit") === "s3") {
    const bucket = process.env.SOURCE_S3_BUCKET;
    const prefix = prefixOf(process.env.SOURCE_S3_KEY_PREFIX);
    const client = s3Client({
      endpoint: process.env.SOURCE_S3_ENDPOINT,
      accessKeyId: process.env.SOURCE_S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.SOURCE_S3_SECRET_ACCESS_KEY,
    });
    const files = [];
    let token;
    do {
      const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `${prefix}uploads/`, ContinuationToken: token }));
      for (const o of page.Contents ?? []) {
        files.push({
          rel: o.Key.slice(prefix.length),
          size: Number(o.Size),
          md5hex: etagHex(o.ETag).includes("-") ? null : etagHex(o.ETag),
          contentType: null,
          read: async () => {
            const r = await client.send(new GetObjectCommand({ Bucket: bucket, Key: o.Key }));
            return { bytes: Buffer.from(await r.Body.transformToByteArray()), contentType: r.ContentType };
          },
        });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return { label: `test bucket ${bucket}`, files };
  }

  // Replit Object Storage through Replit's local sidecar (same setup as src/lib/objectStorage.ts).
  const dir = process.env.PRIVATE_OBJECT_DIR;
  if (!dir) throw new Error("PRIVATE_OBJECT_DIR is not set. Run this in the Replit workspace Shell.");
  const parts = (dir.startsWith("/") ? dir : `/${dir}`).split("/");
  const bucketName = parts[1];
  const dirInBucket = prefixOf(parts.slice(2).join("/"));
  const { Storage } = await import("@google-cloud/storage");
  const SIDECAR = "http://127.0.0.1:1106";
  const storage = new Storage({
    credentials: {
      audience: "replit",
      subject_token_type: "access_token",
      token_url: `${SIDECAR}/token`,
      type: "external_account",
      credential_source: { url: `${SIDECAR}/credential`, format: { type: "json", subject_token_field_name: "access_token" } },
      universe_domain: "googleapis.com",
    },
    projectId: "",
  });
  const [gcsFiles] = await storage.bucket(bucketName).getFiles({ prefix: `${dirInBucket}uploads/` });
  return {
    label: "Replit Object Storage",
    files: gcsFiles
      .filter((f) => !f.name.endsWith("/"))
      .map((f) => ({
        rel: f.name.slice(dirInBucket.length),
        size: Number(f.metadata.size),
        md5hex: f.metadata.md5Hash ? Buffer.from(f.metadata.md5Hash, "base64").toString("hex") : null,
        contentType: f.metadata.contentType ?? null,
        read: async () => {
          const [bytes] = await f.download();
          return { bytes, contentType: f.metadata.contentType };
        },
      })),
  };
}

async function main() {
  const missing = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID"].filter((n) => !(process.env[n] ?? "").trim());
  if (missing.length) throw new Error(`Set these first: ${missing.join(", ")} (see docs/MIGRATION_OFF_REPLIT.md).`);
  const secret = (process.env.S3_SECRET_ACCESS_KEY ?? "").trim() || (await askHidden("R2 secret access key (hidden)"));
  const bucket = process.env.S3_BUCKET.trim();
  const tPrefix = prefixOf(process.env.S3_KEY_PREFIX);
  const target = s3Client({ endpoint: process.env.S3_ENDPOINT.trim(), accessKeyId: process.env.S3_ACCESS_KEY_ID.trim(), secretAccessKey: secret });

  const source = await openSource();
  const totalBytes = source.files.reduce((n, f) => n + f.size, 0);
  console.log(`From: ${source.label} (read only)  ->  To: R2 bucket ${bucket}`);
  console.log(`Files under uploads/: ${source.files.length} (${(totalBytes / 1048576).toFixed(1)} MB)`);

  const head = (key) => headTarget(target, bucket, key);
  const same = sameFile;

  let copied = 0, skipped = 0, conflicts = 0, toCopy = 0;
  if (MODE !== "verify") {
    for (const f of source.files) {
      const key = `${tPrefix}${f.rel}`;
      if (MODE === "dry-run") {
        const existing = await head(key);
        if (same(f, existing)) skipped++;
        else if (existing) { conflicts++; console.log(`CONFLICT  ${f.rel}: already in R2 with different content; left alone`); }
        else toCopy++;
        continue;
      }
      const result = await copyOne(target, bucket, key, f);
      if (result === "skipped") skipped++;
      else if (result === "conflict") { conflicts++; console.log(`CONFLICT  ${f.rel}: already in R2 with different content; left alone`); }
      else {
        copied++;
        if (copied % 50 === 0) console.log(`  ...${copied} copied`);
      }
    }
  }
  if (MODE === "dry-run") {
    console.log(`\nDRY RUN: nothing copied. Would copy ${toCopy}; already in R2: ${skipped}; conflicts: ${conflicts}.`);
    console.log("To copy for real, run again with --go.");
    return conflicts ? 1 : 0;
  }
  if (MODE === "copy") console.log(`Copied ${copied}; already there: ${skipped}; conflicts: ${conflicts}.`);

  // Verify every source file is in R2 with the same size and fingerprint.
  let bad = 0;
  for (const f of source.files) {
    const dst = await head(`${tPrefix}${f.rel}`);
    if (!same(f, dst)) { bad++; console.log(`FAIL  ${f.rel} is ${dst ? "different" : "missing"} in R2`); }
  }
  if (bad === 0) console.log(`\nRESULT: ALL ${source.files.length} FILES MATCH in R2 (same paths, sizes and fingerprints).`);
  else if (conflicts) console.log(`\nRESULT: ${bad} FILE(S) DIFFER. ${conflicts} file(s) already in R2 differ from Replit's copy; this script never overwrites them. Ask Gerald which copy is right before going on.`);
  else console.log(`\nRESULT: ${bad} FILE(S) MISSING. Run again with --go, then --verify.`);
  return bad || conflicts ? 1 : 0;
}

// Run only when started as a program (the tests import copyOne instead).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (err) => {
    console.error(`Stopped: ${err.message}`);
    process.exit(1);
  });
}
