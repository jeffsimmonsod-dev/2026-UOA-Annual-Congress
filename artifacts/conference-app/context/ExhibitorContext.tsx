import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  ExhibitorApiError,
  acceptAgreement,
  exhibitorLogin,
  exhibitorLogout,
  exhibitorMe,
  loadExhibitorSession,
  loadLeadQueue,
  saveExhibitorSession,
  saveLeadQueue,
  submitQueuedLead,
  type ExhibitorSession,
} from "@/services/exhibitor";
import { enqueueLead, outcomeFor, signOutExhibitor, type QueuedLead } from "@/utils/leadQueue";

/*
 * Exhibitor mode on this phone (Release 2 spec 6.2 to 6.5): the session from
 * the company access code, whether the current lead-use agreement is
 * accepted, and scans waiting to be sent (offline queue, spec 6.3).
 */

interface ExhibitorContextValue {
  loaded: boolean;
  session: ExhibitorSession | null;
  /** Set when the server signed this phone out (code regenerated, account disabled, access ended). */
  signedOutNotice: string | null;
  clearSignedOutNotice(): void;
  pendingCount: number;
  sending: boolean;
  login(code: string): Promise<ExhibitorSession>;
  logout(): Promise<void>;
  accept(version: string): Promise<void>;
  queue(lead: QueuedLead): Promise<void>;
  /** Sends queued scans. Returns how many are still waiting. */
  flush(): Promise<number>;
  /** Runs an exhibitor API call; signs the phone out if the session ended. */
  withToken<T>(fn: (token: string) => Promise<T>): Promise<T>;
}

const ExhibitorContext = createContext<ExhibitorContextValue | null>(null);

export function ExhibitorProvider({ children }: { children: React.ReactNode }) {
  const [loaded, setLoaded] = useState(false);
  const [session, setSession] = useState<ExhibitorSession | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [sending, setSending] = useState(false);
  const [signedOutNotice, setSignedOutNotice] = useState<string | null>(null);
  const sessionRef = useRef<ExhibitorSession | null>(null);
  sessionRef.current = session;
  const flushing = useRef(false);
  /** Bumped by a manual logout, so a send that was already running can't put the cleared scans back. */
  const logouts = useRef(0);

  const store = useCallback(async (next: ExhibitorSession | null) => {
    sessionRef.current = next;
    setSession(next);
    await saveExhibitorSession(next);
  }, []);

  const withToken = useCallback(
    async <T,>(fn: (token: string) => Promise<T>): Promise<T> => {
      const current = sessionRef.current;
      if (!current) throw new ExhibitorApiError("Please sign in with your exhibitor access code.", 401, "exhibitor_session_invalid");
      try {
        return await fn(current.token);
      } catch (err) {
        if (err instanceof ExhibitorApiError && err.sessionInvalid && sessionRef.current?.token === current.token) {
          await store(null);
          setSignedOutNotice(err.message);
        }
        throw err;
      }
    },
    [store],
  );

  const flush = useCallback(async (): Promise<number> => {
    const current = sessionRef.current;
    let queue = await loadLeadQueue();
    setPendingCount(queue.length);
    if (!current || !current.agreementAccepted || queue.length === 0 || flushing.current) return queue.length;
    flushing.current = true;
    const logoutsAtStart = logouts.current;
    setSending(true);
    try {
      const remaining: QueuedLead[] = [];
      for (const lead of queue) {
        const { status, code } = await submitQueuedLead(current.token, lead);
        if (outcomeFor(status, code) === "keep") remaining.push(lead);
        if (status === 401) {
          // Signed out on the server: keep everything for after the next sign-in.
          remaining.push(...queue.slice(queue.indexOf(lead) + 1));
          break;
        }
      }
      if (logouts.current !== logoutsAtStart) {
        // Logged out while sending: the waiting scans were deleted on purpose.
        setPendingCount(0);
        return 0;
      }
      // Scans queued while sending are kept too.
      const latest = await loadLeadQueue();
      const added = latest.filter((l) => !queue.some((q) => q.payload === l.payload && q.queuedAt === l.queuedAt));
      queue = [...remaining, ...added];
      await saveLeadQueue(queue);
      setPendingCount(queue.length);
      return queue.length;
    } finally {
      flushing.current = false;
      setSending(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!sessionRef.current) return;
    try {
      const me = await withToken(exhibitorMe);
      const current = sessionRef.current;
      if (current) {
        await store({ ...current, companyName: me.companyName, agreementAccepted: me.agreementAccepted, agreementVersion: me.agreementVersion, exportDeadline: me.exportDeadline });
      }
      void flush();
    } catch {
      // Offline: keep the stored session and queue.
    }
  }, [flush, store, withToken]);

  useEffect(() => {
    let alive = true;
    void Promise.all([loadExhibitorSession(), loadLeadQueue()]).then(([stored, queue]) => {
      if (!alive) return;
      sessionRef.current = stored;
      setSession(stored);
      setPendingCount(queue.length);
      setLoaded(true);
      if (stored) void refresh();
    });
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, [refresh]);

  const value = useMemo<ExhibitorContextValue>(
    () => ({
      loaded,
      session,
      signedOutNotice,
      clearSignedOutNotice: () => setSignedOutNotice(null),
      pendingCount,
      sending,
      login: async (code) => {
        const next = await exhibitorLogin(code);
        setSignedOutNotice(null);
        await store(next);
        void flush();
        return next;
      },
      logout: async () => {
        const current = sessionRef.current;
        logouts.current += 1;
        await signOutExhibitor({
          token: current?.token ?? null,
          clearSession: () => store(null),
          clearQueue: async () => {
            await saveLeadQueue([]);
            setPendingCount(0);
          },
          notifyServer: exhibitorLogout,
        });
      },
      accept: async (version) => {
        const res = await withToken((t) => acceptAgreement(t, version));
        const current = sessionRef.current;
        if (current) await store({ ...current, agreementAccepted: res.agreementAccepted, agreementVersion: res.agreementVersion });
        void flush();
      },
      queue: async (lead) => {
        const next = enqueueLead(await loadLeadQueue(), lead);
        await saveLeadQueue(next);
        setPendingCount(next.length);
      },
      flush,
      withToken,
    }),
    [loaded, session, signedOutNotice, pendingCount, sending, store, flush, withToken],
  );

  return <ExhibitorContext.Provider value={value}>{children}</ExhibitorContext.Provider>;
}

export function useExhibitor(): ExhibitorContextValue {
  const ctx = useContext(ExhibitorContext);
  if (!ctx) throw new Error("useExhibitor must be used inside ExhibitorProvider");
  return ctx;
}
