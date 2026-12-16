import { test } from "node:test";
import assert from "node:assert/strict";
import { SlidingWindowLimiter } from "../lib/rateLimit";
import { RatingSubmitLimits, raterLimitKey } from "../lib/ratingLimits";
import { raterKeyFromTokenId, tokenPurpose } from "../lib/votingToken";
import { issueSignedToken, verifySignedToken } from "../lib/signedToken";

const HOUR = 60 * 60 * 1000;

test("limiter keys separate conferences and raters", () => {
  assert.notEqual(raterLimitKey(1, "abc"), raterLimitKey(2, "abc"));
  assert.notEqual(raterLimitKey(1, "abc"), raterLimitKey(1, "abd"));
});

test("wouldAllow does not record; record does", () => {
  let now = 0;
  const l = new SlidingWindowLimiter(2, HOUR, () => now);
  assert.equal(l.wouldAllow("k"), true);
  assert.equal(l.wouldAllow("k"), true);
  l.record("k");
  l.record("k");
  assert.equal(l.wouldAllow("k"), false);
  now += HOUR;
  assert.equal(l.wouldAllow("k"), true);
});

test("no per-network cap: 600 raters x 5 ratings in an hour all allowed", () => {
  const limits = new RatingSubmitLimits(60, HOUR, () => 0);
  let ok = 0;
  for (let r = 0; r < 600; r++) {
    for (let i = 0; i < 5; i++) if (limits.check(1, `rater-${r}`) === "ok") ok++;
  }
  assert.equal(ok, 3000);
});

test("one rater is limited after their own 60; others are not; the window resets", () => {
  let now = 0;
  const limits = new RatingSubmitLimits(60, HOUR, () => now);
  const results = Array.from({ length: 100 }, () => limits.check(1, "busy"));
  assert.equal(results.filter((r) => r === "ok").length, 60);
  assert.equal(results[60], "rater_limited");
  assert.equal(limits.check(1, "someone-else"), "ok");
  assert.equal(limits.check(2, "busy"), "ok", "other conference");
  now += HOUR;
  assert.equal(limits.check(1, "busy"), "ok");
});

test("rater key is stable, conference-bound, and is not the token id", () => {
  const secret = "x".repeat(40);
  const { token, id } = issueSignedToken(secret, tokenPurpose(1));
  assert.equal(verifySignedToken(secret, tokenPurpose(1), token), id);
  assert.equal(verifySignedToken(secret, tokenPurpose(2), token), null);
  const key = raterKeyFromTokenId(secret, 1, id);
  assert.equal(key, raterKeyFromTokenId(secret, 1, id));
  assert.notEqual(key, raterKeyFromTokenId(secret, 2, id));
  assert.notEqual(key, raterKeyFromTokenId("y".repeat(40), 1, id));
  assert.ok(!key.includes(id));
  assert.notEqual(key, `t:${id}`);
});
