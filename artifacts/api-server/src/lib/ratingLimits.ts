import { SlidingWindowLimiter, envInt } from "./rateLimit";

/*
 * Rate limit for course ratings (POST /api/session-ratings/:sessionId).
 *
 * Everyone at the venue shares one Wi-Fi IP address, so ratings are limited
 * per rater only (the key derived from the signed device token), never per IP:
 * RATING_SUBMISSIONS_PER_RATER_PER_HOUR (default 60). Rating the same course
 * again counts too, but 60 an hour is far more than a person attending
 * sessions needs.
 *
 * There is deliberately no per-network cap (Jarf, Dec 16, 2026; Release 2
 * rule: never limit successful actions per IP). Floods with made-up raters are
 * already stopped by the signed-token check (401 before any database work),
 * and the number of real tokens is capped by VOTE_DEVICE_TOKENS_PER_IP_PER_HOUR.
 */

const HOUR_MS = 60 * 60 * 1000;

export const DEFAULT_RATINGS_PER_RATER_PER_HOUR = 60;

export type RatingLimitResult = "ok" | "rater_limited";

export function raterLimitKey(conferenceId: number, raterKey: string): string {
  return `${conferenceId}:rater:${raterKey}`;
}

export class RatingSubmitLimits {
  private readonly perRater: SlidingWindowLimiter;

  constructor(maxPerRater: number, windowMs: number = HOUR_MS, now: () => number = Date.now) {
    this.perRater = new SlidingWindowLimiter(maxPerRater, windowMs, now);
  }

  /** Call after the token is verified. Counts one attempt for this rater. */
  check(conferenceId: number, raterKey: string): RatingLimitResult {
    return this.perRater.tryHit(raterLimitKey(conferenceId, raterKey)) ? "ok" : "rater_limited";
  }

  prune(): void {
    this.perRater.prune();
  }
}

export function ratingLimitsFromEnv(): RatingSubmitLimits {
  return new RatingSubmitLimits(envInt("RATING_SUBMISSIONS_PER_RATER_PER_HOUR", DEFAULT_RATINGS_PER_RATER_PER_HOUR));
}
