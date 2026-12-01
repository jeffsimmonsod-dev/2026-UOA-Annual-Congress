import type { Session } from "@/types";

export function formatCeHours(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** Total official CE hours for saved sessions. Repeated COPE IDs count once. */
export function totalCopeCeHours(sessions: Session[]): number | null {
  const seen = new Set<string>();
  let total = 0;
  let any = false;
  for (const session of sessions) {
    if (typeof session.ceHours !== "number" || !Number.isFinite(session.ceHours) || session.ceHours < 0) {
      continue;
    }
    any = true;
    const key = session.copeId?.trim() || `__id:${session.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    total += session.ceHours;
  }
  return any ? total : null;
}
