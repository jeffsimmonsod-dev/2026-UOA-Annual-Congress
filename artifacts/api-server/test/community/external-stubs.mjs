import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

export class ObjectNotFoundError extends Error {}

// Stand-in for the storage bucket: "/objects/uploads/<id>" -> bytes received.
export const storedObjects = new Map();
let bucket;
async function bucketAddress() {
  bucket ??= new Promise((resolve) => {
    const server = createServer((req, res) => {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        storedObjects.set(`/objects${req.url}`, Buffer.concat(chunks));
        res.end();
      });
    });
    server.unref();
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
  return bucket;
}

export class ObjectStorageService {
  async getObjectEntityUploadURL() {
    return `${await bucketAddress()}/uploads/${randomUUID()}`;
  }

  normalizeObjectEntityPath(url) {
    return `/objects${new URL(url).pathname}`;
  }

  async deleteObjectEntity(path) {
    storedObjects.delete(path);
  }

  async getObjectEntityFile() {
    throw new Error("Object storage reads are not part of this integration suite");
  }

  async downloadObject() {
    throw new Error("Object storage reads are not part of this integration suite");
  }
}

export const objectStorageClient = {};
export const lazyObjectStorage = () => new ObjectStorageService();

export async function uploadPhotoToDrive() {
  return null; // mirror off, as on the Render server
}

export async function deleteDriveFile() {}

export async function ensureConferencesTable() {}