/**
 * Small fetch helper for admin screens: sends the conference id and the admin
 * PIN as headers (never in the URL) and turns server errors into plain messages.
 */
export class AdminApiError extends Error {
  constructor(message: string, readonly status: number, readonly data: Record<string, unknown>) {
    super(message);
  }
}

export async function adminFetch<T>(
  path: string,
  opts: { conferenceId: number; pin: string | null; method?: string; body?: unknown; accept?: "json" | "blob" },
): Promise<T> {
  const headers: Record<string, string> = {
    "X-Conference-Id": String(opts.conferenceId),
    "X-Admin-Pin": opts.pin ?? "",
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const message = typeof data["error"] === "string" ? (data["error"] as string) : `Something went wrong (error ${res.status}). Please try again.`;
    throw new AdminApiError(message, res.status, data);
  }
  if (opts.accept === "blob") return (await res.blob()) as T;
  return (await res.json()) as T;
}

/** Saves a Blob as a file download. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
