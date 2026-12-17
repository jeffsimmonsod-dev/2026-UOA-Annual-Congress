import { ObjectStorageService } from "./objectStorage";
import { S3ObjectStorage } from "./s3ObjectStorage";
import { s3SettingsFromEnv, storageProviderFromEnv } from "./storageConfig";

/*
 * The one place routes get photo/image storage from. Replit Object Storage
 * (unchanged) unless OBJECT_STORAGE_PROVIDER=s3, then Cloudflare R2 / S3.
 * See lib/storageConfig.ts for the settings.
 */

/** Opaque: whatever getObjectEntityFile returned, handed back to downloadObject. */
export type StoredObjectHandle = unknown;

/** The methods the routes use. Both backends implement them with the same /objects/... paths. */
export interface ObjectStorage {
  getObjectEntityUploadURL(): Promise<string>;
  normalizeObjectEntityPath(rawPath: string): string;
  getObjectEntityFile(objectPath: string): Promise<StoredObjectHandle>;
  downloadObject(handle: StoredObjectHandle, cacheTtlSec?: number): Promise<Response>;
  deleteObjectEntity(objectPath: string): Promise<void>;
}

let instance: ObjectStorage | null = null;

export function getObjectStorage(): ObjectStorage {
  if (!instance) {
    instance = storageProviderFromEnv() === "s3" ? new S3ObjectStorage(s3SettingsFromEnv()) : new ObjectStorageService();
  }
  return instance;
}

/** For tests: forget the chosen backend so the next call reads the settings again. */
export function resetObjectStorageForTests(): void {
  instance = null;
}

/**
 * A stand-in that picks the backend on first use, so route modules can keep
 * their `const objectStorageService = ...` line and their call sites unchanged.
 */
export function lazyObjectStorage(): ObjectStorage {
  return {
    getObjectEntityUploadURL: () => getObjectStorage().getObjectEntityUploadURL(),
    normalizeObjectEntityPath: (rawPath) => getObjectStorage().normalizeObjectEntityPath(rawPath),
    getObjectEntityFile: (objectPath) => getObjectStorage().getObjectEntityFile(objectPath),
    downloadObject: (handle, cacheTtlSec) => getObjectStorage().downloadObject(handle, cacheTtlSec),
    deleteObjectEntity: (objectPath) => getObjectStorage().deleteObjectEntity(objectPath),
  };
}
