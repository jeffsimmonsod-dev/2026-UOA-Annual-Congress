import type { CommunityPoll } from "@workspace/api-client-react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export interface CommunityReport {
  id: string | number;
  type: string;
  targetId: string | number;
  reason: string;
  reporterName: string;
  createdAt: string;
  status: string;
}

export interface CommunityContent {
  type: string;
  id: string | number;
  body: string;
  authorName: string;
  sessionToken: string;
  objectPath?: string | null;
  /** Other photos of the same post (app 2.3.0+). */
  extraObjectPaths?: string[];
  /** The post's poll with full results (app 2.4.0+). */
  poll?: CommunityPoll | null;
  hidden: boolean;
  createdAt: string;
}

export interface CommunityUser {
  sessionToken: string;
  name: string;
  restricted: boolean;
}

export interface CommunityAdminData {
  reports: CommunityReport[];
  content: CommunityContent[];
  users: CommunityUser[];
  cutoffAt: string | null;
}

export interface CommunityAdminAction {
  id: number;
  action: string;
  targetType: string;
  targetId: string;
  previousValue: string | null;
  newValue: string | null;
  reason: string;
  actorLabel: string;
  createdAt: string;
}

interface ActionPage {
  actions: CommunityAdminAction[];
  nextBefore: number | null;
}

const key = (conferenceId: number, pin: string) => ["community-admin", conferenceId, pin] as const;
const actionsKey = (conferenceId: number, pin: string) => ["community-admin-actions", conferenceId, pin] as const;
const headers = (conferenceId: number, pin: string, operatorSession?: string) => ({
  "X-Conference-Id": String(conferenceId),
  "X-Admin-Pin": pin,
  ...(operatorSession ? { "X-Operator-Session": operatorSession } : {}),
});

async function request<T>(path: string, conferenceId: number, pin: string, method = "GET", data?: unknown, operatorSession?: string): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: "include",
    headers: { ...headers(conferenceId, pin, operatorSession), ...(data !== undefined ? { "Content-Type": "application/json" } : {}) },
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null) as { error?: string; message?: string } | null;
    throw new Error(detail?.error || detail?.message || `Request failed (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function useCommunityAdmin(conferenceId: number, pin: string) {
  return useQuery({
    queryKey: key(conferenceId, pin),
    queryFn: () => request<CommunityAdminData>("/api/community/admin", conferenceId, pin),
    enabled: !!conferenceId && !!pin,
    refetchInterval: 30000,
  });
}

export function useCommunityAdminActions(conferenceId: number, pin: string) {
  return useInfiniteQuery({
    queryKey: actionsKey(conferenceId, pin),
    queryFn: ({ pageParam }) => request<ActionPage>(
      `/api/community/admin/actions${pageParam === null ? "" : `?before=${pageParam}`}`, conferenceId, pin,
    ),
    initialPageParam: null as number | null,
    getNextPageParam: page => page.nextBefore ?? undefined,
    enabled: !!conferenceId && !!pin,
    refetchInterval: 30000,
  });
}

export async function getCommunityActionsCsv(conferenceId: number, pin: string): Promise<Blob> {
  const response = await fetch("/api/community/admin/actions/export", {
    credentials: "include",
    headers: headers(conferenceId, pin),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(detail?.error || `Export failed (${response.status})`);
  }
  return response.blob();
}

export function useCommunityActions(conferenceId: number, pin: string, operatorSession: string) {
  const client = useQueryClient();
  const refresh = () => {
    void client.invalidateQueries({ queryKey: key(conferenceId, pin) });
    void client.invalidateQueries({ queryKey: actionsKey(conferenceId, pin) });
  };
  const content = useMutation({
    mutationFn: (data: { type: string; id: string | number; hidden: boolean; reason: string }) =>
      request<unknown>("/api/community/admin/content", conferenceId, pin, "PATCH", data, operatorSession),
    onSuccess: refresh,
  });
  const users = useMutation({
    mutationFn: (data: { sessionToken: string; restricted: boolean; reason: string }) =>
      request<unknown>("/api/community/admin/users", conferenceId, pin, "PATCH", data, operatorSession),
    onSuccess: refresh,
  });
  const reports = useMutation({
    mutationFn: (data: { id: string | number; status: "dismissed" | "resolved"; reason: string }) =>
      request<unknown>(`/api/community/admin/reports/${encodeURIComponent(data.id)}`, conferenceId, pin, "PATCH", { status: data.status, reason: data.reason }, operatorSession),
    onSuccess: refresh,
  });
  const settings = useMutation({
    mutationFn: (data: { cutoffAt: string | null; reason: string }) =>
      request<{ cutoffAt: string | null }>("/api/community/admin/settings", conferenceId, pin, "PATCH", data, operatorSession),
    onSuccess: (result) => {
      client.setQueryData<CommunityAdminData>(key(conferenceId, pin), old => old ? { ...old, cutoffAt: result.cutoffAt } : old);
      void client.invalidateQueries({ queryKey: actionsKey(conferenceId, pin) });
    },
  });
  const closePoll = useMutation({
    mutationFn: (data: { id: number; reason: string }) =>
      request<unknown>(`/api/community/admin/polls/${data.id}/close`, conferenceId, pin, "POST", { reason: data.reason }, operatorSession),
    onSuccess: refresh,
  });
  return { content, users, reports, settings, closePoll };
}

export interface AdminLeaderboard {
  leaders: { name: string; points: number; rank: number; sessionToken: string }[];
  cutoffAt: string | null;
}

export async function getCommunityLeaderboard(conferenceId: number, pin: string): Promise<AdminLeaderboard> {
  return request<AdminLeaderboard>("/api/community/admin/leaderboard", conferenceId, pin);
}
