import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetConferenceConfigQueryKey, type ConferenceConfig } from "@workspace/api-client-react";
import { useAdmin } from "@/hooks/use-admin";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { adminFetch } from "@/lib/adminApi";

const SECTIONS = [
  { title: "Membership", url: "membershipUrl", button: "membershipButtonText", message: "membershipMessage", defaultButton: "Join or renew UOA membership" },
  { title: "PAC", url: "pacUrl", button: "pacButtonText", message: "pacMessage", defaultButton: "Donate to the UOA PAC" },
] as const;
type Field = (typeof SECTIONS)[number]["url" | "button" | "message"];
type Values = Record<Field, string> & { supportCardOnHome: boolean };

const fromConfig = (c: ConferenceConfig): Values => ({
  membershipUrl: c.membershipUrl ?? "", membershipButtonText: c.membershipButtonText ?? "", membershipMessage: c.membershipMessage ?? "",
  pacUrl: c.pacUrl ?? "", pacButtonText: c.pacButtonText ?? "", pacMessage: c.pacMessage ?? "", supportCardOnHome: c.supportCardOnHome ?? false,
});

/** "Join or renew" and "Donate to the PAC" buttons in the app (2.4.0). Saved on its own. */
export function SupportLinksCard({ conferenceId, config }: { conferenceId: number; config: ConferenceConfig }) {
  const { pin } = useAdmin();
  const { toast } = useToast();
  const client = useQueryClient();
  const [values, setValues] = useState(() => fromConfig(config));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (!dirty) setValues(fromConfig(config)); }, [config, dirty]);
  const set = (change: Partial<Values>) => { setDirty(true); setValues((v) => ({ ...v, ...change })); };

  const save = async () => {
    setSaving(true);
    try {
      await adminFetch(`/conferences/${conferenceId}`, { conferenceId, pin, method: "PATCH", body: values });
      await client.invalidateQueries({ queryKey: getGetConferenceConfigQueryKey(conferenceId) });
      setDirty(false);
      toast({ title: "Membership and PAC links saved" });
    } catch (e) {
      toast({ variant: "destructive", title: "Could not save", description: (e as Error).message });
    } finally { setSaving(false); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Membership and PAC links</CardTitle>
        <CardDescription>A card on the app's More tab (app 2.4.0 and later). Each button opens your web page in the phone's browser; the app never takes a payment. Leave an address blank to hide its button.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="grid gap-6 md:grid-cols-2">
            {SECTIONS.map((s) => (
              <fieldset key={s.title} className="space-y-3">
                <legend className="mb-1 font-semibold">{s.title}</legend>
                <div className="space-y-1.5"><Label htmlFor={s.url}>Web address</Label>
                  <Input id={s.url} inputMode="url" placeholder="https://" value={values[s.url]} onChange={(e) => set({ [s.url]: e.target.value })} /></div>
                <div className="space-y-1.5"><Label htmlFor={s.button}>Button text</Label>
                  <Input id={s.button} maxLength={40} placeholder={s.defaultButton} value={values[s.button]} onChange={(e) => set({ [s.button]: e.target.value })} /></div>
                <div className="space-y-1.5"><Label htmlFor={s.message}>Short message above the button</Label>
                  <Textarea id={s.message} maxLength={300} rows={3} value={values[s.message]} onChange={(e) => set({ [s.message]: e.target.value })} /></div>
              </fieldset>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4">
            <div className="space-y-0.5"><Label htmlFor="support-home" className="text-base">Also show a small card on the home screen</Label>
              <p className="text-sm text-muted-foreground">Off: the card is only on the More tab.</p></div>
            <Switch id="support-home" checked={values.supportCardOnHome} onCheckedChange={(on) => set({ supportCardOnHome: on })} />
          </div>
          <div className="flex justify-end"><Button type="submit" disabled={saving || !dirty}>{saving ? "Saving…" : "Save links"}</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}
