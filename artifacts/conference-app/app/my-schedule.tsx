import { Redirect } from "expo-router";
import React from "react";

/**
 * My Schedule now lives under Schedule ("All sessions | My Schedule" toggle,
 * Release 2 spec 4.2). This route stays so old links, Home shortcuts and
 * notifications that open /my-schedule still land in the right place.
 * Bookmarks are unchanged (ScheduleContext, AsyncStorage).
 */
export default function MyScheduleRedirect() {
  return <Redirect href={{ pathname: "/schedule", params: { view: "mine" } }} />;
}
