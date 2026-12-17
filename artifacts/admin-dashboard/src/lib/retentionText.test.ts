import { test } from "node:test";
import assert from "node:assert/strict";
import { countsInWords, mountainDate, mountainTime } from "./retentionText.ts";

test("counts in plain words", () => {
  assert.equal(countsInWords({ people: 287, leads: 1 }), "287 people, 1 exhibitor lead");
  assert.equal(countsInWords({ people: 1 }), "1 person");
  assert.equal(countsInWords({}), "nothing");
  assert.equal(countsInWords(null), "");
});

test("schedule times shown in Mountain Time", () => {
  assert.equal(mountainTime("2027-07-13T03:00:00-06:00"), "Tue, July 13, 2027 at 3:00 AM Mountain");
});

test("the cleanup cutoff reads as a plain Mountain Time date", () => {
  assert.equal(mountainDate("2027-07-01T00:00:00-06:00"), "July 1, 2027");
});
