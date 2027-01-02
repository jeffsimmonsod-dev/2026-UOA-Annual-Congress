// App 2.4.0: polls, company names, post rules, and the build settings Apple's
// April 2027 rule depends on.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canSharePost, shownBody } from "../utils/communityFeed.ts";
import { companyKey } from "../utils/listing.ts";
import { MAX_POLL_OPTION, MAX_POLL_OPTIONS, MAX_POLL_QUESTION, cleanPoll, isSamePoll, newPollDraft, percent, pollProblem, pollStatus } from "../utils/polls.ts";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(app, file), "utf8");
const poll = { id: 1, question: "Lunch?", closesAt: null, closed: false, canClose: false, myOptionId: null, totalVotes: null, options: [{ id: 1, label: "Tacos", votes: null }, { id: 2, label: "Salad", votes: null }] };

test("a poll can be posted only when its question and at least 2 different options are filled in", () => {
  const draft = newPollDraft();
  assert.match(pollProblem(draft), /question/);
  assert.match(pollProblem({ ...draft, question: "Lunch?" , options: ["Tacos", " "] }), /2 options/);
  assert.match(pollProblem({ ...draft, question: "Lunch?", options: ["Tacos", "tacos "] }), /same/);
  const ready = { ...draft, question: " Lunch?\n", options: ["Tacos", "", " Salad  bar "] };
  assert.equal(pollProblem(ready), "");
  assert.deepEqual(cleanPoll(ready), { question: "Lunch?", options: ["Tacos", "Salad bar"], closesInMinutes: null });
});

test("an unfinished poll holds the post back; a finished one is enough on its own", () => {
  assert.equal(canSharePost({ body: "Hi", photoCount: 0, poll: "unfinished" }), false);
  assert.equal(canSharePost({ body: "", photoCount: 0, poll: "ready" }), true);
  assert.equal(canSharePost({ body: "", photoCount: 0, poll: "none" }), false);
  assert.equal(canSharePost({ body: "Hi", photoCount: 0 }), true);
});

test("a poll's question is not shown twice, and posts from older servers still show", () => {
  assert.equal(shownBody({ body: "Lunch?", poll }), "");
  assert.equal(shownBody({ body: "Please vote", poll }), "Please vote");
  assert.equal(shownBody({ body: "Lunch?" }), "Lunch?");
});

test("percentages, status line and retry check", () => {
  assert.deepEqual([percent(1, 3), percent(2, 3), percent(0, 0)], [33, 67, 0]);
  assert.equal(pollStatus({ ...poll, totalVotes: 1 }), "1 vote");
  assert.equal(pollStatus({ ...poll, closed: true, totalVotes: 2 }), "2 votes · Poll closed");
  assert.match(pollStatus({ ...poll, totalVotes: 0, closesAt: "2027-06-12T18:00:00Z" }), /^0 votes · Closes .*Jun 1[12]/);
  assert.equal(pollStatus(poll), "", "not voted yet: no count");
  assert.match(pollStatus({ ...poll, closesAt: "2027-06-12T18:00:00Z" }), /^Closes .*Jun 1[12]/);
  const draft = { question: "Lunch?", options: ["Tacos", "Salad"], closesInMinutes: null };
  assert.equal(isSamePoll(poll, draft), true);
  assert.equal(isSamePoll(poll, { ...draft, options: ["Tacos", "Soup"] }), false);
  assert.equal(isSamePoll(null, draft), false);
  assert.equal(isSamePoll(null, null), true);
});

test("the app and the server agree on poll limits and company names", () => {
  const server = read("../api-server/src/lib/communityPolls.ts");
  assert.ok(server.includes(`MAX_POLL_QUESTION = ${MAX_POLL_QUESTION};`) && server.includes(`MAX_POLL_OPTION = ${MAX_POLL_OPTION};`) && server.includes(`options.length > ${MAX_POLL_OPTIONS}`));
  for (const same of ["Bausch + Lomb", "Bausch+Lomb, Inc.", "Bausch and Lomb"]) assert.equal(companyKey(same), "bausch lomb");
  assert.equal(companyKey("Dompé"), "dompe");
  assert.match(read("components/CourseQuestions.tsx"), /QUESTION_MAX = 280;/);
  assert.match(read("../api-server/src/lib/sessionQuestions.ts"), /QUESTION_MAX = 280;/);
});

test("store builds use Xcode 27 or later, and the app can start on iOS 27", () => {
  const { build } = JSON.parse(read("eas.json"));
  for (const profile of ["production", "preview"]) {
    const xcode = Number(/xcode-(\d+)/.exec(build[profile].ios.image ?? "")?.[1]);
    assert.ok(xcode >= 27, `${profile}: ${build[profile].ios.image}`);
  }
  // Built with Xcode 27 but without this, the app does not open on iOS 27 (Expo SDK 57).
  assert.match(read("app.config.ts"), /enableSceneSupport: true/);
  // expo-router 57 loads this when the tabs open and doesn't declare it: missing = crash on launch.
  assert.ok(JSON.parse(read("package.json")).dependencies["react-native-tab-view"]);
});
