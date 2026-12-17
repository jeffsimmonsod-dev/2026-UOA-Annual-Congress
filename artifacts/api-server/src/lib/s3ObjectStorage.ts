import { randomUUID } from "crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ObjectNotFoundError } from "./objectStorage";
import type { S3Settings } from "./storageConfig";

/*
 * Photo and image storage on any S3-compatible bucket (Cloudflare R2 for the
 * UOA app), used when OBJECT_STORAGE_PROVIDER=s3.
 *
 * It offers the same five methods the routes already use on Replit's
 * ObjectStorageService, and it produces and reads the SAME stored paths:
 *   /objects/uploads/<uuid>   <->   bucket key  <S3_KEY_PREFIX>uploads/<uuid>
 * so paths already in the database (congress_photos.object_path, speaker
 * photo_url, conference logo_url as /api/storage/objects/...) keep working
 * after a copy, and old phones need no change.
 *
 * The bucket stays private. The server uploads with a short-lived signed URL
 * (as on Replit) and serves files itself through /api/storage/objects/...
 */

/** What getObjectEntityFile returns: the bucket key of an existing object. */
export interface S3ObjectHandle {
  readonly key: string;
}

const UPLOAD_URL_TTL_SEC = 900; // same 15 minutes as the Replit signed URLs

export class S3ObjectStorage {
  private readonly client: S3Client;

  constructor(private readonly settings: S3Settings, client?: S3Client) {
    this.client =
      client ??
      new S3Client({
        region: settings.region,
        endpoint: settings.endpoint,
        // Path-style addresses (https://<endpoint>/<bucket>/<key>) so stored
        // paths can be read back from an upload URL without guessing.
        forcePathStyle: true,
        credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
        // Only add checksums when S3 requires them: a checksum signed into an
        // upload URL would make the plain PUT the routes send fail on R2.
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      });
  }

  /** "/objects/uploads/x" -> "<prefix>uploads/x". Null if it is not a safe /objects/ path. */
  keyForObjectPath(objectPath: string): string | null {
    if (!objectPath.startsWith("/objects/")) return null;
    const entityId = objectPath.slice("/objects/".length);
    const parts = entityId.split("/");
    if (!entityId || parts.some((p) => p === "" || p === "." || p === "..")) return null;
    return `${this.settings.keyPrefix}${entityId}`;
  }

  /** Signed URL for one PUT of a new upload, valid 15 minutes. */
  async getObjectEntityUploadURL(): Promise<string> {
    const key = `${this.settings.keyPrefix}uploads/${randomUUID()}`;
    return getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.settings.bucket, Key: key }), {
      expiresIn: UPLOAD_URL_TTL_SEC,
    });
  }

  /**
   * Turns an upload URL from getObjectEntityUploadURL (with or without its
   * query string) into the stored path "/objects/uploads/<uuid>". Anything
   * else is returned unchanged, like the Replit version, so callers can refuse
   * it (they check that the result starts with /objects/).
   */
  normalizeObjectEntityPath(rawPath: string): string {
    let url: URL;
    try {
      url = new URL(rawPath);
    } catch {
      return rawPath;
    }
    if (url.origin !== this.settings.endpoint) return rawPath;
    const bucketDir = `/${encodeURIComponent(this.settings.bucket)}/`;
    if (!url.pathname.startsWith(bucketDir)) return url.pathname;
    let key: string;
    try {
      key = decodeURIComponent(url.pathname.slice(bucketDir.length));
    } catch {
      return url.pathname;
    }
    if (!key.startsWith(this.settings.keyPrefix)) return url.pathname;
    const entityId = key.slice(this.settings.keyPrefix.length);
    const objectPath = `/objects/${entityId}`;
    return this.keyForObjectPath(objectPath) ? objectPath : url.pathname;
  }

  async getObjectEntityFile(objectPath: string): Promise<S3ObjectHandle> {
    const key = this.keyForObjectPath(objectPath);
    if (!key) throw new ObjectNotFoundError();
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.settings.bucket, Key: key }));
    } catch (err) {
      if (isNotFound(err)) throw new ObjectNotFoundError();
      throw err;
    }
    return { key };
  }

  /** Same response shape as the Replit version: type, private cache, length, body stream. */
  async downloadObject(handle: S3ObjectHandle, cacheTtlSec: number = 3600): Promise<Response> {
    let out;
    try {
      out = await this.client.send(new GetObjectCommand({ Bucket: this.settings.bucket, Key: handle.key }));
    } catch (err) {
      if (isNotFound(err)) throw new ObjectNotFoundError();
      throw err;
    }
    if (!out.Body) throw new ObjectNotFoundError();
    const headers: Record<string, string> = {
      "Content-Type": out.ContentType || "application/octet-stream",
      // Uploads never get a public ACL on Replit either, so they are served "private".
      "Cache-Control": `private, max-age=${cacheTtlSec}`,
    };
    if (out.ContentLength != null) headers["Content-Length"] = String(out.ContentLength);
    return new Response(out.Body.transformToWebStream(), { headers });
  }

  /** Deletes the object; a missing object or a path that isn't ours is not an error. */
  async deleteObjectEntity(objectPath: string): Promise<void> {
    const key = this.keyForObjectPath(objectPath);
    if (!key) return;
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.settings.bucket, Key: key }));
    } catch (err) {
      if (isNotFound(err)) return;
      throw err;
    }
  }
}

function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } } | null;
  return e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404;
}
