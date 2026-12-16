import { useRef, useState } from "react";
import type { RegistrantImportResult, RegistrantImportRow } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { adminFetch } from "@/lib/adminApi";
import {
  FIELD_LABELS, autoMap, chunk, mappingProblem, parseCsv, toImportRows,
  type ParsedCsv, type RegistrantField,
} from "@/lib/registrantCsv";
import { AlertCircle, Upload } from "lucide-react";
import { plural } from "@/lib/badgeLayout";

/*
 * Registration-list upload (spec 3.4): choose a CSV, check the column
 * matching, see what will happen ("290 new, 20 updates, 2 skipped, 3 possible
 * duplicates"), then Confirm. Nothing is saved before Confirm.
 */
const BATCH = 500;
const IGNORE = "__ignore";

type Totals = RegistrantImportResult["counts"];
interface Problem { row: number; message: string }

function addCounts(a: Totals | null, b: Totals): Totals {
  if (!a) return { ...b };
  const out = { ...a };
  for (const k of Object.keys(b) as Array<keyof Totals>) out[k] = (a[k] ?? 0) + (b[k] ?? 0);
  return out;
}

export function BadgeImport({ conferenceId, pin, onDone }: { conferenceId: number; pin: string | null; onDone: () => void }) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [csv, setCsv] = useState<ParsedCsv | null>(null);
  const [mapping, setMapping] = useState<Array<RegistrantField | null>>([]);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ counts: Totals; problems: Problem[]; inFileDuplicates: number } | null>(null);
  const [busy, setBusy] = useState<"checking" | "saving" | null>(null);

  const reset = () => {
    setFileName(null); setCsv(null); setMapping([]); setError(null); setPreview(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const onFile = (file: File) => {
    reset();
    setFileName(file.name);
    file.text().then((text) => {
      const parsed = parseCsv(text);
      if (!parsed.ok) { setError(parsed.error); return; }
      setCsv(parsed.csv);
      setMapping(autoMap(parsed.csv.headers));
    });
  };

  const rowsForServer = () => (csv ? toImportRows(csv, mapping) : []);

  /** Sends the file in batches to the preview (or commit) endpoint and adds up the results. */
  const send = async (step: "preview" | "commit") => {
    const batches = chunk(rowsForServer(), BATCH);
    let counts: Totals | null = null;
    const problems: Problem[] = [];
    const seenKeys = new Map<string, number>();
    let inFileDuplicates = 0;
    for (const [b, rows] of batches.entries()) {
      const res = await adminFetch<RegistrantImportResult>(`/registrants/import/${step}`, { conferenceId, pin, method: "POST", body: { rows } });
      counts = addCounts(counts, res.counts);
      res.rows.forEach((r: RegistrantImportRow) => {
        const fileRow = b * BATCH + r.index + 2; // +1 header, +1 to count from 1
        if (r.status === "skipped") problems.push({ row: fileRow, message: r.error ?? "Skipped" });
        // The same person in two different batches is only visible here.
        if (r.matchKey && r.status === "new") {
          if (seenKeys.has(r.matchKey)) inFileDuplicates++;
          else seenKeys.set(r.matchKey, fileRow);
        }
      });
    }
    return { counts: counts!, problems, inFileDuplicates };
  };

  const check = async () => {
    const problem = mappingProblem(mapping);
    if (problem) { setError(problem); return; }
    setError(null); setBusy("checking");
    try { setPreview(await send("preview")); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  };

  const confirm = async () => {
    setBusy("saving");
    try {
      const result = await send("commit");
      toast({ title: "Registration list saved", description: `${result.counts.new} new badges, ${result.counts.update} people updated.` });
      reset();
      onDone();
    } catch (e) {
      toast({ variant: "destructive", title: "Upload stopped", description: `${(e as Error).message} Batches already saved stay saved; uploading the same file again is safe.` });
    } finally { setBusy(null); }
  };

  const c = preview?.counts;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Upload registration list</CardTitle>
        <CardDescription>
          Choose a CSV file (in Excel: File, Save As, CSV). Only names are required; email, phone, practice, city, state,
          credentials and registration type are used when the file has them. Uploading an updated list never makes a second
          badge for the same person and never removes anyone.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={!!busy}>
            <Upload className="mr-2 h-4 w-4" />Choose CSV file
          </Button>
          {fileName && <span className="text-sm text-muted-foreground">{fileName}{csv ? ` · ${csv.rows.length} rows` : ""}</span>}
          {fileName && <Button variant="ghost" size="sm" onClick={reset} disabled={!!busy}>Clear</Button>}
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span>
          </div>
        )}

        {csv && !preview && (
          <div className="space-y-3">
            <p className="text-sm font-medium">Check which column is which</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {csv.headers.map((h, i) => (
                <div key={`${h}-${i}`} className="flex items-center gap-2 rounded-md border p-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{h || `(column ${i + 1})`}</p>
                    <p className="truncate text-xs text-muted-foreground">e.g. {csv.rows[0]?.[i] || "(blank)"}</p>
                  </div>
                  <Select
                    value={mapping[i] ?? IGNORE}
                    onValueChange={(v) => setMapping((m) => m.map((x, j) => (j === i ? (v === IGNORE ? null : (v as RegistrantField)) : x)))}
                  >
                    <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={IGNORE}>Don't use</SelectItem>
                      {(Object.keys(FIELD_LABELS) as RegistrantField[]).map((f) => <SelectItem key={f} value={f}>{FIELD_LABELS[f]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
            <Button onClick={check} disabled={!!busy}>{busy === "checking" ? "Checking…" : "Check the file"}</Button>
          </div>
        )}

        {c && preview && (
          <div className="space-y-3 rounded-md border bg-muted/30 p-4">
            <p className="font-medium">
              {plural(c.total, "row")}: {c.new - preview.inFileDuplicates} new, {c.update} will update existing people, {c.unchanged} already up to date,{" "}
              {c.skipped} skipped. {plural(c.possibleDuplicates, "possible duplicate")}.
            </p>
            {(c.duplicate_in_file > 0 || preview.inFileDuplicates > 0) && (
              <p className="text-sm text-muted-foreground">
                {c.duplicate_in_file + preview.inFileDuplicates === 1
                  ? "1 row is a person already listed earlier in this file; it is merged, not given a second badge."
                  : `${c.duplicate_in_file + preview.inFileDuplicates} rows are people already listed earlier in this file; they are merged, not given second badges.`}
              </p>
            )}
            {c.possibleDuplicates > 0 && (
              <p className="text-sm text-muted-foreground">
                Possible duplicates have the same name as someone else but a different email or practice. They get their own badge;
                check them in the people list afterwards and remove one if it is the same person.
              </p>
            )}
            {preview.problems.length > 0 && (
              <div className="max-h-40 overflow-auto rounded border bg-background p-2 text-sm">
                {preview.problems.slice(0, 200).map((p) => <div key={p.row}>Row {p.row}: {p.message}</div>)}
              </div>
            )}
            <div className="flex gap-2">
              <Button onClick={confirm} disabled={!!busy || (c.new === 0 && c.update === 0)}>
                {busy === "saving" ? "Saving…" : "Confirm and save"}
              </Button>
              <Button variant="outline" onClick={() => setPreview(null)} disabled={!!busy}>Back</Button>
            </div>
            <p className="text-xs text-muted-foreground">Nothing has been saved yet.</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
