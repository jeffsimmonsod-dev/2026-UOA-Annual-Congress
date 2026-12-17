/*
 * Exhibitor lead scans saved while offline (Release 2 spec 6.3), modeled on
 * the exhibit hall's booth check-in queue. Only the scanned QR text (no
 * personal data) plus the exhibitor's note and rating are kept on the phone;
 * the attendee's privacy level is applied by the server when the queued scan
 * is sent. Pure (no imports) so `node --test` can run it.
 */

export type LeadRating = "hot" | "warm" | "cold";

export interface QueuedLead {
  /** The scanned badge QR text, UOA1:<event>:<CODE> */
  payload: string;
  note: string | null;
  rating: LeadRating | null;
  queuedAt: number;
}

/** Adds a scan; scanning the same badge again keeps one entry with the newest note/rating. */
export function enqueueLead(queue: readonly QueuedLead[], lead: QueuedLead): QueuedLead[] {
  const existing = queue.find((q) => q.payload === lead.payload);
  if (!existing) return [...queue, lead];
  return queue.map((q) =>
    q.payload === lead.payload
      ? { ...q, note: lead.note ?? q.note, rating: lead.rating ?? q.rating, queuedAt: lead.queuedAt }
      : q,
  );
}

export type SendOutcome = "sent" | "keep" | "drop";

/**
 * What to do with a queued scan after trying to send it.
 * - sent: saved (or the attendee is Hidden: nothing to store, done).
 * - drop: will never succeed (not a badge of this event; scanning has
 *   closed for the event).
 * - keep: try again later (offline, server busy or asleep, signed out,
 *   agreement not accepted yet).
 */
export function outcomeFor(status: number, code: string | null): SendOutcome {
  if (status >= 200 && status < 300) return "sent";
  if (status === 404) return "drop";
  if (status === 403 && code === "scanning_closed") return "drop";
  if (status === 403 && code === "exhibitor_access_closed") return "drop";
  if (status === 400) return "drop";
  return "keep";
}

export function normalizeRating(value: unknown): LeadRating | null {
  return value === "hot" || value === "warm" || value === "cold" ? value : null;
}

export const RATING_OPTIONS: ReadonlyArray<{ value: LeadRating; label: string }> = [
  { value: "hot", label: "Hot" },
  { value: "warm", label: "Warm" },
  { value: "cold", label: "Cold" },
];

/** Search the lead list by name, practice, city or note. */
export function leadMatches(
  lead: { firstName?: string | null; lastName?: string | null; practice?: string | null; city?: string | null; note?: string | null },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [lead.firstName, lead.lastName, `${lead.firstName ?? ""} ${lead.lastName ?? ""}`, lead.practice, lead.city, lead.note]
    .some((v) => typeof v === "string" && v.toLowerCase().includes(q));
}

/**
 * Manual "Log out of exhibitor mode". Clears the session AND this event's
 * waiting (unsent) scans on this phone, so they can never be sent later under
 * a different company that signs in on the same phone. Then tells the server,
 * best effort (offline is fine: the phone is already signed out). The queue
 * is cleared even if clearing the session fails, and the other way round.
 * Being signed out by the server (code regenerated, account disabled) is
 * different: the queue is kept for when the same company signs in again.
 */
export async function signOutExhibitor(steps: {
  token: string | null;
  clearSession(): Promise<void>;
  clearQueue(): Promise<void>;
  notifyServer(token: string): Promise<void>;
}): Promise<void> {
  try {
    await steps.clearSession();
  } finally {
    await steps.clearQueue();
  }
  if (steps.token) await steps.notifyServer(steps.token).catch(() => {});
}
