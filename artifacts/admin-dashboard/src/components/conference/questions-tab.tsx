import { useCallback, useEffect, useMemo, useState } from "react";
import type { SessionQuestionsAdmin } from "@workspace/api-client-react";
import { useAdmin } from "@/hooks/use-admin";
import { useCommunityActions } from "@/hooks/use-community-admin";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { adminFetch, saveBlob } from "@/lib/adminApi";
import { toCsv } from "@/lib/csv";
import { presenterLinkRows, presenterLinkText } from "@/lib/presenterLinks";
import { Copy, Download, ExternalLink, EyeOff, RefreshCw, RotateCcw } from "lucide-react";

type Question = SessionQuestionsAdmin["questions"][number];
type Course = SessionQuestionsAdmin["sessions"][number];

/** Course Q&A (2.4.0): each course's private presenter link, and every question. */
export function QuestionsTab({ conferenceId }: { conferenceId: number }) {
  const { pin, operatorSession } = useAdmin();
  const { toast } = useToast();
  const actions = useCommunityActions(conferenceId, pin ?? "", operatorSession ?? "");
  const [data, setData] = useState<SessionQuestionsAdmin | null>(null);
  const [search, setSearch] = useState("");
  const [onlyAsked, setOnlyAsked] = useState(false);

  const load = useCallback(async () => {
    try { setData(await adminFetch<SessionQuestionsAdmin>("/session-questions/admin", { conferenceId, pin })); }
    catch (e) { toast({ variant: "destructive", title: "Could not load questions", description: (e as Error).message }); }
  }, [conferenceId, pin, toast]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const byCourse = useMemo(() => {
    const map = new Map<string, Question[]>();
    for (const q of data?.questions ?? []) map.set(q.sessionId, [...(map.get(q.sessionId) ?? []), q]);
    return map;
  }, [data]);
  const origin = window.location.origin;
  const needle = search.trim().toLowerCase();
  const courses = (data?.sessions ?? []).filter((c) => (!onlyAsked || byCourse.has(c.sessionId))
    && (!needle || [c.title, c.day ?? "", ...c.speakers].join(" ").toLowerCase().includes(needle)));

  const copy = async (text: string, done: string) => {
    try { await navigator.clipboard.writeText(text); toast({ title: done }); }
    catch { toast({ variant: "destructive", title: "Could not copy", description: "Use Download links (CSV) instead." }); }
  };
  const regenerate = async (course: Course) => {
    if (!window.confirm(`Make a new link for "${course.title}"? The old link stops working right away, including on a screen that is showing it now.`)) return;
    try {
      const { presenterPath } = await adminFetch<{ presenterPath: string }>(`/session-questions/admin/${encodeURIComponent(course.sessionId)}/regenerate`, { conferenceId, pin, method: "POST" });
      await load();
      await copy(origin + presenterPath, "New link made and copied");
    } catch (e) { toast({ variant: "destructive", title: "Could not make a new link", description: (e as Error).message }); }
  };
  const moderate = async (run: () => Promise<unknown>, done: string) => {
    try { await run(); toast({ title: done }); await load(); }
    catch (e) { toast({ variant: "destructive", title: "That didn't work", description: (e as Error).message }); }
  };

  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div className="max-w-2xl space-y-1.5">
            <CardTitle>Presenter links</CardTitle>
            <CardDescription>
              Each course has a private web page that shows its questions live, large enough for a projector. No app or login is needed, so anyone with the link
              can mark questions answered or hide them. Send each link only to that course's speaker and room volunteer.
            </CardDescription>
            {/\.replit\.(app|dev)$/.test(window.location.hostname) && <p className="text-sm font-medium text-destructive">You are on the old Replit address. Copy links from uoa-api.odchief.com/admin-dashboard instead, or they will stop working when Replit is turned off.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={!data.sessions.length} onClick={() => void copy(presenterLinkText(data.sessions, origin), `${data.sessions.length} links copied`)}><Copy className="mr-2 h-4 w-4" />Copy all links</Button>
            <Button variant="outline" disabled={!data.sessions.length} onClick={() => saveBlob(new Blob([toCsv(presenterLinkRows(data.sessions, origin))], { type: "text/csv;charset=utf-8" }), "presenter-links.csv")}><Download className="mr-2 h-4 w-4" />Download links (CSV)</Button>
          </div>
        </CardHeader>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Input className="max-w-sm" placeholder="Find a course or speaker" aria-label="Find a course or speaker" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={onlyAsked} onChange={(e) => setOnlyAsked(e.target.checked)} />Only courses with questions</label>
        <span className="text-sm text-muted-foreground">{data.questions.length} question{data.questions.length === 1 ? "" : "s"} in all</span>
        <Button variant="ghost" size="icon" className="ml-auto" aria-label="Refresh" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
      </div>

      {!courses.length && <p className="py-6 text-center text-sm text-muted-foreground">{data.sessions.length ? "No course matches." : "Add sessions first; every course then gets its own link."}</p>}
      {courses.map((course) => {
        const questions = byCourse.get(course.sessionId) ?? [];
        return (
          <Card key={course.sessionId} data-testid={`card-course-${course.sessionId}`}>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
              <div className="min-w-0 flex-1 basis-72 space-y-1">
                <CardTitle className="text-base">{course.title}</CardTitle>
                <CardDescription>{[course.speakers.join(", "), [course.day, course.startTime].filter(Boolean).join(" "), course.room, course.isPara ? "Para" : ""].filter(Boolean).join(" · ")}</CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void copy(origin + course.presenterPath, "Presenter link copied")}><Copy className="mr-1.5 h-3.5 w-3.5" />Copy link</Button>
                <Button size="sm" variant="outline" asChild><a href={course.presenterPath} target="_blank" rel="noreferrer"><ExternalLink className="mr-1.5 h-3.5 w-3.5" />Open</a></Button>
                <Button size="sm" variant="ghost" onClick={() => void regenerate(course)}><RotateCcw className="mr-1.5 h-3.5 w-3.5" />New link</Button>
              </div>
            </CardHeader>
            {questions.length > 0 && (
              <CardContent className="divide-y">
                {[...questions].sort((a, b) => Number(a.hidden) - Number(b.hidden) || b.upvotes - a.upvotes).map((q) => (
                  <div key={q.id} className={`flex flex-wrap items-start justify-between gap-3 py-3 ${q.hidden ? "opacity-60" : ""}`}>
                    <div className="min-w-0 flex-1 basis-72">
                      <p className="break-words text-sm">{q.body}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {q.upvotes} upvote{q.upvotes === 1 ? "" : "s"} · {q.authorName ?? "No name given"} · {new Date(q.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                        {q.answered && <Badge variant="secondary">Answered</Badge>}
                        {q.hidden && <Badge variant="outline">Hidden by {q.hiddenBy === "presenter" ? "presenter" : "staff"}</Badge>}
                        {q.restricted && <Badge variant="outline">Posting restricted</Badge>}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" onClick={() => void moderate(() => actions.content.mutateAsync({ type: "question", id: q.id, hidden: !q.hidden, reason: "Course Q&A moderation" }), q.hidden ? "Question restored" : "Question hidden")}>
                        {q.hidden ? <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> : <EyeOff className="mr-1.5 h-3.5 w-3.5" />}{q.hidden ? "Restore" : "Hide"}
                      </Button>
                      {!q.restricted && <Button size="sm" variant="ghost" onClick={() => {
                        if (window.confirm("Stop this person from asking questions, voting and posting in Community? You can undo this on the Community tab.")) {
                          void moderate(() => actions.users.mutateAsync({ sessionToken: q.sessionToken, restricted: true, reason: "Course Q&A moderation" }), "Posting restricted");
                        }
                      }}>Restrict person</Button>}
                    </div>
                  </div>
                ))}
              </CardContent>
            )}
          </Card>
        );
      })}
    </div>
  );
}
