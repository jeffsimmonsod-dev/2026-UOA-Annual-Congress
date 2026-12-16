import { useState } from "react";
import { createPortal } from "react-dom";
import type { BadgePrintItem } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useToast } from "@/hooks/use-toast";
import { adminFetch } from "@/lib/adminApi";
import { LAYOUTS, pageCount, plural, type LayoutId } from "@/lib/badgeLayout";
import { BadgeSheets } from "./badge-sheets";

/*
 * Print badges (spec 3.5). The badge data (with server-made QR SVGs) is fetched
 * with the admin PIN in a header, then shown as true-size Letter sheets; staff
 * use the browser's Print (or Save as PDF). Badges are marked printed only after
 * staff answer "Printed OK", so a paper jam can simply be printed again.
 */
export type PrintRequest =
  | { filter: "unprinted" }
  | { filter: "all" }
  | { filter: "type"; type: string }
  | { filter: "ids"; ids: number[] };

export function usePrintBadges(conferenceId: number, pin: string | null, onPrinted: () => void) {
  const { toast } = useToast();
  const [job, setJob] = useState<{ badges: BadgePrintItem[]; layoutId: LayoutId; test: boolean } | null>(null);
  const [asking, setAsking] = useState(false);

  const start = async (req: PrintRequest, layoutId: LayoutId, test = false) => {
    try {
      const res = await adminFetch<{ badges: BadgePrintItem[] }>("/registrants/print", { conferenceId, pin, method: "POST", body: req });
      if (!res.badges.length) {
        toast({ title: "Nothing to print", description: "No badges match that choice." });
        return;
      }
      setJob({ badges: test ? res.badges.slice(0, 1) : res.badges, layoutId, test });
    } catch (e) {
      toast({ variant: "destructive", title: "Could not load badges", description: (e as Error).message });
    }
  };

  const printNow = () => {
    window.print();
    // Ask after the print dialog closes (window.print blocks in most browsers).
    setTimeout(() => setAsking(true), 300);
  };

  const confirmPrinted = async (ok: boolean) => {
    setAsking(false);
    if (!job) return;
    if (ok && !job.test) {
      try {
        await adminFetch("/registrants/mark-printed", { conferenceId, pin, method: "POST", body: { ids: job.badges.map((b) => b.id) } });
        toast({ title: `${plural(job.badges.length, "badge")} marked as printed` });
        onPrinted();
      } catch (e) {
        toast({ variant: "destructive", title: "Could not mark as printed", description: (e as Error).message });
      }
    }
    if (ok || job.test) setJob(null);
  };

  const view = job
    ? createPortal(
        <div className="badge-print-overlay fixed inset-0 z-[60] overflow-auto bg-neutral-200">
          <div className="badge-print-toolbar sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b bg-background p-3 shadow-sm">
            <p className="text-sm font-medium">
              {job.test ? "Test print: 1 sample badge" : plural(job.badges.length, "badge")} · {LAYOUTS[job.layoutId].label} ·{" "}
              {plural(pageCount(LAYOUTS[job.layoutId], job.badges.length), "page")}. In the print window choose Letter, portrait, scale 100% (Actual size), no headers/footers.
            </p>
            <div className="ml-auto flex gap-2">
              <Button onClick={printNow}>Print</Button>
              <Button variant="outline" onClick={() => setJob(null)}>Close</Button>
            </div>
          </div>
          <div className="badge-print-pages flex flex-col items-center gap-6 py-6 [&_.badge-sheet]:shadow-lg">
            <BadgeSheets badges={job.badges} layoutId={job.layoutId} />
          </div>
          <Dialog open={asking} onOpenChange={setAsking}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{job.test ? "Did the sample line up?" : "Did the badges print OK?"}</DialogTitle>
                <DialogDescription>
                  {job.test
                    ? "Check the sample against your cardstock. Nothing is marked as printed for a test print."
                    : "Only answer yes once every page came out right. If a page jammed, choose Not yet and print again."}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => confirmPrinted(false)}>{job.test ? "Close" : "Not yet"}</Button>
                <Button onClick={() => confirmPrinted(true)}>{job.test ? "Looks good" : "Printed OK"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>,
        document.body,
      )
    : null;

  return { start, view };
}

export function PrintBadgesDialog({
  open, onOpenChange, selectedIds, onStart,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  selectedIds: number[];
  onStart: (req: PrintRequest, layoutId: LayoutId, test: boolean) => void;
}) {
  const [filter, setFilter] = useState<"unprinted" | "all" | "type" | "ids">("unprinted");
  const [type, setType] = useState("Speaker");
  const [layoutId, setLayoutId] = useState<LayoutId>("6up");
  const req = (): PrintRequest =>
    filter === "type" ? { filter, type } : filter === "ids" ? { filter, ids: selectedIds } : { filter };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Print badges</DialogTitle>
          <DialogDescription>Print on plain Letter cardstock. Do a test print first to check the alignment.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Which badges</Label>
            <RadioGroup value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
              <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="unprinted" />Not printed yet</label>
              <label className="flex items-center gap-2 text-sm">
                <RadioGroupItem value="ids" disabled={selectedIds.length === 0} />Selected people ({selectedIds.length})
              </label>
              <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="type" />By registration type</label>
              <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="all" />Everyone</label>
            </RadioGroup>
            {filter === "type" && <Input value={type} onChange={(e) => setType(e.target.value)} placeholder="Speaker" />}
          </div>
          <div className="space-y-2">
            <Label>Sheet layout</Label>
            <RadioGroup value={layoutId} onValueChange={(v) => setLayoutId(v as LayoutId)}>
              {Object.values(LAYOUTS).map((l) => (
                <label key={l.id} className="flex items-center gap-2 text-sm"><RadioGroupItem value={l.id} />{l.label}</label>
              ))}
            </RadioGroup>
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => { onOpenChange(false); onStart(req(), layoutId, true); }}>Test print: 1 sample badge</Button>
          <Button onClick={() => { onOpenChange(false); onStart(req(), layoutId, false); }}>Open print view</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
