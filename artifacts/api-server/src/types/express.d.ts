import "express";

declare global {
  namespace Express {
    interface Request {
      conferenceId: number;
      /**
       * /api/storage/objects/* only: the conference from the header or the
       * conferenceId query, or null when neither was sent (lib/storageObjectAccess.ts).
       */
      objectConferenceId?: number | null;
    }
  }
}
