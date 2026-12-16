import { useCallback, useEffect, useState } from "react";
import type { RetentionOverview, RetentionRule } from "@workspace/api-client-react";
import { useAdmin } from "@/hooks/use-admin";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminFetch } from "@/lib/adminApi";
import { countsInWords, mountainTime, mountainDate } from "@/lib/retentionText";
import { PauseCircle } from "lucide-react";

/*
 * Data cleanup page (Release 2 spec section 9). The schedule Jarf approved on
 * Dec 16, 2026 runs by itself on its dates; this page shows what each rule
 * will remove (live counts), what already ran, and lets staff pause or resume
 * all rules or one rule. A manual run is optional and needs CLEAR + the PIN.
 */
const STATUS: Record<RetentionRule["status"], { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  upcoming: { label: "Scheduled", variant: "secondary" },
  due: { label: "Runs at next check", variant: "default" },
  paused: { label: "Paused", variant: "outline" },
  done: { label: "Done", variant: "outline" },
};

export function CleanupTab({ conferenceId }: { conferenceId: number }) {
  const { pin } = useAdmin();
  const { toast } = useToast();
  const [data, setData] = useState<RetentionOverview | null>(null);
  const [running, setRunning] = useState<RetentionRule | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [pinAgain, setPinAgain] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await adminFetch<RetentionOverview>("/retention", { conferenceId, pin }));
    } catch (e) {
      toast({ variant: "destructive", title: "Could not load the cleanup schedule", description: (e as Error).message });
    }
  }, [conferenceId, pin, toast]);
  useEffect(() => { void load(); }, [load]);

  const pause = async (paused: boolean, ruleId?: string) => {
    try {
      setData(await adminFetch<RetentionOverview>(`/retention/${paused ? "pause" : "resume"}`, { conferenceId, pin, method: "POST", body: ruleId ? { ruleId } : {} }));
      toast({ title: paused ? "Paused. Nothing will be removed until you resume." : "Resumed." });
    } catch (e) {
      toast({ variant: "destructive", title: "That didn't work", description: (e as Error).message });
    }
  };

  const runNow = async () => {
    if (!running) return;
    try {
      const res = await adminFetch<{ counts: Record<string, number>; overview: RetentionOverview }>("/retention/run", {
        conferenceId, pin, method: "POST", body: { ruleId: running.id, confirm: confirmText, pin: pinAgain },
      });
      setData(res.overview);
      toast({ title: `${running.title}: done`, description: `Removed: ${countsInWords(res.counts)}.` });
      setRunning(null);
    } catch (e) {
      toast({ variant: "destructive", title: "Not run", description: (e as Error).message });
    } finally {
      setConfirmText(""); setPinAgain("");
    }
  };

  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!data.scheduled) {
    return (
      <Card><CardHeader><CardTitle>Data cleanup</CardTitle>
        <CardDescription>This event has no cleanup schedule, so nothing is removed automatically. A schedule is added in the server settings after UOA approves the dates.</CardDescription>
      </CardHeader></Card>
    );
  }
  const now = Date.now();
  return (
    <div className="space-y-6">
      {data.paused && (
        <div className="flex items-start gap-3 rounded-md border border-amber-300 bg-amber-50 p-4 text-amber-900">
          <PauseCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="flex-1">
            <p className="font-semibold">The cleanup schedule is paused.</p>
            <p className="text-sm">Nothing is removed while it is paused. Rules whose date has passed run soon after you resume.</p>
          </div>
          <Button onClick={() => void pause(false)}>Resume</Button>
        </div>
      )}
      {!data.enabled && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          The cleanup is switched off on this server (emergency switch). Nothing runs until it is switched back on.
        </div>
      )}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div className="max-w-3xl">
            <CardTitle>Data cleanup schedule</CardTitle>
            <CardDescription>
              {data.label}. {data.approvedBy}. Each step runs once, by itself, early in the morning (Mountain Time) on its date.
              Exhibitors can save new leads until {data.exhibitorScanningClosesAt ? mountainTime(new Date(Date.parse(data.exhibitorScanningClosesAt) - 60_000).toISOString()) : "-"} and
              export until {data.exhibitorExportClosesAt ? mountainTime(new Date(Date.parse(data.exhibitorExportClosesAt) - 60_000).toISOString()) : "-"}. Voting ballots and Community posts are never touched.
              {data.dataCreatedBefore && (
                <> Only data created before {mountainDate(data.dataCreatedBefore)} (Mountain Time) is affected; anything newer, such as next year's list, is left alone.</>
              )}
            </CardDescription>
          </div>
          {!data.paused && <Button variant="outline" onClick={() => void pause(true)}><PauseCircle className="mr-2 h-4 w-4" />Pause everything</Button>}
        </CardHeader>
        <CardContent className="space-y-3">
          {data.rules?.map((r) => {
            const due = now >= Date.parse(r.runsAt);
            const last = r.runs[0];
            return (
              <div key={r.id} className="rounded-md border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="max-w-2xl">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">{r.title}</p>
                      <Badge variant={STATUS[r.status].variant}>{r.paused && r.status !== "done" ? "Paused" : STATUS[r.status].label}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">{mountainTime(r.runsAt)}</p>
                    <p className="mt-1 text-sm">{r.description}</p>
                    {last ? (
                      <p className="mt-1 text-sm">Ran {new Date(last.ranAt).toLocaleString()} ({last.trigger === "manual" ? "by hand" : "on schedule"}). Removed: {countsInWords(last.counts)}.</p>
                    ) : (
                      <p className="mt-1 text-sm">If it ran now: {countsInWords(r.preview)}.</p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {r.status !== "done" && (r.paused
                      ? <Button size="sm" variant="outline" onClick={() => void pause(false, r.id)}>Resume this step</Button>
                      : <Button size="sm" variant="outline" onClick={() => void pause(true, r.id)}>Pause this step</Button>)}
                    {due && <Button size="sm" variant="outline" onClick={() => setRunning(r)}>Run now</Button>}
                  </div>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Dialog open={!!running} onOpenChange={(v) => { if (!v) { setRunning(null); setConfirmText(""); setPinAgain(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Run "{running?.title}" now?</DialogTitle>
            <DialogDescription>
              This removes {countsInWords(running?.preview)}. It cannot be undone. The schedule would do this by itself; running it by hand is optional.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1"><Label htmlFor="clear-word">Type CLEAR to confirm</Label><Input id="clear-word" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" /></div>
            <div className="space-y-1"><Label htmlFor="clear-pin">Admin PIN</Label><Input id="clear-pin" type="password" value={pinAgain} onChange={(e) => setPinAgain(e.target.value)} autoComplete="off" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRunning(null)}>Cancel</Button>
            <Button variant="destructive" disabled={confirmText !== "CLEAR" || !pinAgain} onClick={() => void runNow()}>Run now</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
