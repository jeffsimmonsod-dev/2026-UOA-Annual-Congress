/*
 * "Join or renew UOA membership" and "Donate to the UOA PAC" settings (app
 * 2.4.0): additive, all nullable columns on `conferences`. Links open in the
 * phone's browser; the app never takes a payment.
 */
import type { Pool } from "pg";
import { parseSlidesUrl } from "./slidesUrl";

export const SUPPORT_FIELDS = {
  membershipUrl: "membership_url",
  membershipButtonText: "membership_button_text",
  membershipMessage: "membership_message",
  pacUrl: "pac_url",
  pacButtonText: "pac_button_text",
  pacMessage: "pac_message",
} as const;
type SupportField = keyof typeof SUPPORT_FIELDS;

const LABEL: Record<SupportField, string> = {
  membershipUrl: "The membership link", membershipButtonText: "The membership button text", membershipMessage: "The membership message",
  pacUrl: "The PAC donation link", pacButtonText: "The PAC button text", pacMessage: "The PAC message",
};

export async function ensureSupportColumns(pool: Pick<Pool, "query">): Promise<void> {
  await pool.query(`
    ALTER TABLE conferences
      ADD COLUMN IF NOT EXISTS membership_url TEXT,
      ADD COLUMN IF NOT EXISTS membership_button_text TEXT,
      ADD COLUMN IF NOT EXISTS membership_message TEXT,
      ADD COLUMN IF NOT EXISTS pac_url TEXT,
      ADD COLUMN IF NOT EXISTS pac_button_text TEXT,
      ADD COLUMN IF NOT EXISTS pac_message TEXT,
      ADD COLUMN IF NOT EXISTS support_card_on_home BOOLEAN NOT NULL DEFAULT FALSE
  `);
}

/** Checks one setting. Blank clears it (the button is then hidden). */
export function parseSupportField(field: SupportField, value: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: `${LABEL[field]} must be text` };
  if (field === "membershipUrl" || field === "pacUrl") {
    const link = parseSlidesUrl(value);
    return link.ok ? { ok: true, value: link.url } : { ok: false, error: `${LABEL[field]} must be a full web address starting with https://` };
  }
  const text = value.trim();
  const max = field.endsWith("ButtonText") ? 40 : 300;
  return text.length <= max ? { ok: true, value: text || null } : { ok: false, error: `${LABEL[field]} can be up to ${max} characters` };
}

export function supportConfig(row: Record<string, unknown>) {
  const config = Object.fromEntries(Object.entries(SUPPORT_FIELDS).map(([key, column]) => [key, row[column] ?? null]));
  return { ...config, supportCardOnHome: row["support_card_on_home"] === true };
}
