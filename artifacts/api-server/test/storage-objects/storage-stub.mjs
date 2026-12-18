// In-memory object storage for the storage-objects route suite.
export const objects = new Map(); // "/objects/..." -> { body, contentType }

export function lazyObjectStorage() {
  return {
    async getObjectEntityUploadURL() { throw new Error("not used"); },
    normalizeObjectEntityPath(p) { return p; },
    async getObjectEntityFile(objectPath) {
      if (!objects.has(objectPath)) {
        const { ObjectNotFoundError } = await import("../community/external-stubs.mjs");
        throw new ObjectNotFoundError(objectPath);
      }
      return objectPath;
    },
    async downloadObject(handle) {
      const o = objects.get(handle);
      return new Response(o.body, { status: 200, headers: { "content-type": o.contentType, "cache-control": "public, max-age=3600" } });
    },
    async deleteObjectEntity(objectPath) { objects.delete(objectPath); },
  };
}
