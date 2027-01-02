// Course Q&A (app 2.4.0): asking, upvoting, order, presenter link, moderation.
// Same harness and rules as community.test.mjs (throwaway DATABASE_URL only).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { api, register, startHarness, stopHarness } from "./harness.mjs";

let context;
before(async () => {
  context = await startHarness();
  const pool = context.integrationPool;
  await pool.query(`INSERT INTO conference_speakers (conference_id, external_id, name) VALUES (101, 'sp1', 'Dr. Ana <b>Ruiz</b>')`);
  await pool.query(`INSERT INTO conference_sessions (conference_id, external_id, title, day, start_time, room, speaker_ids) VALUES
    (101, 'glaucoma', 'Glaucoma & "OCT" <script>', 'Fri, June 11', '13:30', 'Room A', '{sp1}'),
    (101, 'dry-eye', 'Dry Eye', 'Fri, June 11', '15:00', 'Room B', '{}'),
    (202, 'glaucoma', 'Other event course', NULL, NULL, NULL, '{}')`);
  for (const who of ["ann", "amy", "ben", "cal", "dee"]) await register(pool, 101, who, `Name ${who}`);
  await pool.query("INSERT INTO congress_sessions (session_token, conference_id) VALUES ('noname', 101)"); // never typed a name
  await register(pool, 202, "other", "Other");
});
after(async () => { await stopHarness(context); });

const list = (token, course = "glaucoma", conferenceId = 101) => api(context, `/session-questions/${course}?sessionToken=${token}`, { conferenceId });
const ask = (token, body, { course = "glaucoma", ...more } = {}) => api(context, `/session-questions/${course}`, { method: "POST", body: { sessionToken: token, body, ...more } });
const upvote = (token, id, upvoted = true) => api(context, `/session-questions/question/${id}/upvote`, { method: "PUT", body: { sessionToken: token, upvoted } });
const remove = (token, id) => api(context, `/session-questions/question/${id}`, { method: "DELETE", body: { sessionToken: token } });
const idOf = (result, body) => result.data.questions.find((q) => q.body === body).id;
const bodies = (result) => result.data.questions.map((q) => q.body);
const admin = async () => (await api(context, "/session-questions/admin", { admin: true })).data;
const linkOf = async (course) => (await admin()).sessions.find((s) => s.sessionId === course).presenterPath.replace("/api", "");
const present = (link, id, body) => api(context, `${link}/questions${id ? `/${id}` : ""}`, { method: id ? "PATCH" : "GET", body });
const clear = () => context.integrationPool.query("DELETE FROM conference_session_questions");

test("asking: text rules, unknown course, sessions of another event", async () => {
  const first = await ask("ann", "  What about\n  low tension glaucoma?  ");
  assert.equal(first.status, 201);
  assert.deepEqual([first.data.questions[0].body, first.data.questions[0].mine, first.data.questions[0].upvotes], ["What about low tension glaucoma?", true, 0]);
  assert.equal((await ask("ann", "   ")).status, 400);
  assert.equal((await ask("ann", "x".repeat(281))).status, 400);
  assert.equal((await ask("ann", "x".repeat(280))).status, 201);
  assert.equal((await ask("ann", "Hi?", { course: "nope" })).status, 404);
  assert.equal((await ask("other", "Hi?")).status, 403, "a session of another event");
  assert.equal((await ask(undefined, "Hi?")).status, 400);
  assert.deepEqual(bodies(await list("other", "glaucoma", 202)), [], "same course id in another event has its own questions");
  assert.equal(JSON.stringify((await list("ben")).data).includes("ann"), false, "who asked stays private");
  await clear();
});

test("the same draft sent twice makes one question", async () => {
  const [a, b] = await Promise.all([ask("ann", "Once?", { clientKey: "draft-0001" }), ask("ann", "Once?", { clientKey: "draft-0001" })]);
  assert.ok([a.status, b.status].every((s) => s === 200 || s === 201));
  assert.deepEqual(bodies(await list("ann")), ["Once?"]);
  await clear();
});

