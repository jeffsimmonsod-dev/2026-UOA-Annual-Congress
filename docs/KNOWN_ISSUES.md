# Known issues, limitations, workarounds and technical debt

Labels: **[V]** verified in code/git/tool output (2026-12-02), **[A]** assumed, **[X]** cannot access. Baseline `origin/main` `36c7f19`.

## A. Known bugs and gaps

| # | Issue | Impact | Status / suggested fix |
| --- | --- | --- | --- |
| 1 | **`slidesUrl` is dropped on live load.** The session type and detail screen support `slidesUrl` (`types/index.ts`, `session/[id].tsx`), and bundled content can have it, but the API/DB/admin have no slides field and the live-data mapper does not carry it. **[V]** (no "slides" in `api-server` or `admin-dashboard`) | Slide links never appear when the app loads live data | Add a nullable `slides_url` column (additive), API field, admin editor field, CSV column, mapper pass-through. Not started. Release 1 fixed the same kind of bug for `copeId` only. |
| 2 | **Vote close/insert race.** "Voting open?" is checked in a separate query from the vote INSERT (`voting.ts` about lines 436-450). A vote can be stored in the instant after an admin closes voting. No votes are lost or doubled. **[V]** (load test report) | Tiny close-timing edge case | Make the check and insert one atomic statement/transaction. Needs tests (voting is high stakes) and owner approval. |
| 3 | **Results counted in JavaScript.** `/voting/results` loads every ballot's trustee picks into memory and counts in JS. **[V]** | Fine for ~1,000 votes; not a concern at UOA size | Move to SQL aggregation if scale ever grows. |
| 4 | **Voting error message** showed "Voting is Closed" when a token request failed (including HTTP 429). **[V]** on `main` | Misleading to voters | Fixed in **PR #6** (open, unmerged). |
| 5 | **Per-IP vote limit of 200/hour on `main`** is too low for a shared venue network. **[V]** | Voters 201+ get HTTP 429 | Raised to 500 in **PR #6**. Replit Secrets overriding the default must be changed too **[X]**. |
| 6 | **Rate limiter counts every attempt** (including invalid/duplicate submits), so retries eat the shared quota. **[V]** | Wasteful at a shared IP | Optional: count only successful votes. |
| 7 | **Vote identity is per app install / token, not per person.** Clearing storage or reinstalling can yield a new token, up to the per-IP cap (documented in `voting.ts`). Raising the cap widens that window. **[V]** | Possible double voting by a determined person | Lasting fix: tie votes to badge identity (Release 2). Paper ballots remain backup. |
| 8 | **Voting integration tests need a disposable DB** and were **not run** for PR #6. `test:voting` writes/deletes rows; never point it at production. **[V]** | PR #6 vote-limit change only unit-tested + typechecked | Run against a throwaway Postgres before merge (local `uoa-loadtest` harness exists on the advisor's box, not in the repo **[V]**). |
| 9 | **Untracked stray `app.json` (`{"expo":{}}`) exists at the repo root of the advisor's local clone** (created 2026-11-28). It is not in GitHub. **[V]** | None; do not commit. It may confuse Expo config resolution if a tool picks it up | Delete locally. |
| 10 | **PR #6 does not bump the app version** (`event.json` stays 2.0.3, whose iOS build 25 is waiting on review). **[V]** | A store build from PR #6 would reuse the version string | Decide the version (likely 2.0.4 **[A]**) before building. |
| 11 | **PR #6 ratings are forgeable.** `session-ratings.ts` identifies a rater by the `X-Device-Token` header, which carries the client-generated deviceId and is only length-checked (8-128 chars), not signed (unlike voting tokens). Anyone can submit many ratings with made-up tokens. **[V]** (PR branch) | Ratings can be stuffed; averages untrustworthy | Use the signed voting-style token, or badge identity in Release 2. Owner decision on how much this matters. |
| 12 | **PR #6 ratings rate limit is 60 submissions per hour per IP** (`new SlidingWindowLimiter(60, HOUR_MS)`), keyed by conference + IP. On shared venue Wi-Fi the whole room shares that cap, so after about 60 ratings in an hour other attendees get rejected. **[V]** (PR branch) | Likely to block legitimate raters at the event | Raise (e.g. similar to voting limits) or key per token + IP; test at realistic scale. |

## B. Limitations (by design or accepted)

- **No attendee accounts.** Identity = client deviceId, community session token, signed voting token. Device transfer/recovery is intentionally not supported (owner preference). **[V]**
- **Shared admin PIN** for all staff; named operator sessions are self-identified, not verified. **[V]**
- **In-memory rate limits and PIN lockouts** reset on restart and are per instance (autoscale may run several). **[V]**
- **OTA updates off:** phone fixes need store builds and review. **[V]**
- **Autoscale cold starts** can make the first request slow (admin screen shows "Waking up the server..."). Always-on is recommended for event week. **[X]** current setting
- **Scheduled push needs a scheduler** (external cron hitting `/api/push/run-scheduled`, or `PUSH_SCHEDULER_IN_PROCESS=true`). Whether one is configured is **[X]**.
- **Android push needs `GOOGLE_SERVICES_JSON`** in EAS; **[X]** whether set.
- **Content in two places:** bundled `events/uoa-2026/content.ts` (fallback) and the live DB. They can drift. **[V]**
- **The 2026 build was never used at a live congress.** Real-world load, venue Wi-Fi, and moderation behavior are untested. A venue test before 2027 matters. (Owner correction, 2026-11-25.) **[A]**

## C. Technical debt

