import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Exhibitor, ExhibitorList, ExhibitorScanTotals, ExhibitorWithCode } from "@workspace/api-client-react";
import { useAdmin } from "@/hooks/use-admin";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminFetch, saveBlob } from "@/lib/adminApi";
import { MoreHorizontal, Plus } from "lucide-react";

/*
 * Exhibitors tab (Release 2 spec 6.1 and 6.4): one account per company. The
 * access code is shown once (with a printable card); staff can make a new code
 * or turn an account off. Lead exports are spreadsheet-safe (server side).
 */
const CARD_PRINT_CSS = `
@media print {
  @page { size: letter portrait; margin: 0.5in; }
  body > *:not(.code-card-overlay) { display: none !important; }
  .code-card-overlay { position: static !important; background: #fff !important; }
  .code-card-toolbar { display: none !important; }
}`;

export function ExhibitorsTab({ conferenceId }: { conferenceId: number }) {
  const { pin } = useAdmin();
  const { toast } = useToast();
  const [list, setList] = useState<Exhibitor[] | null>(null);
  const [totals, setTotals] = useState<ExhibitorScanTotals | null>(null);
  const [form, setForm] = useState<{ id?: number; companyName: string; boothId: string; contactEmail: string } | null>(null);
  const [shownCode, setShownCode] = useState<{ companyName: string; code: string } | null>(null);
  const [card, setCard] = useState<{ companyName: string; code: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [l, t] = await Promise.all([
        adminFetch<ExhibitorList>("/exhibitors", { conferenceId, pin }),
        adminFetch<ExhibitorScanTotals>("/exhibitors/scan-totals", { conferenceId, pin }),
      ]);
      setList(l.exhibitors);
      setTotals(t);
    } catch (e) {
      toast({ variant: "destructive", title: "Could not load exhibitors", description: (e as Error).message });
    }
  }, [conferenceId, pin, toast]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!form) return;
    const body = { companyName: form.companyName.trim(), boothId: form.boothId.trim() ? Number(form.boothId) : null, contactEmail: form.contactEmail.trim() || null };
    try {
      if (form.id) {
        await adminFetch(`/exhibitors/${form.id}`, { conferenceId, pin, method: "PATCH", body });
      } else {
        const created = await adminFetch<ExhibitorWithCode>("/exhibitors", { conferenceId, pin, method: "POST", body });
        setShownCode({ companyName: created.exhibitor.companyName, code: created.accessCode });
      }
      setForm(null);
      void load();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not save", description: (e as Error).message });
    }
  };

  const act = async (ex: Exhibitor, action: "regenerate" | "disable" | "enable") => {
    const q = action === "regenerate"
      ? `Make a new access code for ${ex.companyName}? The old code stops working and their signed-in phones are signed out.`
      : action === "disable" ? `Turn off ${ex.companyName}'s access? Their phones are signed out on their next action.` : null;
    if (q && !window.confirm(q)) return;
    try {
      const res = await adminFetch<ExhibitorWithCode | { exhibitor: Exhibitor }>(`/exhibitors/${ex.id}/${action}`, { conferenceId, pin, method: "POST" });
      if ("accessCode" in res) setShownCode({ companyName: ex.companyName, code: res.accessCode });
      void load();
    } catch (e) {
      toast({ variant: "destructive", title: "That didn't work", description: (e as Error).message });
    }
  };

  const exportLeads = async (ex: Exhibitor) => {
    try {
      const safe = ex.companyName.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-") || "exhibitor";
      saveBlob(await adminFetch<Blob>(`/exhibitors/${ex.id}/leads/export`, { conferenceId, pin, accept: "blob" }), `${safe}-leads.csv`);
    } catch (e) {
      toast({ variant: "destructive", title: "Could not download", description: (e as Error).message });
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        {[["Exhibitor accounts", list?.length], ["Leads saved", totals?.totalLeads], ["Attendees scanned by exhibitors", totals?.attendeesScannedByExhibitors]].map(([label, n]) => (
          <Card key={label as string}><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle></CardHeader>
            <CardContent><p className="text-3xl font-bold">{n ?? "–"}</p></CardContent></Card>
        ))}
      </div>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Exhibitors</CardTitle>
            <CardDescription>
              One access code per company; any of their staff can sign in with it in the app (More, Exhibitor login).
              Exhibitors only get what each attendee chose to share, and must accept the lead-use agreement first.
            </CardDescription>
          </div>
          <Button onClick={() => setForm({ companyName: "", boothId: "", contactEmail: "" })}><Plus className="mr-2 h-4 w-4" />Add exhibitor</Button>
        </CardHeader>
        <CardContent>
          {!list ? <p className="text-sm text-muted-foreground">Loading…</p> : list.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No exhibitor accounts yet.</p>
          ) : (
            <Table>
              <TableHeader><TableRow>
                <TableHead>Company</TableHead><TableHead>Code ends in</TableHead><TableHead>Agreement</TableHead>
                <TableHead className="text-right">Leads</TableHead><TableHead>Status</TableHead><TableHead className="w-10" />
              </TableRow></TableHeader>
              <TableBody>
                {list.map((ex) => (
                  <TableRow key={ex.id} className={ex.disabledAt ? "opacity-60" : undefined}>
                    <TableCell className="font-medium">{ex.companyName}{ex.boothId ? <span className="text-muted-foreground"> · booth {ex.boothId}</span> : null}</TableCell>
                    <TableCell className="font-mono">…{ex.codeHint}</TableCell>
                    <TableCell>{ex.agreementAcceptedAt ? `Accepted ${new Date(ex.agreementAcceptedAt).toLocaleDateString()}` : "Not yet"}</TableCell>
                    <TableCell className="text-right">{ex.leadCount}</TableCell>
                    <TableCell>{ex.disabledAt ? <Badge variant="outline">Turned off</Badge> : <Badge>Active</Badge>}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Actions"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setForm({ id: ex.id, companyName: ex.companyName, boothId: ex.boothId ? String(ex.boothId) : "", contactEmail: ex.contactEmail ?? "" })}>Edit</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => void exportLeads(ex)}>Download leads (CSV)</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onClick={() => void act(ex, "regenerate")}>Make a new access code</DropdownMenuItem>
                          {ex.disabledAt
                            ? <DropdownMenuItem onClick={() => void act(ex, "enable")}>Turn access back on</DropdownMenuItem>
                            : <DropdownMenuItem className="text-destructive" onClick={() => void act(ex, "disable")}>Turn off access</DropdownMenuItem>}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!form} onOpenChange={(v) => !v && setForm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{form?.id ? "Edit exhibitor" : "Add exhibitor"}</DialogTitle>
            <DialogDescription>The contact email is only for UOA staff; it is never shown in the app.</DialogDescription>
          </DialogHeader>
          {form && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <div className="space-y-1"><Label htmlFor="ex-name">Company name</Label><Input id="ex-name" autoFocus value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="ex-booth">Booth id (optional)</Label><Input id="ex-booth" inputMode="numeric" value={form.boothId} onChange={(e) => setForm({ ...form, boothId: e.target.value.replace(/\D/g, "") })} /></div>
              <div className="space-y-1"><Label htmlFor="ex-email">Contact email for UOA staff (optional)</Label><Input id="ex-email" value={form.contactEmail} onChange={(e) => setForm({ ...form, contactEmail: e.target.value })} /></div>
              <DialogFooter><Button type="button" variant="outline" onClick={() => setForm(null)}>Cancel</Button><Button type="submit" disabled={!form.companyName.trim()}>Save</Button></DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!shownCode} onOpenChange={(v) => !v && setShownCode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Access code for {shownCode?.companyName}</DialogTitle>
            <DialogDescription>This code is shown only now. Print the card or write it down before closing; if it is lost, make a new code.</DialogDescription>
          </DialogHeader>
          <p className="rounded-md border bg-muted/40 py-4 text-center font-mono text-3xl font-bold tracking-widest">{shownCode?.code}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setCard(shownCode); setShownCode(null); }}>Print code card</Button>
            <Button onClick={() => setShownCode(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {card && createPortal(
        <div className="code-card-overlay fixed inset-0 z-[70] overflow-auto bg-neutral-200">
          <style>{CARD_PRINT_CSS}</style>
          <div className="code-card-toolbar sticky top-0 flex gap-2 border-b bg-background p-3">
            <p className="text-sm">Exhibitor access card</p>
            <div className="ml-auto flex gap-2"><Button onClick={() => window.print()}>Print</Button><Button variant="outline" onClick={() => setCard(null)}>Done (the code will not be shown again)</Button></div>
          </div>
          <div className="mx-auto my-6 w-[6in] border-2 border-dashed border-neutral-500 bg-white p-[0.4in] font-sans text-black">
            <p className="text-sm font-bold uppercase tracking-wide">UOA Annual Congress · Exhibitor access</p>
            <p className="mt-2 text-2xl font-bold">{card.companyName}</p>
            <p className="mt-4 text-sm">Access code</p>
            <p className="font-mono text-4xl font-bold tracking-widest">{card.code}</p>
            <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm">
              <li>Open the UOA Congress app and tap More, then Exhibitor login.</li>
              <li>Type this code. Every staff member at your booth can use it.</li>
              <li>Read and accept the Exhibitor Lead-Use Agreement, then tap Scan a lead.</li>
            </ol>
            <p className="mt-4 text-xs">Keep this card private. Questions about privacy or attendee data: uoa@utaheyedoc.org</p>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
