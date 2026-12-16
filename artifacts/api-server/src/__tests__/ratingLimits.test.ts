import { test } from "node:test";
import assert from "node:assert/strict";
import { SlidingWindowLimiter } from "../lib/rateLimit";
import { RatingSubmitLimits, ipLimitKey, raterLimitKey } from "../lib/ratingLimits";
import { raterKeyFromTokenId, tokenPurpose } from "../lib/votingToken";
import { issueSignedToken, verifySignedToken } from "../lib/signedToken";

const HOUR = 60 * 60 * 1000;

test("limiter keys separate conferences, raters and IPs", () => {
  assert.notEqual(raterLimitKey(1, "abc"), raterLimitKey(2, "abc"));
  assert.notEqual(ipLimitKey(1, "1.2.3.4"), ipLimitKey(2, "1.2.3.4"));
  // A rater key can never collide with an IP key.
  assert.notEqual(raterLimitKey(1, "1.2.3.4"), ipLimitKey(1, "1.2.3.4"));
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

test("300 raters on one IP, 5 ratings each, all allowed under the defaults", () => {
  const limits = new RatingSubmitLimits(60, 1500, HOUR, () => 0);
  let ok = 0;
  for (let r = 0; r < 300; r++) {
    for (let i = 0; i < 5; i++) {
      if (limits.check(1, `rater-${r}`, "10.0.0.1") === "ok") {
        limits.recordSaved(1, "10.0.0.1");
        ok++;
      }
    }
  }
  assert.equal(ok, 1500);
});

test("one rater is limited after their own cap; others on the same IP are not", () => {
  const limits = new RatingSubmitLimits(60, 1500, HOUR, () => 0);
  const results = Array.from({ length: 100 }, () => {
    const r = limits.check(1, "busy", "10.0.0.1");
    if (r === "ok") limits.recordSaved(1, "10.0.0.1");
    return r;
  });
  assert.equal(results.filter((r) => r === "ok").length, 60);
  assert.equal(results[60], "rater_limited");
  assert.equal(limits.check(1, "someone-else", "10.0.0.1"), "ok");
});

test("rejected attempts do not use up the shared IP quota", () => {
  const limits = new RatingSubmitLimits(1000, 3, HOUR, () => 0);
  // Ten attempts that never save (e.g. bad body, unknown session).
  for (let i = 0; i < 10; i++) assert.equal(limits.check(1, `r${i}`, "ip"), "ok");
  // Three real saves still fit, the fourth is blocked by the backstop.
  for (let i = 0; i < 3; i++) {
    assert.equal(limits.check(1, "a", "ip"), "ok");
    limits.recordSaved(1, "ip");
  }
  assert.equal(limits.check(1, "b", "ip"), "ip_limited");
  // A different conference on the same IP is unaffected.
  assert.equal(limits.check(2, "b", "ip"), "ok");
});

test("an IP-limited attempt does not use up the rater's own quota", () => {
  const limits = new RatingSubmitLimits(1, 1, HOUR, () => 0);
  limits.recordSaved(1, "ip");
  assert.equal(limits.check(1, "r", "ip"), "ip_limited");
  assert.equal(limits.check(1, "r", "other-ip"), "ok");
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
