import type { SessionQuestionsAdmin } from "@workspace/api-client-react";

type Course = SessionQuestionsAdmin["sessions"][number];

const when = (course: Course) => [course.day, course.startTime].filter(Boolean).join(" ");

/** For a mail merge: one row per course. */
export function presenterLinkRows(courses: Course[], origin: string): string[][] {
  return [["Course", "Speakers", "When", "Room", "Presenter link"],
    ...courses.map((c) => [c.title, c.speakers.join(", "), when(c), c.room ?? "", origin + c.presenterPath])];
}

/** For pasting into an email. */
export function presenterLinkText(courses: Course[], origin: string): string {
  return courses.map((c) => [`${c.title}${c.speakers.length ? ` (${c.speakers.join(", ")})` : ""}`, when(c), origin + c.presenterPath].filter(Boolean).join("\n")).join("\n\n");
}