1. **No migration system.** Runtime `CREATE/ALTER ... IF NOT EXISTS` scattered through route modules; some tables are created lazily on first request. The Drizzle schema is partial, so `drizzle-kit push` would propose dropping live tables. Never run it. (`.agents/memory/partial-drizzle-schema.md`) **[V]**
2. **No CI tests.** The only workflow starts an Android build. Typecheck/tests are manual. **[V]**
3. **No staging environment.** Production is the only deployed environment **[A]**; DB tests need a hand-made disposable DB.
4. **Large route files:** `conferences.ts` (~1,000 lines), `community.ts` (~750), `map-calibrate.ts` (~600, dev calibration HTML pages shipped in production routes, admin-gated). **[V]**
5. **Generated code committed:** `lib/api-zod/src/generated`, `lib/api-client-react/src/generated`. Re-run codegen after OpenAPI edits. **[V]**
6. **Committed build output:** `artifacts/conference-app/static-build/**` (18 tracked files) and screenshots/attached assets. **[V]**
7. **Stale docs:** `replit.md` still lists an older tab set ("Home, Schedule, Para, My Schedule, More"), says push tokens are in memory (they are in Postgres), and a file tree that no longer matches. `threat_model.md` predates the voting/community work. This handoff supersedes them where they disagree; `replit.md` has a banner pointing here. **[V]**
8. **Main not protected;** repo is **public**; GitHub Actions secret `EXPO_TOKEN` is used by a workflow that can spend money on push to `main`. **[V]**
9. **Duplicate screens:** `app/my-schedule.tsx` and `app/(tabs)/my-schedule.tsx` both exist (PR #6 edits both). **[V]**
10. **Legacy `congress_sessions` table** still referenced alongside `conference_sessions`. **[V]**
11. **Unused/extra:** `artifacts/mockup-sandbox` (dev only); `scripts/src/hello.ts` placeholder. **[V]**
12. **Second App Store Connect record** `6763956551` ("UOA Congress 2026", bundle `org.utaheyedoc.congress2026`) was never used and can be deleted by the owner. **[A]**

## D. Workarounds that must NOT be removed without understanding why

| Code / setting | Why it exists |
| --- | --- |
| `eas.json` `appVersionSource: "remote"` + `autoIncrement` | `autoIncrement` is unsupported with a dynamic `app.config.ts`; the Android workflow failed on every push until this was added (commit `ef49a40`). |
| `app.config.ts` evaluated with sucrase | It cannot import other `.ts` files, so store identity lives in `events/<slug>/event.json` (plain JSON). Do not "refactor" imports into it. |
| `metro.config.js` `@event` alias and `react-native-worklets` web stub; `.native/.web` ZoomableImage split | Web preview crashes without them. |
| `services/community.ts` retry-once on 403/400 session errors | Server restarts/rotation invalidated stored community tokens; the app now recovers silently. |
| Notification prompt: background registration with 10 s timeouts; Android channel created before permission | Prompt used to hang; Android needs the channel first. |
| Admin PIN screen 25 s timeout and "Waking up the server..." | Autoscale cold starts made login look broken. |
| `app.set("trust proxy", 1)` | Needed so `req.ip` is the proxy-seen address (limits and lockouts key off it). Do not trust the left-most `X-Forwarded-For`. |
| `post-merge.sh` has no DB push | See debt #1. |
| Bookmarks kept visible when a session ID disappears (`MissingSessionCard`) | Re-imports can change IDs; guessing by title/time could claim a session the attendee never saved. |
| `congress_voting_state` sequence migration and lazy row creation; `setval` after seeded id inserts | Originally a single-row table; seeding in clone hit `id DEFAULT 1` and PK conflicts (`.agents/memory/`). |
| Voting tokens return 426 for legacy raw deviceId | Old app builds could forge IDs; keep rejecting. |
| Voting results/vote logging: no voter IDs next to ballot choices | Privacy decision in the security hardening. |
| Production startup throws without `ADMIN_PIN` | Prevents running with open admin routes. |
| CONFERENCE_EXEMPT list in `app.ts` | Some routes (cron, QR HTML page, bootstrap config) have no header/tenant yet. |
| Preview safe-area fallback (`PreviewSafeArea`) | Web phone-preview frame hides top content; keep centralized, do not add per-screen web padding. |
| `preinstall` script deleting `package-lock.json`/`yarn.lock` and requiring pnpm | Package manager is pnpm only. `minimumReleaseAge: 1440` in `pnpm-workspace.yaml` is a supply-chain safeguard; do not disable. |

## E. Approaches tried and abandoned (and why)

| Approach | Why abandoned |
| --- | --- |
| PR #1 `security-fixes` (closed, never merged) | Replaced by PR #2 `security-and-push-fixes` (same hardening plus reliable push). The branch still exists on GitHub. **[V]** |
| Automatic `drizzle-kit push` after each merge | It proposed dropping populated tables/columns and stalled a merge; forcing it would delete data. Removed from `post-merge.sh`. **[V]** |
| Static `app.json` | Replaced by `app.config.ts` for per-event config; this broke Android `autoIncrement` until the remote version source fix. **[V]** |
| In-memory push token storage | Replaced by Postgres rows, tickets and receipts. **[V]** (`replit.md` still says in-memory.) |
| Raw client-generated deviceId as the vote identity | Forgeable; replaced by server-signed tokens. **[V]** |
| Session reminders feature | Dropped by the owner (2026-11-30). **[A]** |
| UOA tracking/storing attendees' CE credits | Rejected by the owner; replaced by a launch-only OE Tracker button. **[A]** |
| Using a second ASC record for the app | `6763956551` never released; the live record is `6762055147`. **[A]** |
| Matching saved sessions to re-imported sessions by title/time | Ambiguous and misleading; replaced by keeping orphaned bookmarks visible. **[V]** |
