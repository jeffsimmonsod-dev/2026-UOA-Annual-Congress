import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SCHEDULE_VIEW,
  SCHEDULE_VIEWS,
  groupSavedByDay,
  missingSavedIds,
  scheduleViewFromParam,
} from "../utils/scheduleView.ts";

test("toggle: two options, All sessions first and default", () => {
  assert.deepEqual(SCHEDULE_VIEWS.map((v) => v.label), ["All sessions", "My Schedule"]);
  assert.equal(DEFAULT_SCHEDULE_VIEW, "all");
});

test("view parameter from the /my-schedule redirect and links", () => {
  assert.equal(scheduleViewFromParam("mine"), "mine");
  assert.equal(scheduleViewFromParam("my-schedule"), "mine");
  assert.equal(scheduleViewFromParam(" MINE "), "mine");
  assert.equal(scheduleViewFromParam(["mine", "all"]), "mine", "expo-router can pass arrays");
  assert.equal(scheduleViewFromParam("all"), "all");
  for (const none of [undefined, null, "", "weird", 3]) {
    assert.equal(scheduleViewFromParam(none), null, `keeps the current view for ${String(none)}`);
  }
});

test("saved sessions grouped by day in schedule order; bookmarks untouched", () => {
  const sessions = [
    { id: "a", day: "Thursday" },
    { id: "b", day: "Friday" },
    { id: "c", day: "Thursday" },
    { id: "d", day: "Saturday" },
  ];
  const saved = new Set(["c", "a", "d", "gone"]);
  assert.deepEqual(groupSavedByDay(sessions, saved), [
    { day: "Thursday", sessions: [sessions[0], sessions[2]] },
    { day: "Saturday", sessions: [sessions[3]] },
  ]);
  assert.deepEqual([...saved], ["c", "a", "d", "gone"], "the saved set is not changed");
  assert.deepEqual(groupSavedByDay(sessions, new Set()), []);
});

test("missing bookmarks only after the data has loaded", () => {
  const saved = new Set(["a", "gone"]);
  const active = new Set(["a", "b"]);
  assert.deepEqual(missingSavedIds(saved, active, false), []);
  assert.deepEqual(missingSavedIds(saved, active, true), ["gone"]);
});
