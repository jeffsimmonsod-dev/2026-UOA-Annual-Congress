import { useCallback, useEffect, useState } from "react";
import type { Registrant, RegistrantPage } from "@workspace/api-client-react";
import { useAdmin } from "@/hooks/use-admin";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AdminApiError, adminFetch, saveBlob } from "@/lib/adminApi";
import { Download, MoreHorizontal, Printer, UserPlus } from "lucide-react";
import { BadgeImport } from "./badge-import";
import { PrintBadgesDialog, usePrintBadges } from "./badge-print";

/*
 * Badges tab (Release 2 spec section 3): upload the registration list, find
 * and fix people, add late registrants at the desk, print badge sheets, and
 * help someone whose badge does not work (release claim, new code, history).
 */
type Status = "all" | "unprinted" | "claimed" | "unclaimed" | "voided";
const STATUS_LABEL: Record<Status, string> = {
  all: "Everyone", unprinted: "Not printed yet", claimed: "Claimed in the app", unclaimed: "Not claimed yet", voided: "Removed",
};
const EVENT_LABEL: Record<string, string> = {
  imported: "Added from the registration list", updated_by_import: "Updated from the registration list",
  added_at_desk: "Added at the desk", edited: "Details edited by staff", claimed: "Claimed on a phone",
  released: "Claim released by staff", code_regenerated: "New badge code issued", privacy_changed: "Changed privacy setting",
  profile_edited: "Edited own details", details_deleted: "Deleted own details", voided: "Removed by staff",
  restored: "Restored by staff", printed: "Badge printed", scanned_by_exhibitor: "Scanned by an exhibitor",
};
const PERSON_FIELDS: Array<[keyof Registrant & string, string]> = [
  ["firstName", "First name"], ["lastName", "Last name"], ["credentials", "Credentials"], ["practice", "Practice / company"],
  ["city", "City"], ["state", "State"], ["email", "Email (optional)"], ["phone", "Phone (optional)"], ["attendeeType", "Type"],
];
type PersonForm = Record<string, string>;
const emptyForm = (): PersonForm => ({ attendeeType: "Attendee" });

