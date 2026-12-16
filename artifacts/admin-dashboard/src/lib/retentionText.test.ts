import { test } from "node:test";
import assert from "node:assert/strict";
import { countsInWords, mountainTime } from "./retentionText.ts";

test("counts in plain words", () => {
  assert.equal(countsInWords({ people: 287, leads: 1 }), "287 people, 1 exhibitor lead");
  assert.equal(countsInWords({ people: 1 }), "1 person");
  assert.equal(countsInWords({}), "nothing");
  assert.equal(countsInWords(null), "");
});

test("schedule times shown in Mountain Time", () => {
  assert.equal(mountainTime("2027-07-13T03:00:00-06:00"), "Tue, July 13, 2027 at 3:00 AM Mountain");
});
