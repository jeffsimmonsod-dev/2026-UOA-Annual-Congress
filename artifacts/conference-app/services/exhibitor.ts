import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import conferenceConfig from "@/conference.config";
import type { SharedCard } from "@/utils/privacy";
import type { LeadRating, QueuedLead } from "@/utils/leadQueue";
import { apiFetchWithTimeout } from "./apiFetch";
import { API_BASE } from "./badge";

/*
 * Exhibitor mode (Release 2 spec 6.2 to 6.5). The exhibitor's own access code
 * (never the admin PIN) gives a signed session, stored on this phone. Leads
 * are stored by the server per company; this phone only keeps the session
 * and any scans waiting to be sent.
 */

const SESSION_KEY = `uoa_exhibitor_session_${conferenceConfig.conferenceId}`;
const QUEUE_KEY = `uoa_exhibitor_lead_queue_${conferenceConfig.conferenceId}`;

export interface ExhibitorSession {
  token: string;
  companyName: string;
  agreementAccepted: boolean;
  agreementVersion: string;
  exportDeadline: string | null;
}

export interface LeadAgreement {
  version: string;
  title: string;
  subtitle: string;
  intro: string;
  items: ReadonlyArray<{ heading: string; text: string }>;
  checkboxLabel: string;
}

export interface Lead {
  id: number;
  firstName: string;
  lastName: string;
  credentials: string | null;
  practice: string | null;
  city: string | null;
  email: string | null;
  phone: string | null;
  privacyLevelAtScan: "name" | "full";
  note: string | null;
  rating: LeadRating | null;
  scannedAt: string;
  updatedAt: string;
}

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = Platform.OS === "web" ? (typeof localStorage === "undefined" ? null : localStorage.getItem(key)) : await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  const raw = value === null ? null : JSON.stringify(value);
  if (Platform.OS === "web") {
    if (typeof localStorage === "undefined") return;
    if (raw === null) localStorage.removeItem(key);
    else localStorage.setItem(key, raw);
    return;
  }
  if (raw === null) await AsyncStorage.removeItem(key);
  else await AsyncStorage.setItem(key, raw);
}

export const loadExhibitorSession = () => readJson<ExhibitorSession>(SESSION_KEY);
export const saveExhibitorSession = (s: ExhibitorSession | null) => writeJson(SESSION_KEY, s);
export const loadLeadQueue = async () => (await readJson<QueuedLead[]>(QUEUE_KEY)) ?? [];
export const saveLeadQueue = (q: QueuedLead[]) => writeJson(QUEUE_KEY, q);

export class ExhibitorApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "ExhibitorApiError";
  }
  get offline(): boolean {
    return this.status === 0;
  }
  /** Signed out on the server (logged out elsewhere, code regenerated, account disabled). */
  get sessionInvalid(): boolean {
    return this.status === 401 || (this.status === 403 && this.code === "exhibitor_access_closed");
  }
}

const OFFLINE = "Can't reach the conference server. Check your connection and try again.";

async function request(path: string, options: RequestInit & { token?: string } = {}, timeoutMs = 15_000): Promise<Response> {
  const { token, ...init } = options;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers["X-Exhibitor-Token"] = token;
  try {
    return await apiFetchWithTimeout(`${API_BASE}/api${path}`, { ...init, headers }, timeoutMs);
  } catch {
    throw new ExhibitorApiError(OFFLINE, 0, "offline");
  }
}

async function call<T>(path: string, options: RequestInit & { token?: string } = {}, timeoutMs?: number): Promise<T> {
  const res = await request(path, options, timeoutMs);
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ExhibitorApiError(
      typeof data["error"] === "string" ? (data["error"] as string) : `Something went wrong (error ${res.status}).`,
      res.status,
      typeof data["code"] === "string" ? (data["code"] as string) : null,
    );
  }
  return data as T;
}

export async function exhibitorLogin(code: string): Promise<ExhibitorSession> {
  const data = await call<{ exhibitorToken: string; companyName: string; agreementAccepted: boolean; agreementVersion: string; exportDeadline: string | null }>(
    "/exhibitor/login",
    { method: "POST", body: JSON.stringify({ code }) },
  );
  return {
    token: data.exhibitorToken,
    companyName: data.companyName,
    agreementAccepted: data.agreementAccepted,
    agreementVersion: data.agreementVersion,
    exportDeadline: data.exportDeadline ?? null,
  };
}

export function exhibitorMe(token: string) {
  return call<{ companyName: string; agreementAccepted: boolean; agreementVersion: string; scanningOpen: boolean; exportDeadline: string | null }>(
    "/exhibitor/me",
    { token },
  );
}

export async function exhibitorLogout(token: string): Promise<void> {
  await call("/exhibitor/logout", { method: "POST", token, body: JSON.stringify({}) });
}

export function fetchAgreement(): Promise<LeadAgreement> {
  return call("/exhibitor/agreement");
}

export function acceptAgreement(token: string, version: string) {
  return call<{ agreementAccepted: boolean; agreementVersion: string }>("/exhibitor/agreement/accept", {
    method: "POST",
    token,
    body: JSON.stringify({ version, agreed: true }),
  });
}

export type LeadScanResult = { saved: true; card: SharedCard; lead: Lead } | { saved: false; card: SharedCard };

/** Scan + save. The server applies the attendee's privacy level now; Hidden stores nothing. */
export function submitLead(token: string, lead: { code: string; note?: string | null; rating?: LeadRating | null }): Promise<LeadScanResult> {
  return call("/exhibitor/leads", {
    method: "POST",
    token,
    body: JSON.stringify({ code: lead.code, note: lead.note ?? undefined, rating: lead.rating ?? undefined }),
  });
}

/** Raw response for the offline queue (it needs the status, not an exception). */
export async function submitQueuedLead(token: string, lead: QueuedLead): Promise<{ status: number; code: string | null }> {
  try {
    const res = await request("/exhibitor/leads", {
      method: "POST",
      token,
      body: JSON.stringify({ code: lead.payload, note: lead.note ?? undefined, rating: lead.rating ?? undefined }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, code: typeof data["code"] === "string" ? (data["code"] as string) : null };
  } catch {
    return { status: 0, code: "offline" };
  }
}

export async function fetchLeads(token: string): Promise<{ leads: Lead[]; agreement: LeadAgreement }> {
  return call("/exhibitor/leads", { token });
}

export function updateLead(token: string, id: number, patch: { note?: string | null; rating?: LeadRating | null }): Promise<Lead> {
  return call(`/exhibitor/leads/${id}`, { method: "PATCH", token, body: JSON.stringify(patch) });
}

/** The CSV made by the server (spreadsheet-safe; columns from spec 6.4). */
export async function fetchLeadsCsv(token: string): Promise<string> {
  const res = await request("/exhibitor/leads/export", { token }, 60_000);
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw new ExhibitorApiError(
      typeof data["error"] === "string" ? (data["error"] as string) : `Export failed (error ${res.status}).`,
      res.status,
      typeof data["code"] === "string" ? (data["code"] as string) : null,
    );
  }
  return res.text();
}