test("upvotes: one each, tapping again removes it, sorted by upvotes then newest", async () => {
  await ask("ann", "Oldest?"); await ask("ann", "Middle?");
  const all = await ask("ben", "Newest?");
  assert.deepEqual(bodies(all), ["Newest?", "Middle?", "Oldest?"]);
  const oldest = idOf(all, "Oldest?");
  await Promise.all([upvote("ben", oldest), upvote("ben", oldest), upvote("cal", oldest)]);
  await upvote("cal", idOf(all, "Middle?"));
  let now = await list("ben");
  assert.deepEqual(now.data.questions.map((q) => [q.body, q.upvotes, q.upvotedByMe]), [["Oldest?", 2, true], ["Middle?", 1, false], ["Newest?", 0, false]]);
  await upvote("ben", oldest, false); await upvote("ben", oldest, false);
  now = await upvote("dee", idOf(all, "Newest?"));
  assert.deepEqual(bodies(now), ["Newest?", "Middle?", "Oldest?"], "equal upvotes: newest first");
  assert.equal((await upvote("ben", 999999)).status, 404);
  assert.equal((await upvote("ben", oldest, "yes")).status, 400);
  await clear();
});

test("people can delete only their own question", async () => {
  const id = idOf(await ask("ann", "Mine?"), "Mine?");
  assert.equal((await remove("ben", id)).status, 403);
  assert.deepEqual(bodies(await remove("ann", id)), []);
  assert.equal((await remove("ann", id)).status, 404);
});

test("presenter page: opens with the link alone, escapes text, shows no names, stays out of caches", async () => {
  await ask("amy", "<img src=x onerror=alert(1)>");
  const link = await linkOf("glaucoma");
  const response = await fetch(`${context.baseUrl}${link}`); // no headers at all, like a browser
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /Glaucoma &amp; &quot;OCT&quot; &lt;script&gt;/);
  assert.match(html, /Dr\. Ana &lt;b&gt;Ruiz/);
  assert.match(html, /Fri, June 11 1:30 PM/);
  assert.equal(html.includes("onerror"), false);
  assert.match(response.headers.get("content-security-policy"), /default-src 'none'/);
  assert.deepEqual([response.headers.get("cache-control"), response.headers.get("referrer-policy")], ["no-store", "no-referrer"]);
  const { data } = await present(link);
  assert.deepEqual(Object.keys(data.questions[0]).sort(), ["answered", "body", "id", "upvotes"]);
  await clear();
});

test("presenter marks answered (moves to the bottom) and can undo it", async () => {
  await ask("amy", "Popular?"); const all = await ask("amy", "Quiet?");
  const popular = idOf(all, "Popular?");
  await upvote("ben", popular);
  const link = await linkOf("glaucoma");
  const marked = await present(link, popular, { answered: true });
  assert.deepEqual(marked.data.questions.map((q) => [q.body, q.answered]), [["Quiet?", false], ["Popular?", true]]);
  assert.deepEqual((await list("ben")).data.questions.map((q) => [q.body, q.answered]), [["Quiet?", false], ["Popular?", true]], "attendees see it too");
  assert.deepEqual(bodies(await present(link, popular, { answered: false })), ["Popular?", "Quiet?"]);
  for (const bad of [{}, { answered: "yes" }, { answered: true, hidden: true }]) assert.equal((await present(link, popular, bad)).status, 400);
  await clear();
});

test("a link only reaches its own course", async () => {
  const id = idOf(await ask("amy", "Glaucoma only?"), "Glaucoma only?");
  const dryEye = await linkOf("dry-eye");
  assert.deepEqual(bodies(await present(dryEye)), []);
  assert.equal((await present(dryEye, id, { hidden: true })).status, 404);
  assert.equal((await list("amy")).data.questions.length, 1);
  await clear();
});

