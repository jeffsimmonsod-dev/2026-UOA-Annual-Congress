import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import conferenceConfig from "@/conference.config";
import type { PrivacyLevel, SharedCard } from "@/utils/privacy";
import { apiFetchWithTimeout } from "./apiFetch";

/*
 * Badge identity on this phone (Release 2 spec 3.6, 5): the signed attendee
 * session from claiming a badge, plus a cached copy of "me" so My QR works
 * with no network (spec 3.6 point 8).
 *
 * NOT the exhibit hall passport: that keeps its own `@<id>/attendeeToken`
 * (anonymous raffle token) and is untouched. Keys include the conference id.
 */

export const API_BASE = conferenceConfig.apiBaseUrl || `https://${process.env.EXPO_PUBLIC_DOMAIN}`;
const STORAGE_KEY = `uoa_badge_session_${conferenceConfig.conferenceId}`;

/** The attendee's own record, as GET /api/attendee/me returns it (only ever sent to their own session). */
export interface BadgeMe {
  firstName: string;
  lastName: string;
  credentials: string | null;
  practice: string | null;
  city: string | null;
  state: string | null;
  email: string | null;
  phone: string | null;
  attendeeType: string | null;
  privacyLevel: PrivacyLevel;
  privacyConfirmed: boolean;
  badgeCode: string;
  qrPayload: string;
}

export interface StoredBadge {
  token: string;
  me: BadgeMe;
  savedAt: number;
}

async function readRaw(key: string): Promise<string | null> {
  if (Platform.OS === "web") return typeof localStorage === "undefined" ? null : localStorage.getItem(key);
  return AsyncStorage.getItem(key);
}

async function writeRaw(key: string, value: string | null): Promise<void> {
  if (Platform.OS === "web") {
    if (typeof localStorage === "undefined") return;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return;
  }
  if (value === null) await AsyncStorage.removeItem(key);
  else await AsyncStorage.setItem(key, value);
}

export async function loadStoredBadge(): Promise<StoredBadge | null> {
  try {
    const raw = await readRaw(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredBadge;
    return parsed && typeof parsed.token === "string" && parsed.me ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveStoredBadge(badge: StoredBadge | null): Promise<void> {
  await writeRaw(STORAGE_KEY, badge ? JSON.stringify(badge) : null);
}

/** Error from the badge API, with the server's plain-language message. */
export class BadgeApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "BadgeApiError";
  }
  /** The desk released this badge, or the session is no longer valid: the phone should forget it. */
  get sessionInvalid(): boolean {
    return this.status === 401 && this.code === "no_attendee_session";
  }
}

const OFFLINE_MESSAGE = "Can't reach the conference server. Check your connection and try again.";

async function call<T>(path: string, options: RequestInit & { token?: string } = {}, timeoutMs = 15_000): Promise<T> {
  const { token, ...init } = options;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers["X-Attendee-Token"] = token;
  let res: Response;
  try {
    res = await apiFetchWithTimeout(`${API_BASE}/api${path}`, { ...init, headers }, timeoutMs);
  } catch {
    throw new BadgeApiError(OFFLINE_MESSAGE, 0, "offline");
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message = typeof data["error"] === "string" ? (data["error"] as string) : `Something went wrong (error ${res.status}).`;
    throw new BadgeApiError(message, res.status, typeof data["code"] === "string" ? (data["code"] as string) : null);
  }
  return data as T;
}

/** "Hi, <name>. Is this you?" Writes nothing. `code` is a scanned payload or a typed code. */
export function lookupBadge(code: string): Promise<{ firstName: string; lastName: string }> {
  return call("/badges/lookup", { method: "POST", body: JSON.stringify({ code }) });
}

/** Claims the badge for this phone. One badge, one phone. */
export function claimBadge(code: string): Promise<{ attendeeToken: string; me: BadgeMe }> {
  return call("/badges/claim", { method: "POST", body: JSON.stringify({ code }) });
}

export function fetchMe(token: string): Promise<BadgeMe> {
  return call("/attendee/me", { token });
}

export function savePrivacy(token: string, level: PrivacyLevel): Promise<BadgeMe> {
  return call("/attendee/privacy", { method: "PUT", token, body: JSON.stringify({ level }) });
}

export type ProfileFields = Partial<Record<"practice" | "city" | "phone" | "email", string>>;

export function saveProfile(token: string, fields: ProfileFields): Promise<BadgeMe> {
  return call("/attendee/profile", { method: "PATCH", token, body: JSON.stringify(fields) });
}

/** Spec 5.6: Hidden + clear email, phone, practice and city. Name stays. */
export function deleteMyDetails(token: string): Promise<BadgeMe> {
  return call("/attendee/delete-details", { method: "POST", token, body: JSON.stringify({}) });
}

export interface DirectoryPerson {
  id: number;
  card: SharedCard;
}

export async function fetchDirectory(token: string, q: string, page: number): Promise<{ people: DirectoryPerson[]; hasMore: boolean }> {
  const params = new URLSearchParams({ page: String(page) });
  if (q.trim()) params.set("q", q.trim());
  const data = await call<{ people: Array<{ id: number } & SharedCard>; hasMore: boolean }>(`/attendee/directory?${params}`, { token });
  return {
    people: data.people.map(({ id, ...card }) => ({ id, card: card as SharedCard })),
    hasMore: !!data.hasMore,
  };
}

/** Scan another attendee: their card, by their privacy level. */
export function scanAttendee(token: string, code: string): Promise<SharedCard> {
  return call("/attendee/scan", { method: "POST", token, body: JSON.stringify({ code }) });
}

export interface ScannedMeEntry {
  kind: "exhibitor" | "attendee";
  name: string;
  scannedAt: string;
}

export async function fetchScannedMe(token: string): Promise<ScannedMeEntry[]> {
  const data = await call<{ scans: ScannedMeEntry[] }>("/attendee/scanned-me", { token });
  return data.scans ?? [];
}
