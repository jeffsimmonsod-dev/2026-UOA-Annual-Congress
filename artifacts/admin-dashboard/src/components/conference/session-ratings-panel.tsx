import { useEffect, useMemo, useState } from "react";
import { useAdmin } from "@/hooks/use-admin";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Download } from "lucide-react";

export interface SessionRatingComment {
  rating: number;
  comment: string;
  updatedAt: string;
}

export interface SessionRatingsSummary {
  sessionId: string;
  title: string;
  day?: string | null;
  startTime?: string | null;
  ratingCount: number;
  averageRating: number | null;
  comments: SessionRatingComment[];
}

function csvValue(value: unknown): string {
  const text = value == null ? "" : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function downloadCsv(filename: string, rows: string[][]): void {
  const csv = "\uFEFF" + rows.map((row) => row.map(csvValue).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildRatingsCsv(sessions: SessionRatingsSummary[]): string[][] {
  const header = ["Session", "Session ID", "Day", "Start Time", "Average", "Rating Count", "Star Rating", "Comment", "Submitted At"];
  const rows: string[][] = [header];
  for (const session of sessions) {
    if (session.comments.length === 0) {
      rows.push([
        session.title,
        session.sessionId,
        session.day ?? "",
        session.startTime ?? "",
        session.averageRating == null ? "" : String(session.averageRating),
        String(session.ratingCount),
        "",
        "",
        "",
      ]);
      continue;
    }
    for (const comment of session.comments) {
      rows.push([
        session.title,
        session.sessionId,
        session.day ?? "",
        session.startTime ?? "",
        session.averageRating == null ? "" : String(session.averageRating),
        String(session.ratingCount),
        String(comment.rating),
        comment.comment,
        comment.updatedAt,
      ]);
    }
  }
  return rows;
}

async function fetchRatings(conferenceId: number, pin: string): Promise<SessionRatingsSummary[]> {
  const response = await fetch("/api/session-ratings/admin", {
    headers: { "X-Conference-Id": String(conferenceId), "X-Admin-Pin": pin },
  });
  if (!response.ok) {
    throw new Error("Could not load ratings");
  }
  const data = await response.json() as { sessions?: SessionRatingsSummary[] };
  return data.sessions ?? [];
}

export function SessionRatingsPanel({ conferenceId }: { conferenceId: number }) {
  const { pin } = useAdmin();
  const { toast } = useToast();
  const [sessions, setSessions] = useState<SessionRatingsSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<SessionRatingsSummary | null>(null);

  useEffect(() => {
    if (!pin) return;
    let cancelled = false;
    setLoading(true);
    fetchRatings(conferenceId, pin)
      .then((rows) => { if (!cancelled) setSessions(rows); })
      .catch(() => { if (!cancelled) toast({ variant: "destructive", title: "Could not load course ratings" }); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [conferenceId, pin, toast]);

  const ratedCount = useMemo(() => sessions.filter((s) => s.ratingCount > 0).length, [sessions]);

  const exportAll = () => {
    if (!sessions.length) {
      toast({ title: "No sessions to export" });
      return;
    }
    downloadCsv(`course-ratings-${conferenceId}.csv`, buildRatingsCsv(sessions));
  };

  const exportOne = (session: SessionRatingsSummary) => {
    downloadCsv(`course-ratings-${session.sessionId}.csv`, buildRatingsCsv([session]));
  };

  return (
    <div className="space-y-4 rounded-md border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold">Course ratings</h3>
          <p className="text-sm text-muted-foreground">
            {loading ? "Loading…" : `${ratedCount} of ${sessions.length} sessions have ratings`}
          </p>
        </div>
        <Button variant="outline" onClick={exportAll} disabled={loading || sessions.length === 0}>
          <Download className="mr-2 h-4 w-4" />
          Export ratings CSV
        </Button>
      </div>
      <div className="divide-y rounded-md border">
        {loading ? (
          <p className="p-4 text-sm text-muted-foreground">Loading ratings…</p>
        ) : sessions.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No sessions yet.</p>
        ) : (
          sessions.map((session) => (
            <div key={session.sessionId} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div>
                <p className="font-medium">{session.title}</p>
                <p className="text-sm text-muted-foreground">
                  {session.ratingCount === 0
                    ? "No ratings yet"
                    : `Average ${session.averageRating} · ${session.ratingCount} rating${session.ratingCount === 1 ? "" : "s"}`}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setSelected(session)} disabled={session.ratingCount === 0}>
                View ratings
              </Button>
            </div>
          ))
        )}
      </div>

      {selected && (
        <Dialog open onOpenChange={(open) => { if (!open) setSelected(null); }}>
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{selected.title}</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              Average {selected.averageRating ?? "—"} from {selected.ratingCount} rating{selected.ratingCount === 1 ? "" : "s"}
            </p>
            <Button variant="outline" size="sm" onClick={() => exportOne(selected)}>
              <Download className="mr-2 h-4 w-4" />
              Export this course
            </Button>
            <div className="space-y-3">
              {selected.comments.length === 0 ? (
                <p className="text-sm text-muted-foreground">No comments yet. Star ratings were submitted without comments.</p>
              ) : selected.comments.map((comment, index) => (
                <div key={`${comment.updatedAt}-${index}`} className="rounded-md border p-3">
                  <p className="text-sm font-medium">{comment.rating} / 5</p>
                  <p className="text-sm whitespace-pre-wrap">{comment.comment}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {new Date(comment.updatedAt).toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
