/** Pure rules for polls in the Community feed (no React Native imports, so they can be unit tested). */

export interface PollOption { id: number; label: string; /** null until you voted or the poll closed */ votes: number | null }
export interface Poll {
  id: number;
  question: string;
  closesAt: string | null;
  closed: boolean;
  /** You made it and it is still open. */
  canClose: boolean;
  myOptionId: number | null;
  /** null until you voted or the poll closed */
  totalVotes: number | null;
  options: PollOption[];
}
export interface PollDraft { question: string; options: string[]; closesInMinutes: number | null }

/** Same limits as the server (POST /api/community/posts). */
export const MAX_POLL_QUESTION = 200;
export const MAX_POLL_OPTION = 80;
export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 6;

export const POLL_CLOSING_CHOICES: { label: string; minutes: number | null }[] = [
  { label: "No end time", minutes: null },
  { label: "1 hour", minutes: 60 },
  { label: "4 hours", minutes: 240 },
  { label: "1 day", minutes: 1440 },
  { label: "3 days", minutes: 4320 },
];

export const newPollDraft = (): PollDraft => ({ question: "", options: ["", ""], closesInMinutes: null });

const line = (text: string) => text.replace(/\s+/g, " ").trim();

/** What will be sent: spaces tidied, unused option fields left out. */
export function cleanPoll(draft: PollDraft): PollDraft {
  return { ...draft, question: line(draft.question), options: draft.options.map(line).filter(Boolean) };
}

/** What is still missing, in words for the screen, or "" when the poll can be posted. */
export function pollProblem(draft: PollDraft): string {
  const { question, options } = cleanPoll(draft);
  if (!question) return "Write the poll's question.";
  if (options.length < MIN_POLL_OPTIONS) return "Fill in at least 2 options.";
  if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) return "Two options are the same.";
  return "";
}

/** False when the server answered with an earlier try's post and the poll was edited since. */
export function isSamePoll(poll: Poll | null | undefined, draft: PollDraft | null): boolean {
  if (!draft || !poll) return !draft && !poll;
  return poll.question === draft.question && poll.options.length === draft.options.length
    && poll.options.every((option, index) => option.label === draft.options[index]);
}

export function percent(votes: number, total: number): number {
  return total > 0 ? Math.round((votes / total) * 100) : 0;
}

/** "12 votes · Closes Sat, Jun 12, 5:00 PM". No count until the results may be seen; "" when there is nothing to say. */
export function pollStatus(poll: Poll): string {
  const parts = poll.totalVotes === null ? [] : [`${poll.totalVotes} vote${poll.totalVotes === 1 ? "" : "s"}`];
  if (poll.closed) return [...parts, "Poll closed"].join(" · ");
  if (!poll.closesAt) return parts.join("");
  const when = new Date(poll.closesAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return [...parts, `Closes ${when}`].join(" · ");
}
