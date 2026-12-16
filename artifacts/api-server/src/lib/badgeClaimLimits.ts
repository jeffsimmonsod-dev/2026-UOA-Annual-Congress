import { SlidingWindowLimiter, envInt } from "./rateLimit";

/*
 * Wrong-code protection for badge claims (Release 2 spec 3.6 item 6).
 *
 * Everyone at the venue shares one IP, so successful claims are never counted
 * or limited. Only FAILED attempts (unknown code, voided, already claimed,
 * malformed) count, per conference + IP, in a sliding 10-minute window.
 *
 * Exact behavior: once an IP has BADGE_CLAIM_FAILURES_PER_IP_PER_10_MIN
 * failures (default 150) in the last 10 minutes, every claim/lookup from that
 * IP gets 429 until enough of those failures are older than 10 minutes. The
 * refused attempts are not counted, so the block never grows: it lasts at most
 * 10 minutes after the last counted failure, usually less. That briefly holds
 * up real claims behind the same Wi-Fi too; we accept that because a ceiling
 * that let correct codes through while blocked would not slow a guesser at
 * all. The real protection is the code itself: about 853 billion
 * combinations for a few hundred badges.
 */

const TEN_MIN = 10 * 60 * 1000;

/**
 * Generous on purpose (Gerald's review, Dec 16, 2026): a whole room on one
 * Wi-Fi typing codes must not lock itself out. 150 wrong codes per 10 minutes
 * is still under 1 guess every 4 seconds per network.
 */
export const DEFAULT_CLAIM_FAILURES_PER_10_MIN = 150;

export class ClaimFailureLimits {
  private readonly failures: SlidingWindowLimiter;

  constructor(maxFailures: number, windowMs: number = TEN_MIN, now: () => number = Date.now) {
    this.failures = new SlidingWindowLimiter(maxFailures, windowMs, now);
  }

  static key(conferenceId: number, ip: string): string {
    return `${conferenceId}:claim-fail:${ip}`;
  }

  isBlocked(conferenceId: number, ip: string): boolean {
    return !this.failures.wouldAllow(ClaimFailureLimits.key(conferenceId, ip));
  }

  recordFailure(conferenceId: number, ip: string): void {
    this.failures.record(ClaimFailureLimits.key(conferenceId, ip));
  }

  prune(): void {
    this.failures.prune();
  }
}

export function claimLimitsFromEnv(): ClaimFailureLimits {
  return new ClaimFailureLimits(envInt("BADGE_CLAIM_FAILURES_PER_IP_PER_10_MIN", DEFAULT_CLAIM_FAILURES_PER_10_MIN));
}

/** Per-session request limits for directory browsing and scanning (never per IP). */
export function sessionKey(conferenceId: number, kind: string, id: number | string): string {
  return `${conferenceId}:${kind}:${id}`;
}
