import { SlidingWindowLimiter, envInt } from "./rateLimit";

/*
 * Rate limits for course ratings (POST /api/session-ratings/:sessionId).
 *
 * Everyone at the venue shares one Wi-Fi IP address, so the main limit is per
 * rater (the key derived from the signed device token), not per IP:
 *  - per rater: RATING_SUBMISSIONS_PER_RATER_PER_HOUR (default 60). Rating the
 *    same course again counts too, but 60 an hour is far more than a person
 *    attending sessions needs.
 *  - per IP backstop: RATING_SUBMISSIONS_PER_IP_PER_HOUR (default 1500), only to
 *    stop floods. A 300-person room each rating 5 courses in an hour is about
 *    1,500. Only successful saves count, so rejected attempts never use up
 *    the room's shared quota.
 */

const HOUR_MS = 60 * 60 * 1000;

export const DEFAULT_RATINGS_PER_RATER_PER_HOUR = 60;
export const DEFAULT_RATINGS_PER_IP_PER_HOUR = 1500;

export type RatingLimitResult = "ok" | "rater_limited" | "ip_limited";

export function raterLimitKey(conferenceId: number, raterKey: string): string {
  return `${conferenceId}:rater:${raterKey}`;
}

export function ipLimitKey(conferenceId: number, ip: string): string {
  return `${conferenceId}:ip:${ip}`;
}

export class RatingSubmitLimits {
  private readonly perRater: SlidingWindowLimiter;
  private readonly perIp: SlidingWindowLimiter;

  constructor(maxPerRater: number, maxPerIp: number, windowMs: number = HOUR_MS, now: () => number = Date.now) {
    this.perRater = new SlidingWindowLimiter(maxPerRater, windowMs, now);
    this.perIp = new SlidingWindowLimiter(maxPerIp, windowMs, now);
  }

  /**
   * Call after the token is verified. Counts one attempt for the rater when
   * allowed. The IP backstop is only checked here; call recordSaved() after a
   * successful save so only real saves use up the shared network quota.
   */
  check(conferenceId: number, raterKey: string, ip: string): RatingLimitResult {
    if (!this.perIp.wouldAllow(ipLimitKey(conferenceId, ip))) return "ip_limited";
    if (!this.perRater.tryHit(raterLimitKey(conferenceId, raterKey))) return "rater_limited";
    return "ok";
  }

  recordSaved(conferenceId: number, ip: string): void {
    this.perIp.record(ipLimitKey(conferenceId, ip));
  }

  prune(): void {
    this.perRater.prune();
    this.perIp.prune();
  }
}

export function ratingLimitsFromEnv(): RatingSubmitLimits {
  return new RatingSubmitLimits(
    envInt("RATING_SUBMISSIONS_PER_RATER_PER_HOUR", DEFAULT_RATINGS_PER_RATER_PER_HOUR),
    envInt("RATING_SUBMISSIONS_PER_IP_PER_HOUR", DEFAULT_RATINGS_PER_IP_PER_HOUR),
  );
}
