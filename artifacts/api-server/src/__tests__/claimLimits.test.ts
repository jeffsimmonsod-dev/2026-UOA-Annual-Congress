import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaimFailureLimits, sessionKey } from "../lib/badgeClaimLimits";

test("claim limits count failures only, per conference + IP, and the block ends with the window", () => {
  let now = 0;
  const l = new ClaimFailureLimits(40, 10 * 60 * 1000, () => now);
  for (let i = 0; i < 39; i++) l.recordFailure(1, "1.1.1.1");
  assert.equal(l.isBlocked(1, "1.1.1.1"), false);
  l.recordFailure(1, "1.1.1.1");
  assert.equal(l.isBlocked(1, "1.1.1.1"), true);
  assert.equal(l.isBlocked(2, "1.1.1.1"), false, "other conference unaffected");
  assert.equal(l.isBlocked(1, "2.2.2.2"), false, "other network unaffected");
  now += 10 * 60 * 1000;
  assert.equal(l.isBlocked(1, "1.1.1.1"), false, "unblocked once the failures are 10 minutes old");
  assert.notEqual(sessionKey(1, "dir", 5), sessionKey(1, "scan", 5));
});

