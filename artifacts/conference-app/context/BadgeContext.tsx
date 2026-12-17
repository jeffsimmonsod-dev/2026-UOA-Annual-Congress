import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  BadgeApiError,
  claimBadge,
  deleteMyDetails,
  fetchMe,
  loadStoredBadge,
  savePrivacy,
  saveProfile,
  saveStoredBadge,
  type BadgeMe,
  type ProfileFields,
  type StoredBadge,
} from "@/services/badge";
import type { PrivacyLevel } from "@/utils/privacy";

/*
 * Who this phone is, after claiming a badge (Release 2 spec 3.6).
 * The cached record keeps "My QR" working offline. When the server says the
 * session is no longer valid (the desk pressed "Release claim" or issued a
 * new code), the phone forgets the badge and shows a plain message once.
 */

interface BadgeContextValue {
  loaded: boolean;
  badge: StoredBadge | null;
  /** Set once when the server ended this phone's session; cleared by acknowledgeReleased(). */
  released: boolean;
  acknowledgeReleased(): void;
  claim(code: string): Promise<BadgeMe>;
  refresh(): Promise<void>;
  setPrivacy(level: PrivacyLevel): Promise<BadgeMe>;
  updateProfile(fields: ProfileFields): Promise<BadgeMe>;
  deleteDetails(): Promise<BadgeMe>;
  /** Runs an attendee API call with the token; forgets the badge if the session ended. */
  withToken<T>(fn: (token: string) => Promise<T>): Promise<T>;
}

const BadgeContext = createContext<BadgeContextValue | null>(null);

export function BadgeProvider({ children }: { children: React.ReactNode }) {
  const [loaded, setLoaded] = useState(false);
  const [badge, setBadge] = useState<StoredBadge | null>(null);
  const [released, setReleased] = useState(false);
  const badgeRef = useRef<StoredBadge | null>(null);
  badgeRef.current = badge;

  const store = useCallback(async (next: StoredBadge | null) => {
    badgeRef.current = next;
    setBadge(next);
    await saveStoredBadge(next);
  }, []);

  const withToken = useCallback(
    async <T,>(fn: (token: string) => Promise<T>): Promise<T> => {
      const current = badgeRef.current;
      if (!current) throw new BadgeApiError("Please claim your badge first.", 401, "no_attendee_session");
      try {
        return await fn(current.token);
      } catch (err) {
        if (err instanceof BadgeApiError && err.sessionInvalid && badgeRef.current?.token === current.token) {
          await store(null);
          setReleased(true);
        }
        throw err;
      }
    },
    [store],
  );

  const updateMe = useCallback(
    async (me: BadgeMe) => {
      const current = badgeRef.current;
      if (current) await store({ ...current, me, savedAt: Date.now() });
      return me;
    },
    [store],
  );

  const refresh = useCallback(async () => {
    if (!badgeRef.current) return;
    try {
      await updateMe(await withToken(fetchMe));
    } catch {
      // Offline or server asleep: keep the cached copy (My QR still works).
    }
  }, [updateMe, withToken]);

  useEffect(() => {
    let alive = true;
    void loadStoredBadge().then((stored) => {
      if (!alive) return;
      badgeRef.current = stored;
      setBadge(stored);
      setLoaded(true);
      if (stored) void refresh();
    });
    // Re-check when the app comes back to the front (e.g. the desk released the claim).
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, [refresh]);

  const claim = useCallback(
    async (code: string) => {
      const { attendeeToken, me } = await claimBadge(code);
      setReleased(false);
      await store({ token: attendeeToken, me, savedAt: Date.now() });
      return me;
    },
    [store],
  );

  const value = useMemo<BadgeContextValue>(
    () => ({
      loaded,
      badge,
      released,
      acknowledgeReleased: () => setReleased(false),
      claim,
      refresh,
      setPrivacy: async (level) => updateMe(await withToken((t) => savePrivacy(t, level))),
      updateProfile: async (fields) => updateMe(await withToken((t) => saveProfile(t, fields))),
      deleteDetails: async () => updateMe(await withToken(deleteMyDetails)),
      withToken,
    }),
    [loaded, badge, released, claim, refresh, updateMe, withToken],
  );

  return <BadgeContext.Provider value={value}>{children}</BadgeContext.Provider>;
}

export function useBadge(): BadgeContextValue {
  const ctx = useContext(BadgeContext);
  if (!ctx) throw new Error("useBadge must be used inside BadgeProvider");
  return ctx;
}
