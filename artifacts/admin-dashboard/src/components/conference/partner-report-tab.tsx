import { useCallback, useEffect, useState } from "react";
import type { ConferenceConfig, Partner, PartnerReport } from "@workspace/api-client-react";
import { useAdmin } from "@/hooks/use-admin";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminFetch, saveBlob } from "@/lib/adminApi";
import { toCsv } from "@/lib/csv";
import { MEASURES, averageOf, boothLabel, periodLabel, reportCsvRows, safeFileName, shown, tierLabel } from "@/lib/partnerReport";
import { Download, Printer, RefreshCw } from "lucide-react";

const KIND = { sponsor: "Sponsor listing", booth: "Exhibit hall booth", exhibitor: "Lead scanning account" } as const;
const SELECT = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

/** Sponsor and exhibitor report (2.4.0): counts only, one PDF per company, CSV of all. */
export function PartnerReportTab({ conferenceId, config }: { conferenceId: number; config: ConferenceConfig }) {
  const { pin } = useAdmin();
  const { toast } = useToast();
  const [range, setRange] = useState({ from: "", to: "" });
  const [report, setReport] = useState<PartnerReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams(Object.entries(range).filter(([, day]) => day)).toString();
      setReport(await adminFetch<PartnerReport>(`/partners/report${query ? `?${query}` : ""}`, { conferenceId, pin }));
    } catch (e) {
      toast({ variant: "destructive", title: "Could not load the report", description: (e as Error).message });
    } finally { setLoading(false); }
  }, [conferenceId, pin, range, toast]);
  useEffect(() => { void load(); }, [load]);

  const makePdf = async (partner: Partner): Promise<Blob> => {
    if (!report) throw new Error("The report is still loading.");
    // Loaded only when someone makes a PDF.
    const { buildSponsorReportPdf } = await import("@/lib/sponsorReportPdf");
    const isUoa = /utah optometric/i.test(config.organizationName);
    const logoPng = isUoa ? await fetch(`${import.meta.env.BASE_URL}uoa-logo.png`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null) : null;
    const bytes = await buildSponsorReportPdf(report, partner, {
      organizationName: config.organizationName, contactEmail: isUoa ? "uoa@utaheyedoc.org" : undefined, logoPng, generatedOn: new Date(),
    });
    return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
  };
  const withPdf = async (partner: Partner, use: (pdf: Blob) => void) => {
    setBusy(true);
    try { use(await makePdf(partner)); }
    catch (e) { toast({ variant: "destructive", title: "Could not make the PDF", description: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const download = (partner: Partner) => withPdf(partner, (pdf) => saveBlob(pdf, `${safeFileName(partner.name)}-${partner.tier ? "sponsor" : "exhibitor"}-report.pdf`));
  const print = (partner: Partner) => withPdf(partner, (pdf) => {
    const url = URL.createObjectURL(pdf);
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
    frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); };
    frame.src = url;
    document.body.appendChild(frame);
    // Long enough for the print window to be used.
    setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 10 * 60_000);
  });
  const join = async (record: string, joinTo: string | null) => {
    try {
      await adminFetch("/partners/join", { conferenceId, pin, method: "PUT", body: { record, joinTo } });
      await load();
    } catch (e) { toast({ variant: "destructive", title: "Could not save", description: (e as Error).message }); }
  };

  const open = report?.partners.find((p) => p.key === openKey || p.records.some((r) => r.key === openKey)) ?? null;
  const deleteOn = report?.leadsDeleteOn ? new Date(report.leadsDeleteOn) : null;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {[...MEASURES.map((m) => [m.label, report ? shown(report.totals[m.key]) : "–"]), ["Attendees using the passport", report ? shown(report.totals.attendeesInExhibitHall) : "–"]].map(([label, n]) => (
          <Card key={label}><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle></CardHeader>
            <CardContent><p className="text-3xl font-bold tabular-nums">{n}</p></CardContent></Card>
        ))}
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div className="max-w-2xl space-y-1.5">
            <CardTitle>Sponsors and exhibitors</CardTitle>
            <CardDescription>
              Open a company for its PDF. Only totals are shown, never who looked. Views and taps are counted from app 2.4.0 on.
              {deleteOn && !report?.leadsDeletedAt && ` Make the final reports before ${deleteOn.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}: leads are deleted that day and their counts go with them.`}
              {report?.leadsDeletedAt && " Leads were already deleted on the privacy schedule, so their counts are no longer available."}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1"><Label htmlFor="report-from" className="text-xs">From</Label><Input id="report-from" type="date" className="h-9 w-36" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="report-to" className="text-xs">To</Label><Input id="report-to" type="date" className="h-9 w-36" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
            <Button variant="outline" size="icon" aria-label="Refresh" onClick={() => void load()} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></Button>
            <Button variant="outline" disabled={!report?.partners.length} onClick={() => report && saveBlob(new Blob([toCsv(reportCsvRows(report))], { type: "text/csv;charset=utf-8" }), "sponsor-and-exhibitor-report.csv")}>
              <Download className="mr-2 h-4 w-4" />All companies (CSV)
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {!report ? <p className="text-sm text-muted-foreground">Loading…</p> : !report.partners.length ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Add sponsors, booths or exhibitor accounts and they will appear here.</p>
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>Company</TableHead>{MEASURES.map((m) => <TableHead key={m.key} className="text-right">{m.label}</TableHead>)}<TableHead className="w-24" /></TableRow></TableHeader>
              <TableBody>
                {report.partners.map((p) => (
                  <TableRow key={p.key}>
                    <TableCell><span className="font-medium">{p.name}</span><span className="block text-xs text-muted-foreground">{[tierLabel(p.tier), boothLabel(p)].filter(Boolean).join(" · ")}</span></TableCell>
                    {MEASURES.map((m) => <TableCell key={m.key} className={`text-right tabular-nums ${p[m.key] === null ? "text-muted-foreground" : ""}`}>{shown(p[m.key])}</TableCell>)}
                    <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => setOpenKey(p.key)}>Report</Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!open} onOpenChange={(v) => !v && setOpenKey(null)}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          {open && report && (
            <>
              <DialogHeader>
                <DialogTitle>{open.name}</DialogTitle>
                <DialogDescription>{[tierLabel(open.tier), boothLabel(open), periodLabel(report.from, report.to)].filter(Boolean).join(" · ")}</DialogDescription>
              </DialogHeader>
              <Table>
                <TableHeader><TableRow><TableHead /><TableHead className="text-right">This company</TableHead><TableHead className="text-right">Average</TableHead><TableHead className="text-right">Whole conference</TableHead></TableRow></TableHeader>
                <TableBody>
                  {MEASURES.map((m) => (
                    <TableRow key={m.key}><TableCell>{m.label}</TableCell><TableCell className="text-right font-semibold tabular-nums">{shown(open[m.key])}</TableCell>
                      <TableCell className="text-right tabular-nums">{averageOf(report, m.key)?.toLocaleString("en-US") ?? "n/a"}</TableCell><TableCell className="text-right tabular-nums">{shown(report.totals[m.key])}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={() => void download(open)}><Download className="mr-2 h-4 w-4" />Download PDF</Button>
                <Button disabled={busy} variant="outline" onClick={() => void print(open)}><Printer className="mr-2 h-4 w-4" />Print</Button>
              </div>
              <div className="space-y-3 border-t pt-4">
                <div>
                  <h3 className="text-sm font-semibold">Where these numbers come from</h3>
                  <p className="text-sm text-muted-foreground">Records are matched by company name. Check this list before you email a report. If a booth or account is listed under a different name, move it here.</p>
                </div>
                {open.records.map((record) => (
                  <div key={record.key} className="grid items-center gap-2 sm:grid-cols-[1fr_15rem]">
                    <p className="text-sm">{record.name}<span className="block text-xs text-muted-foreground">{KIND[record.kind]}{record.kind === "booth" && record.detail ? ` ${record.detail}` : ""}{record.joinedByHand ? " · set by staff" : ""}</span></p>
                    <select className={SELECT} aria-label={`Company that ${record.name} belongs to`} value="" onChange={(e) => {
                      const choice = e.target.value;
                      if (choice) void join(record.key, choice === "auto" ? null : choice === "alone" ? record.key : choice);
                    }}>
                      <option value="">Belongs to {open.name}</option>
                      {open.records.length > 1 && <option value="alone">Show as its own company</option>}
                      {record.joinedByHand && <option value="auto">Match automatically again</option>}
                      <optgroup label="Move to another company">
                        {report.partners.filter((p) => p.key !== open.key).map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
                      </optgroup>
                    </select>
                  </div>
                ))}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
