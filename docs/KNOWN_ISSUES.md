# Known issues, limitations, workarounds and technical debt

Labels: **[V]** verified in code/git/tool output (2026-12-02), **[A]** assumed, **[X]** cannot access. Baseline `origin/main` `36c7f19`.

## A. Known bugs and gaps

| # | Issue | Impact | Status / suggested fix |
| --- | --- | --- | --- |
| 1 | ~~**`slidesUrl` is dropped on live load.**~~ The app supported a slides link but the DB/API/admin/mapper did not carry it. **[V]** | Slide links never appeared with live data | **Resolved in PR #6 (2026-12-16):** nullable `conference_sessions.slides_url` (additive), API (bulk/CSV import, PATCH, clone, read), OpenAPI + generated clients, admin editor field + `slidesUrl` CSV column, app mapper. Server and app accept only `http://`/`https://` links. |
| 2 | **Vote close/insert race.** "Voting open?" is checked in a separate query from the vote INSERT (`voting.ts` about lines 436-450). A vote can be stored in the instant after an admin closes voting. No votes are lost or doubled. **[V]** (load test report) | Tiny close-timing edge case | Make the check and insert one atomic statement/transaction. Needs tests (voting is high stakes) and owner approval. |
| 3 | **Results counted in JavaScript.** `/voting/results` loads every ballot's trustee picks into memory and counts in JS. **[V]** | Fine for ~1,000 votes; not a concern at UOA size | Move to SQL aggregation if scale ever grows. |
| 4 | **Voting error message** showed "Voting is Closed" when a token request failed (including HTTP 429). **[V]** on `main` | Misleading to voters | Fixed in **PR #6** (open, unmerged). |
| 5 | **Per-IP vote limit of 200/hour on `main`** is too low for a shared venue network. **[V]** | Voters 201+ get HTTP 429 | Raised to 500 in **PR #6**. Replit Secrets overriding the default must be changed too **[X]**. |
| 6 | **Rate limiter counts every attempt** (including invalid/duplicate submits), so retries eat the shared quota. **[V]** | Wasteful at a shared IP | Optional: count only successful votes. |
| 7 | **Vote identity is per app install / token, not per person.** Clearing storage or reinstalling can yield a new token, up to the per-IP cap (documented in `voting.ts`). Raising the cap widens that window. **[V]** | Possible double voting by a determined person | Lasting fix: tie votes to badge identity (Release 2). Paper ballots remain backup. |
| 8 | ~~**Voting integration tests were not run for PR #6.**~~ `test:voting` writes/deletes rows; never point it at production. **[V]** | | **Resolved 2026-12-16:** `test:voting` (7/7), new `test:ratings` (7/7), `test:push`, `test:community` and `test:operator-sessions` all passed against a throwaway local Postgres 16 (own schemas, dropped afterwards; database deleted after the run). Still no CI: re-run by hand before merges that touch voting. |
| 9 | **Untracked stray `app.json` (`{"expo":{}}`) exists at the repo root of the advisor's local clone** (created 2026-11-28). It is not in GitHub. **[V]** | None; do not commit. It may confuse Expo config resolution if a tool picks it up | Delete locally. |
| 10 | ~~**PR #6 does not bump the app version.**~~ **[V]** | | **Resolved:** `event.json` version is **2.0.4** in PR #6 (build numbers stay with EAS). |
| 11 | **Ratings: one person can still collect several identities.** Since 2026-12-16 (PR #6) ratings require the server-signed, conference-bound device token from `POST /api/voting/device`; made-up or missing tokens get 401, so invented rater IDs no longer work. But a determined person can still fetch many real tokens (reinstall / clear storage / script), limited only by `VOTE_DEVICE_TOKENS_PER_IP_PER_HOUR` per network. **[V]** | Casual stuffing stopped; deliberate stuffing still possible within the token-issue cap. Ratings are **not** "secure" | Lasting fix: badge identity (Release 2). The ratings table stores only an HMAC-derived `rater_key`, never the token id that `congress_votes` stores, so ratings cannot be linked to ballots. |
| 12 | ~~**Ratings limit of 60 per hour per IP** would block a room on shared venue Wi-Fi.~~ **[V]** | | **Resolved in PR #6:** 60 per rater (signed token) per hour (`RATING_SUBMISSIONS_PER_RATER_PER_HOUR`) and **no per-network cap** (Jarf, Dec 16, 2026: never limit successful actions per IP). Made-up raters are refused by the signed-token check. Tested: 300 tokens on one IP x 5 ratings all saved, plus more after that; one token is refused after 60. The in-memory caveats in section B still apply. |
| 13 | **Old app versions keep calling Replit.** Phones with 2.0.4 or older (every build until the app is switched to the new server in a later build) have `expo-conference-hub.replit.app` built in. OTA is off, so they cannot be redirected. **[V]** | When the Replit deployment is shut off, those copies stop loading live data (bundled content still shows), and voting/ratings/community stop working for them | Keep Replit running until the new build is live in both stores and attendees have updated (owner plan: keep Replit Core until about late Jan / early Feb 2027). See `docs/MIGRATION_OFF_REPLIT.md`. |
| 14 | **Ratings and voting share the token-issue limit.** Both use the token from `POST /api/voting/device`, capped per IP by `VOTE_DEVICE_TOKENS_PER_IP_PER_HOUR` (default 500). A phone fetches its token once and keeps it, so this is normally one request per install. **[V]** | During the business meeting, devices that are fetching their first token for ratings use the same hourly budget as voters on that network | Keep the cap at 500+ for event week (owner step); watch for 429s. Badge identity in Release 2 removes the shared budget. |
| 15 | **Committed `static-build/` bundles hard-code the Replit host** (`artifacts/conference-app/static-build/**`, about 140 mentions). They are old generated output (see technical debt #6), not used by store builds. **[V]** | None for store apps; they would point at Replit if served | Regenerate or remove when the Replit hosting is retired; not changed in PR #6. |
| 16 | **A photographed or picked-up unclaimed badge can be claimed by someone else** (Release 2). **[V]** by design | The real person then sees "already claimed" | Mitigations: the first claim shows the name for "Is this you?", one phone per badge, the desk can Release claim or Issue new code (old phone and old code stop working at once), and the Claim banner pushes people to claim early. Documented in the spec (section 12). |
| 17 | **The wrong-code block also holds back correct claims on the same Wi-Fi** (Release 2). After 150 failed codes in 10 minutes from one network (raised from 40 after Gerald's review so a whole room can't lock itself out) (`BADGE_CLAIM_FAILURES_PER_IP_PER_10_MIN`), every claim from that network gets "please wait" until those failures are 10 minutes old. Refused attempts are not counted, so it never lasts more than 10 minutes. **[V]** tested | A burst of typos at the venue could pause claiming for a few minutes | Chosen because letting correct codes through while blocked would not slow a guesser at all; the 8-character code (about 853 billion combinations) is the real protection. QR scans do not produce typos. If it happens at the venue, raise the env var and restart. |
| 18 | **Attendee sessions share the vote-token secret** (different purpose string, so the tokens are not interchangeable). **[V]** | Changing `VOTE_TOKEN_SECRET` also signs every phone out of its claimed badge; people then need the desk to Release their badge before claiming again | Never change it during the congress. Same carry-over rule as voting when moving hosts (`docs/MIGRATION_OFF_REPLIT.md`). |
| 19 | ~~**Spec conflict on exhibitor dates**~~ (Release 2). SPEC section 9 said exhibitor access is "disabled June 20", but also that exhibitors may export until June 27, which the lead-use agreement promises. **[V]** | | **Decided by Jarf (Dec 16, 2026):** new lead scans stop after Sunday June 20, 2027; sign-in and export stay open through Sunday June 27, 2027; codes are disabled when the export window closes. Built that way (`lib/retentionSchedule.ts`). |
| 20 | **Exhibitor access codes depend on the server secret** (stored as an HMAC keyed with it). **[V]** | If `VOTE_TOKEN_SECRET` changes, every exhibitor code stops working until staff regenerate it | Same rule as #18: never change the secret during the event; carry it over when moving hosts. |
| 21 | **The cleanup runs from the timer built into the server** (Release 2). **[V]** | A step runs within about 5 minutes of its date (3 a.m. Mountain): the quiet timer plans a check for each date and otherwise only checks once a day, so the free Neon database can sleep. A pause/resume made on *another* server is noticed at that server's next daily check. If the server is down on a date, the step runs about a minute after it is back | Decided (Jarf, Dec 16, 2026): the new host is an always-on Render paid server, so no outside scheduler or Render cron job is used. Missed dates catch up by design. Backups on the database host keep deleted data until their window passes; the Privacy screen says so. |
| 22 | **A test or dev server started from a copy of the production database after a cleanup date will run the cleanup on that copy.** **[V]** | Only the copy is affected | Set `RETENTION_TOOL_ENABLED=false` on any non-production server that uses a database copy. |
| 23 | **Badge sheets must be printed at 100% scale** (Release 2). **[V]** checked in Chrome's PDF output | If the print window is set to "Fit to page", badges come out slightly smaller than the 4 x 3 in holders | The print view tells staff to pick Letter, portrait, scale 100% (Actual size), no headers/footers, and has a one-badge test print. Check the first sheet against a holder. |
| 24 | **Reusing conference 1 for 2028 needs a new schedule entry first** (Release 2). The cleanup rules now only touch data created before July 1, 2027 Mountain Time, so 2028 data is safe from the 2027 rules (Gerald's review, Dec 16, 2026). Two things still follow conference 1's 2027 dates: (a) the exhibitor gates in `lib/retentionSchedule.ts` (new scans close June 21, 2027; sign-in/export close June 28, 2027), so exhibitors on conference 1 could not scan in 2028; (b) people whose badges were voided on July 13, 2027 are reported as "skipped (voided)" if the same person is imported again. **[V]** | Medium for 2028 | Before the 2028 event: either create a new conference for 2028 (the clone feature) so it gets its own schedule, or add a reviewed 2028 schedule. A new conference is the simpler, safer choice. |
| 25 | **A brand-new empty database is not enough** (found while preparing the move off Replit). Some live tables and columns were created by an older tool and the server doesn't create them itself: at least `community_profiles` and `congress_photos.hidden`. On an empty database, photo upload and photo serving fail. **[V]** | High for a new host | Move by copying the whole live database (`scripts/copy-db-to-neon.sh`), never by starting empty. A later PR can add `CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` for these. |
| 26 | **Logos and speaker photos uploaded in the dashboard don't display.** They are stored, but `GET /api/storage/objects/*` only serves rows in `congress_photos` (community photos), so other uploads return 404. Same on Replit and on the new storage. **[V]** | Low | Serve them through a check on `conferences.logo_url` / speaker `photo_url`, in its own PR. |
| 27 | **Neon free plan: awake hours.** The free plan includes about 400 awake hours a month at the smallest size and pauses the database when they run out. The server now lets it sleep (`/api/livez` for Render's health check; `PUSH_SCHEDULER_IN_PROCESS=quiet`). The Release 2 cleanup timer is quiet too (checks at each rule's date, after a pause/resume, and once a day). **[A]** for Neon's figures | Medium | Set Neon's compute to a fixed 0.25; watch usage in Neon; consider the paid plan for event week. |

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
| `app.set("trust proxy", 1)` | Needed so `req.ip` is the proxy-seen address (limits and lockouts key off it). Do not trust the left-most `X-Forwarded-For`. **Assumes exactly one proxy in front of the API**; re-check on any new host (`docs/MIGRATION_OFF_REPLIT.md`). |
| Ratings store `rater_key` (HMAC of the token id), not the token id | Secret-ballot safety: `congress_votes` stores `t:<token id>`; storing the same id with ratings would let someone link a person's ratings to their ballot. |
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