test("hiding: presenter can undo their own, never one made by staff; staff decisions are recorded", async () => {
  const id = idOf(await ask("amy", "Hide me?"), "Hide me?");
  const link = await linkOf("glaucoma");
  await present(link, id, { hidden: true });
  assert.deepEqual(bodies(await list("amy")), []);
  assert.deepEqual((await admin()).questions.map((q) => [q.body, q.hidden, q.hiddenBy, q.authorName]), [["Hide me?", true, "presenter", "Name amy"]]);
  assert.deepEqual(bodies(await present(link, id, { hidden: false })), ["Hide me?"]);

  const byStaff = (hidden) => api(context, "/community/admin/content", { admin: true, method: "PATCH", body: { type: "question", id, hidden } });
  assert.equal((await byStaff(true)).status, 200);
  assert.equal((await present(link, id, { hidden: false })).status, 404);
  assert.deepEqual(bodies(await list("amy")), []);
  assert.equal((await byStaff(false)).status, 200);
  assert.deepEqual(bodies(await list("amy")), ["Hide me?"]);
  const history = await api(context, "/community/admin/actions", { admin: true });
  assert.deepEqual(history.data.actions.slice(0, 2).map((a) => [a.action, a.targetType, a.targetId]), [["restore", "question", String(id)], ["hide", "question", String(id)]]);
  await clear();
});

test("a new link replaces the old one at once; made-up links and missing PINs are refused", async () => {
  const old = await linkOf("glaucoma");
  assert.match(old, /^\/present\/[A-Za-z0-9_-]{32}$/);
  assert.equal(await linkOf("glaucoma"), old, "opening the page again keeps the link");
  const made = await api(context, "/session-questions/admin/glaucoma/regenerate", { admin: true, method: "POST" });
  assert.equal(made.status, 200);
  assert.equal((await present(old)).status, 404);
  assert.equal((await fetch(`${context.baseUrl}${old}`)).status, 404);
  assert.equal((await present(made.data.presenterPath.replace("/api", ""))).status, 200);
  assert.equal((await present(`/present/${"A".repeat(32)}`)).status, 404);
  assert.equal((await present("/present/short")).status, 404);
  assert.equal((await api(context, "/session-questions/admin/nope/regenerate", { admin: true, method: "POST" })).status, 404);
  for (const [route, method] of [["/session-questions/admin", "GET"], ["/session-questions/admin/glaucoma/regenerate", "POST"]]) {
    assert.equal((await api(context, route, { method })).status, 403);
  }
  const { sessions } = await admin();
  assert.deepEqual(sessions.map((s) => s.sessionId).sort(), ["dry-eye", "glaucoma"], "only this event's courses");
  assert.deepEqual(sessions.find((s) => s.sessionId === "glaucoma").speakers, ["Dr. Ana <b>Ruiz</b>"]);
});

test("abuse: blocked words, reports, restricting someone without a name", async () => {
  for (const bad of ["What the fuck?", "This is BULLSHIT", "sh1t lecture", "a$$hole"]) assert.equal((await ask("cal", bad)).data.code, "blocked_word", bad);
  const fine = "Assessing Scunthorpe cases: cock-up, retarded? no".replace(", retarded? no", "");
  assert.equal((await ask("cal", fine)).status, 201, "ordinary words that contain a blocked one are fine");
  const id = idOf(await ask("noname", "Rude one?"), "Rude one?");
  assert.equal((await api(context, "/community/reports", { method: "POST", body: { sessionToken: "ben", type: "question", id, reason: "Rude" } })).status, 201);
  const community = (await api(context, "/community/admin", { admin: true })).data;
  assert.deepEqual(community.content.filter((c) => c.type === "question").map((c) => [c.id, c.body, c.authorName]), [[String(id), "Rude one?", "Attendee"]]);
  assert.equal(community.reports[0].type, "question");
  const restrict = (restricted) => api(context, "/community/admin/users", { admin: true, method: "PATCH", body: { sessionToken: "noname", restricted } });
  assert.equal((await restrict(true)).status, 200);
  assert.equal((await ask("noname", "Again?")).status, 403);
  assert.equal((await upvote("noname", id)).status, 403);
  assert.equal((await restrict(false)).status, 200);
  assert.equal((await ask("noname", "Again?")).status, 201);
  await clear();
});

test("limits are per attendee, not for the whole room", async () => {
  let status;
  for (let i = 0; i < 11; i += 1) status = (await ask("dee", `Question ${i}?`)).status;
  assert.equal(status, 429);
  assert.equal((await ask("ben", "Still fine?")).status, 201);
  await clear();
});
