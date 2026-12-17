/*
 * Photo copy script (scripts/copy-photos-to-r2.mjs): it must never replace a
 * file already in the target bucket, even one that appears between its check
 * and its write. Uses an in-memory stand-in for R2 that implements
 * If-None-Match: * the way R2 documents it (atomic; 412 PreconditionFailed).
 * No network, no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { copyOne } = await import(pathToFileURL(path.resolve(here, "../../scripts/copy-photos-to-r2.mjs")).href);

const md5 = (b) => createHash("md5").update(b).digest("hex");

/** Minimal R2 stand-in: HeadObject, PutObject (honors IfNoneMatch "*"), records every call. */
function fakeBucket() {
  const objects = new Map();
  const calls = [];
  let beforePut = null; // hook to simulate another writer right before our write lands
  const client = {
    async send(cmd) {
      const name = cmd.constructor.name;
      const input = cmd.input;
      calls.push({ name, input });
      if (name === "HeadObjectCommand") {
        const o = objects.get(input.Key);
        if (!o) throw Object.assign(new Error("NotFound"), { name: "NotFound", $metadata: { httpStatusCode: 404 } });
        return { ContentLength: o.bytes.length, ETag: `"${md5(o.bytes)}"` };
      }
      if (name === "PutObjectCommand") {
        if (beforePut) { const hook = beforePut; beforePut = null; hook(); }
        if (input.IfNoneMatch === "*" && objects.has(input.Key)) {
          throw Object.assign(new Error("At least one of the pre-conditions you specified did not hold"), {
            name: "PreconditionFailed", $metadata: { httpStatusCode: 412 },
          });
        }
        objects.set(input.Key, { bytes: Buffer.from(input.Body), contentType: input.ContentType });
        return {};
      }
      throw new Error(`unexpected ${name}`);
    },
  };
  return { client, objects, calls, onBeforePut: (fn) => { beforePut = fn; } };
}

const source = (rel, bytes, contentType = "image/jpeg") => ({
  rel, size: bytes.length, md5hex: md5(bytes), contentType,
  read: async () => ({ bytes, contentType }),
});

test("a missing photo is copied, with the 'only if it doesn't exist' condition", async () => {
  const r2 = fakeBucket();
  const bytes = Buffer.from("photo-one");
  assert.equal(await copyOne(r2.client, "b", "uploads/1", source("uploads/1", bytes)), "copied");
  assert.deepEqual(r2.objects.get("uploads/1").bytes, bytes);
  assert.equal(r2.objects.get("uploads/1").contentType, "image/jpeg");
  const puts = r2.calls.filter((c) => c.name === "PutObjectCommand");
  assert.equal(puts.length, 1);
  assert.equal(puts[0].input.IfNoneMatch, "*", "every write is conditional");
});

test("the same photo already in R2 is skipped; a different one is left alone", async () => {
  const r2 = fakeBucket();
  r2.objects.set("uploads/same", { bytes: Buffer.from("same") });
  r2.objects.set("uploads/diff", { bytes: Buffer.from("theirs") });
  assert.equal(await copyOne(r2.client, "b", "uploads/same", source("uploads/same", Buffer.from("same"))), "skipped");
  assert.equal(await copyOne(r2.client, "b", "uploads/diff", source("uploads/diff", Buffer.from("ours!!"))), "conflict");
  assert.equal(r2.calls.filter((c) => c.name === "PutObjectCommand").length, 0, "no write attempted");
  assert.equal(r2.objects.get("uploads/diff").bytes.toString(), "theirs");
});

test("RACE: a different photo appears between the check and the write: R2 refuses our write and theirs is kept", async () => {
  const r2 = fakeBucket();
  r2.onBeforePut(() => r2.objects.set("uploads/race", { bytes: Buffer.from("uploaded-through-new-server") }));
  const result = await copyOne(r2.client, "b", "uploads/race", source("uploads/race", Buffer.from("old-replit-copy")));
  assert.equal(result, "conflict", "reported, not overwritten");
  assert.equal(r2.objects.get("uploads/race").bytes.toString(), "uploaded-through-new-server", "the newer photo survives");
  const puts = r2.calls.filter((c) => c.name === "PutObjectCommand");
  assert.equal(puts.length, 1);
  assert.equal(puts[0].input.IfNoneMatch, "*");
});

test("RACE: the same photo appears in between (e.g. a second copy run): counted as already there", async () => {
  const r2 = fakeBucket();
  const bytes = Buffer.from("identical");
  r2.onBeforePut(() => r2.objects.set("uploads/twice", { bytes }));
  assert.equal(await copyOne(r2.client, "b", "uploads/twice", source("uploads/twice", bytes)), "skipped");
});

test("other errors from R2 are not swallowed", async () => {
  const client = {
    async send(cmd) {
      if (cmd.constructor.name === "HeadObjectCommand") throw Object.assign(new Error("NotFound"), { name: "NotFound", $metadata: { httpStatusCode: 404 } });
      throw Object.assign(new Error("AccessDenied"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } });
    },
  };
  await assert.rejects(copyOne(client, "b", "uploads/x", source("uploads/x", Buffer.from("x"))), /AccessDenied/);
});