export function BadgesTab({ conferenceId }: { conferenceId: number }) {
  const { pin } = useAdmin();
  const { toast } = useToast();
  const [page, setPage] = useState<RegistrantPage | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Status>("all");
  const [pageNo, setPageNo] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [printOpen, setPrintOpen] = useState(false);
  const [form, setForm] = useState<{ mode: "add" | "edit"; id?: number; values: PersonForm; duplicates?: Array<{ firstName: string; lastName: string; practice?: string | null; city?: string | null }> } | null>(null);
  const [history, setHistory] = useState<{ person: Registrant; events: Array<{ event: string; actor: string; createdAt: string }> } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ q, status, page: String(pageNo), pageSize: "50" });
    try {
      setPage(await adminFetch<RegistrantPage>(`/registrants?${params}`, { conferenceId, pin }));
    } catch (e) {
      toast({ variant: "destructive", title: "Could not load the people list", description: (e as Error).message });
    }
  }, [conferenceId, pin, q, status, pageNo, toast]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  const printer = usePrintBadges(conferenceId, pin, () => { setSelected([]); void load(); });

  const act = async (person: Registrant, action: "release" | "new-code" | "void" | "restore", question: string) => {
    if (!window.confirm(question)) return;
    try {
      const updated = await adminFetch<Registrant>(`/registrants/${person.id}/${action}`, { conferenceId, pin, method: "POST" });
      toast({ title: "Done", description: action === "new-code" ? `New code ${updated.badgeCode}. Print a new badge; the old one no longer works.` : undefined });
      void load();
    } catch (e) {
      toast({ variant: "destructive", title: "That didn't work", description: (e as Error).message });
    }
  };

  const showHistory = async (person: Registrant) => {
    try {
      const res = await adminFetch<{ events: Array<{ event: string; actor: string; createdAt: string }> }>(`/registrants/${person.id}/events`, { conferenceId, pin });
      setHistory({ person, events: res.events });
    } catch (e) {
      toast({ variant: "destructive", title: "Could not load history", description: (e as Error).message });
    }
  };

  const save = async (andPrint: boolean, force = false) => {
    if (!form) return;
    const body: Record<string, unknown> = {};
    for (const [k] of PERSON_FIELDS) body[k] = form.values[k]?.trim() ? form.values[k].trim() : null;
    try {
      if (form.mode === "add") {
        const created = await adminFetch<Registrant>("/registrants", { conferenceId, pin, method: "POST", body: { ...body, force } });
        setForm(null);
        toast({ title: `${created.firstName} ${created.lastName} added`, description: `Badge code ${created.badgeCode}` });
        if (andPrint) void printer.start({ filter: "ids", ids: [created.id] }, "6up");
      } else {
        await adminFetch<Registrant>(`/registrants/${form.id}`, { conferenceId, pin, method: "PATCH", body });
        setForm(null);
        toast({ title: "Saved" });
      }
      void load();
    } catch (e) {
      if (e instanceof AdminApiError && e.data["code"] === "possible_duplicate") {
        setForm({ ...form, duplicates: e.data["possibleDuplicates"] as NonNullable<typeof form.duplicates> });
        return;
      }
      toast({ variant: "destructive", title: "Could not save", description: (e as Error).message });
    }
  };

  const exportCsv = async () => {
    try {
      saveBlob(await adminFetch<Blob>("/registrants/export", { conferenceId, pin, accept: "blob" }), `registrants-${conferenceId}.csv`);
    } catch (e) {
      toast({ variant: "destructive", title: "Could not download", description: (e as Error).message });
    }
  };

  const counts = page?.counts;
  const people = page?.people ?? [];
  const pages = page ? Math.max(1, Math.ceil(page.totalMatching / page.pageSize)) : 1;
  const toggle = (id: number) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        {[["People", counts?.total], ["Not printed yet", counts?.unprinted], ["Claimed in the app", counts?.claimed]].map(([label, n]) => (
          <Card key={label as string}><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle></CardHeader>
            <CardContent><p className="text-3xl font-bold">{n ?? "–"}</p></CardContent></Card>
        ))}
      </div>

      <BadgeImport conferenceId={conferenceId} pin={pin} onDone={load} />

      <Card>
        <CardHeader className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>People and badges</CardTitle>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setForm({ mode: "add", values: emptyForm() })}><UserPlus className="mr-2 h-4 w-4" />Add person</Button>
              <Button variant="outline" onClick={() => setPrintOpen(true)}><Printer className="mr-2 h-4 w-4" />Print badges</Button>
              <Button variant="outline" onClick={exportCsv}><Download className="mr-2 h-4 w-4" />Download list (CSV)</Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Input className="max-w-xs" placeholder="Search name, practice, email or badge code" value={q} onChange={(e) => { setQ(e.target.value); setPageNo(1); }} />
            <Select value={status} onValueChange={(v) => { setStatus(v as Status); setPageNo(1); }}>
              <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(STATUS_LABEL) as Status[]).map((s) => <SelectItem key={s} value={s}>{STATUS_LABEL[s]}</SelectItem>)}</SelectContent>
            </Select>
            {selected.length > 0 && <Button variant="ghost" onClick={() => setSelected([])}>Clear selection ({selected.length})</Button>}
          </div>
        </CardHeader>
        <CardContent>
          {people.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {page ? "Nobody matches. Upload the registration list or add a person." : "Loading…"}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8" />
                  <TableHead>Name</TableHead>
                  <TableHead>Practice</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Badge code</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {people.map((p) => (
                  <TableRow key={p.id} className={p.voidedAt ? "opacity-60" : undefined}>
                    <TableCell><Checkbox checked={selected.includes(p.id)} onCheckedChange={() => toggle(p.id)} aria-label={`Select ${p.firstName} ${p.lastName}`} /></TableCell>
                    <TableCell className="font-medium">{p.firstName} {p.lastName}{p.credentials ? `, ${p.credentials}` : ""}</TableCell>
                    <TableCell>{[p.practice, p.city].filter(Boolean).join(" · ")}</TableCell>
                    <TableCell>{p.attendeeType}</TableCell>
                    <TableCell className="font-mono">{p.badgeCode}</TableCell>
                    <TableCell className="space-x-1">
                      {p.voidedAt ? <Badge variant="outline">Removed</Badge> : <>
                        <Badge variant={p.claimedAt ? "default" : "secondary"}>{p.claimedAt ? "Claimed" : "Not claimed"}</Badge>
                        {!p.printedAt && <Badge variant="outline">Not printed</Badge>}
                        {p.source === "late_add" && <Badge variant="outline">Desk</Badge>}
                      </>}
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Actions"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setForm({ mode: "edit", id: p.id, values: Object.fromEntries(PERSON_FIELDS.map(([k]) => [k, String(p[k] ?? "")])) })}>Edit details</DropdownMenuItem>
                          {!p.voidedAt && <DropdownMenuItem onClick={() => void printer.start({ filter: "ids", ids: [p.id] }, "6up")}>Print this badge</DropdownMenuItem>}
                          <DropdownMenuItem onClick={() => void showHistory(p)}>History</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          {p.claimedAt && <DropdownMenuItem onClick={() => void act(p, "release", `Release ${p.firstName}'s claim? Their current phone stops working and they can claim the same badge on a new phone.`)}>Release claim (new phone)</DropdownMenuItem>}
                          {!p.voidedAt && <DropdownMenuItem onClick={() => void act(p, "new-code", `Issue a new code for ${p.firstName}? The printed badge stops working, the claim is released, and you need to print a new badge.`)}>Issue new code (lost badge)</DropdownMenuItem>}
                          {p.voidedAt
                            ? <DropdownMenuItem onClick={() => void act(p, "restore", `Restore ${p.firstName} ${p.lastName}?`)}>Restore</DropdownMenuItem>
                            : <DropdownMenuItem className="text-destructive" onClick={() => void act(p, "void", `Remove ${p.firstName} ${p.lastName}? They are hidden everywhere and their badge stops working. You can restore them later.`)}>Remove</DropdownMenuItem>}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {pages > 1 && (
            <div className="mt-4 flex items-center justify-end gap-2 text-sm">
              <Button variant="outline" size="sm" disabled={pageNo <= 1} onClick={() => setPageNo((n) => n - 1)}>Previous</Button>
              <span>Page {pageNo} of {pages}</span>
              <Button variant="outline" size="sm" disabled={pageNo >= pages} onClick={() => setPageNo((n) => n + 1)}>Next</Button>
            </div>
          )}
        </CardContent>
      </Card>

      <PrintBadgesDialog open={printOpen} onOpenChange={setPrintOpen} selectedIds={selected} onStart={(r, l, t) => void printer.start(r, l, t)} />
      {printer.view}

      <Dialog open={!!form} onOpenChange={(v) => !v && setForm(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{form?.mode === "add" ? "Add person" : "Edit details"}</DialogTitle>
            <DialogDescription>{form?.mode === "add" ? "For late registrants at the desk. The badge code is made automatically." : "Fix typos. The badge code does not change."}</DialogDescription>
          </DialogHeader>
          {form && (
            <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); void save(form.mode === "add"); }}>
              {PERSON_FIELDS.map(([k, label]) => (
                <div key={k} className={k === "practice" || k === "email" ? "col-span-2 space-y-1" : "space-y-1"}>
                  <Label htmlFor={`p-${k}`}>{label}</Label>
                  <Input id={`p-${k}`} value={form.values[k] ?? ""} autoFocus={k === "firstName"}
                    onChange={(e) => setForm({ ...form, duplicates: undefined, values: { ...form.values, [k]: e.target.value } })} />
                </div>
              ))}
              {form.duplicates && (
                <div className="col-span-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
                  <p className="font-medium">Someone with this name is already on the list:</p>
                  {form.duplicates.map((d, i) => <p key={i}>{d.firstName} {d.lastName}{d.practice ? `, ${d.practice}` : ""}{d.city ? `, ${d.city}` : ""}</p>)}
                  <p className="mt-1">If it is the same person, search for them and print their badge instead.</p>
                </div>
              )}
              <DialogFooter className="col-span-2 mt-2 gap-2">
                <Button type="button" variant="outline" onClick={() => setForm(null)}>Cancel</Button>
                {form.mode === "add" ? (
                  form.duplicates
                    ? <Button type="button" onClick={() => void save(true, true)}>Add anyway and print badge</Button>
                    : <>
                        <Button type="button" variant="outline" onClick={() => void save(false)}>Add</Button>
                        <Button type="submit">Add and print badge</Button>
                      </>
                ) : <Button type="submit">Save</Button>}
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!history} onOpenChange={(v) => !v && setHistory(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>History: {history?.person.firstName} {history?.person.lastName}</DialogTitle>
            <DialogDescription>Use this to answer "why doesn't my badge work?"</DialogDescription>
          </DialogHeader>
          <div className="max-h-80 space-y-1 overflow-auto text-sm">
            {history?.events.length === 0 && <p className="text-muted-foreground">Nothing yet.</p>}
            {history?.events.map((e, i) => (
              <div key={i} className="flex justify-between gap-4 border-b py-1 last:border-0">
                <span>{EVENT_LABEL[e.event] ?? e.event}</span>
                <span className="text-muted-foreground">{new Date(e.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
