# Developer handoff

Prepared 2026-12-02 for Claude Code (or any developer/AI tool) taking over coding of the UOA conference app from the previous AI assistant ("Gerald"). The goal is a **seamless transition, not a rebuild**: keep what works, learn from what happened, and ask before changing anything big.

Labels: **[V]** verified from code/git/GitHub/tool output on 2026-12-02 · **[A]** assumed or taken from the owner's/assistant's notes and not independently verifiable · **[X]** cannot access (Replit, App Store Connect, Play Console, Expo dashboard, DNS, secret values). Treat **[A]** and **[X]** as questions for the owner.

Read first: `CLAUDE.md` (mandatory rules). Companion docs: `ARCHITECTURE.md`, `DEPLOYMENT.md`, `KNOWN_ISSUES.md`, `ROADMAP.md`.

## 1. The project in plain words

- **Owner:** Jeff Simmons, OD, called "Jarf". Optometrist and president of the Utah Optometric Association (UOA). He is not a developer. He approves every merge, deploy, store submission and anything that costs money. **[A]**
- **What it is:** a conference app (iOS + Android) with an admin dashboard and an API, built for the UOA Annual Congress and designed as a white-label template for other events. **[V]**
- **Status:** the owner approved building the planned features (Nov 30, 2026). **2027 is the first live event.** The 2026 build was never used at a live congress. **[A]**
- **Roles going forward:** Claude Code writes and modifies code. Gerald advises, writes specs/prompts, reviews your changes independently, and challenges recommendations. Gerald will not edit app code unless the owner asks. The owner decides.
- Support for the app is handled personally by the owner. **[A]**

## 2. History (what happened, verified from git unless marked)

| Date (2026) | Event |
| --- | --- |
| Jun 5-8 | Initial app on Replit; first store build setup; pnpm/corepack fixes for the Android workflow **[V]** |
| Jun 18 | Multi-conference architecture: config/theme system, API + DB multi-tenancy, admin dashboard at `/admin-dashboard` **[V]** |
| Jul 1 | Mobile content wired to admin dashboard (live data); push-notification and build-crash fixes; store version bumps **[V]** |
| Sep 30 | Community features (photo comments, discussions, leaderboard), moderation, decision history CSV, named operator sessions, bookmark preservation, schedule tabs, safe-area preview **[V]** |
| Oct 17 | PR #1 (closed) replaced by **PR #2**: security hardening + reliable push **[V]** |
| Oct 19 | EAS `appVersionSource: remote` fix after Android workflow failed on every push **[V]** |
| Oct 27-28 | **PR #3** white-label template (`events/<slug>`); **PR #4** iOS ASC record **[V]** |
| Oct 29 | **PR #5** app polish; version 2.0.3; iOS 2.0.2 live in App Store **[V]** git, **[A]** store state |
| Nov 25 | Local load test of voting (300/500/1,000 votes exact) and a decision to raise limits **[A]** |
| Nov 30 | Owner approved the plan and chose a small update first, the rest later; **PR #6 (Release 1)** opened **[V]** PR, **[A]** decision |
| Dec 2 | Coding moves to Claude Code; this handoff **[A]** |

## 3. Important architectural and design decisions (and why)

1. **pnpm monorepo, one shared API, many store apps.** Each event is its own branded store app from `events/<slug>`; they all talk to one API keyed by `conference_id`. Why: sell/reuse the template without running separate servers. **[V]**
2. **No attendee login.** Identity is a device ID / session token / signed voting token. Why: many attendees are registered by employers and never see registration email; the owner prioritizes ease of participation over strong verification and considers device changes rare. Do not add login or recovery friction without a new request. **[V]** (`.agents/memory/conference-community-policy.md`)
3. **Shared admin PIN** (with lockout, 10+ chars) instead of accounts. Why: simple for a small volunteer-run association. Named operator sessions give attribution but are self-identified. **[V]**
4. **Community: public named leaderboard, content appears immediately, moderation is reactive.** Why: owner wants visible competition for engagement with a professional audience. Reported content is not hidden automatically; moderators decide. **[V]**
5. **Server-signed, conference-bound voting tokens + DB unique constraint** for one vote per token. Why: the raw deviceId was forgeable; DB constraint made concurrent double submits safe (verified by load test). Limit is per install, not per person (known gap). **[V]**
6. **Runtime additive DDL, no migrations, no `drizzle-kit push`.** Why: Drizzle schema is partial; a push proposed dropping live tables. **[V]**
7. **OTA updates off.** Why: store-reviewed releases only; consequence is that every app change needs a store build. **[V]**
8. **Remote app version source in EAS.** Why: `autoIncrement` is unsupported with `app.config.ts`. **[V]**
9. **Per-event config in plain JSON (`event.json`) for store identity.** Why: `app.config.ts` is evaluated without TypeScript imports. **[V]**
10. **Live content from the database with a bundled fallback.** Why: UOA staff edit via the dashboard without a store build; the app still works offline/slow. **[V]**
11. **Bookmarks for missing sessions stay visible.** Why: avoid claiming an attendee saved something they did not. **[V]**
12. **OE Tracker is a launch button only.** Why: UOA must not be responsible for or store anyone's CE credits. **[A]** (owner decision)
13. **Badge QR identity (generated codes, admin-printed on plain cardstock, typed-code backup)** chosen over integrating with a registration system, because UOA's badges are plain cardstock and the app can generate codes from an uploaded list. **[A]** (owner picked this option)
14. **Session reminders dropped.** **[A]**
15. **Everything on a branch + PR; merge only on the owner's OK.** Why: a push/merge to `main` that touches the app starts a paid Android build, and each store build costs money and review time. **[V]** workflow; **[A]** owner rule
16. **Replit database republish is done by the owner himself** on the Replit website. **[A]**

## 4. Owner preferences (established; keep honoring them)

- "Do it for me": do the work; do not hand him manual technical steps unless unavoidable (store logins, Replit republish, approvals).
- Plain, short, non-technical language. Lead with a short action list (max 3) then details. Double-check weekdays against dates.
- He batches requests ("queue them, don't do anything yet", then "fix those now").
- Fixes go on a branch and test builds; **no merge until he has tested on his phone.** Say what each build costs. He is usage/credit conscious and wants efficiency.
- Blunt, fast feedback on copy and names is normal. Take it at face value.
- Nothing is sent, posted, published, merged or submitted without his OK.
- Never show the admin PIN in chat, demos or recordings; avoid real writes to the live server in demos/tests.
- Participation stays low-friction; leaderboard stays public; moderation stays reactive (see decisions 2 and 4).
- No EHR or patient data.
- Do not state or imply that the 2026 build ran at the 2026 congress.
- Closed/paused business topics (not engineering) should not be raised by you.
- Store submissions need his explicit yes. The next app version after 2.0.3 is expected to be 2.0.4. **[A]**

## 5. Bugs previously found and how they were resolved **[V]** from git unless noted

| Bug | Resolution |
| --- | --- |
| Android build failed on every push after `app.json` -> `app.config.ts` | `appVersionSource: remote` (`ef49a40`) |
| Android workflow pnpm version errors (Jun) | Pin pnpm 10.26.1 via corepack, `eas-build-pre-install.sh` |
| Push notifications failing / app build crash (Jul) | Reworked push; later full ticket/receipt tracking, `default` Android channel, FCM hook (PR #2) |
| Admin routes unprotected / weak PIN | Shared admin check, lockout, 503 if weak, production refuses start without PIN (PR #2) |
| Forgeable votes | Signed tokens, 426 for legacy submissions, per-IP limits |
| Booth check-in abuse | Hardened codes, constant-time compare, velocity limit, rotating codes option |
| Photo delete left files behind | Delete removes object + Drive copy |
| Error details leaked to clients | Generic errors only |
| Personal files and a PIN value in repo | Removed from `attached_assets` and `replit.md` (history may still hold them **[A]**; full history not scanned) |
| Duplicate conference seed on concurrent startup (Sep 30) | Seed made race-safe |
| Voting state single-row table broke multi-tenancy | Sequence migration + lazy rows (`.agents/memory/voting-state-multitenancy.md`) |
| SERIAL sequence conflicts after explicit-id seeds | `setval` after seed (`.agents/memory/serial-sequence-seed.md`) |
| Drizzle push stalled a merge by proposing drops | Removed automatic push |
| Community session token rejected after server change | App discards token, re-creates, re-posts name, retries once (PR #5) |
| Notification prompt hung | Closes on permission result; background registration with timeouts (PR #5) |
| Admin login looked broken on cold start | 25 s timeout, "Waking up the server..." message, warm-up (PR #5) |
| Missing `copeId` after live load (mapper dropped it) | Fixed in PR #6 (not merged) |
| Voting screen said "Voting is Closed" on network error | Fixed in PR #6 (not merged) |
| Web preview worklets crash / top inset hidden by phone frame | Metro shim; `PreviewSafeArea` |

## 6. Features currently under development

- **Release 1 (PR #6)**: see `ROADMAP.md` section 2. Not merged; Replit and store steps outstanding.
- **Release 2**: planned, no code yet (`ROADMAP.md` section 4).

## 7. Unfinished tasks and future enhancements

See `ROADMAP.md`. Short list: merge-ready review of PR #6; ratings abuse/limit decisions; version bump; Release 2 (badge QR identity, center button/5-button bar, directory with 3 privacy levels, exhibitor leads, camera wording, retention rule); `slidesUrl` fix; atomic vote close; docs upkeep.

## 8. Current-state verification (2026-12-02)

### 8.1 Verified **[V]**

| Question | Finding |
| --- | --- |
| Does GitHub have the latest code? | `origin/main` = `36c7f19` (PR #5 merge), fetched 2026-12-02. The only newer work is open PR #6 (`release1-2027-features`, `290cc3c`), which is pushed. |
| Uncommitted changes? | The advisor's local clone had **no modified tracked files and no stashes**. One **untracked** stray file `app.json` (`{"expo":{}}`) exists at the clone root; it is not in GitHub and should not be committed. Changes inside the Replit workspace cannot be seen **[X]**. |
| Local branches not on GitHub? | None. All local branches track a GitHub branch. |
| Open PRs | **#6** (Release 1), open, mergeable, no reviews, no CI checks. |
| Closed/merged PRs | #1 closed (superseded), #2-#5 merged. |
| Open issues | **None** (no GitHub issues have ever been filed; `gh issue list --state all` returned nothing). |
| Branches on GitHub | `main`; open `release1-2027-features`; unmerged leftover `security-fixes` (PR #1, superseded); merged leftovers `security-and-push-fixes`, `template-v1`, `ios-asc-app-id`, `app-polish-fixes`. |
| CI | One workflow, `EAS Build`: Android AAB build on push to `main` touching `artifacts/conference-app/**`, plus manual dispatch. Last runs on `main` succeeded (2026-10-30 02:33 UTC for the PR #5 merge). Two earlier runs failed (Jun 8, Oct 17, both "Published your App" commits) before fixes. |
| Repo visibility / protection | **Public.** `main` has **no branch protection**. Actions secret `EXPO_TOKEN` exists. |
| Secrets in the repo? | A pattern scan of `origin/main` found only throwaway test-fixture PINs in test files; no private keys or tokens. Full git history was **not** scanned. `google-services.json` is git-ignored. |
| Backup tooling in repo | None. |
| Deployment config | `.replit` -> autoscale deployment; API on `/api` (8080), dashboard at `/admin-dashboard/`; app host `expo-conference-hub.replit.app` (from `eas.json`). |
| App versions in git | `event.json` version 2.0.3; EAS remote versioning. |

### 8.2 Assumed **[A]**

- iOS 2.0.2 is live; iOS build 25 (2.0.3) awaits "Add for Review"; Android versionCode 10 awaits promotion to production; PR #5 test builds were iOS 2.0.2 (24) in TestFlight and Android 2.0.2 (9) internal. (Owner/advisor notes.)
- Replit hosts the production API from this repo's code, and Replit's git integration syncs with GitHub.
- The owner republishes on Replit manually after merges that matter.
- Expo account name `jeffsimmonsod`; Firebase project `conference-app-29ec5`; ASC record `6763956551` unused.
- No staging environment exists.
- Support is handled by the owner personally.

### 8.3 Cannot access **[X]**

- **Which commit/branch is deployed to production** and when it was last published (not recorded in git; Replit Deployments history is the source).
- Replit Secrets values and which variables are actually set (including whether the vote limits are pinned at 200).
- Replit deployment type in force (autoscale vs always-on/reserved), VM size, scheduled-job configuration, and whether the DB sleeps.
- Postgres contents, size, connection limits, **backup/restore settings and retention**.
- Object Storage bucket contents; Google Drive connector state and the Drive folder.
- Expo/EAS dashboard: builds, credentials (APNs key, FCM V1 key), env vars (`GOOGLE_SERVICES_JSON`), project ownership.
- App Store Connect / TestFlight and Play Console state, review status, track assignments.
- Domain/DNS: any custom domain, registrar, or DNS records.
- Apple Developer and Google Play account owners/roles.

### 8.4 Data and configuration that exist only outside GitHub **[V]** by design

Production Postgres (all admin-edited content, attendees, votes, photos metadata, push tokens, community content, the generated vote-signing secret); Object Storage images; Drive photo copies; Replit Secrets; EAS credentials and env; Apple/Google/Firebase configuration; GitHub `EXPO_TOKEN` secret.

## 9. Do not remove without understanding

See `KNOWN_ISSUES.md` section D (workarounds table). Highlights: remote version source, `@event` alias and `event.json`, community retry-once, cold-start admin handling, `trust proxy`, no DB push, orphaned bookmark display, 426 for legacy voting, startup throw without `ADMIN_PIN`.

## 10. Abandoned approaches

See `KNOWN_ISSUES.md` section E.

## 11. External services and access Claude will need

| Need | Why | Who grants | Notes |
| --- | --- | --- | --- |
| GitHub repo access (write to branches, open PRs) | Daily work | Owner (`jeffsimmonsod-dev`) | Public repo; `gh auth` or a scoped token; never merge to `main` without OK |
| Replit project access (view logs, Secrets names, Deployments history, DB tools) | Find the deployed commit; confirm vars; restarts/republish | Owner only | Owner should perform republishes and secret edits; Claude should be read-only/guided |
| A **disposable** Postgres | Run `test:voting/push/community`, load tests | Claude can create locally | Never production |
| Expo/EAS account (`jeffsimmonsod`) | Builds, credentials, env vars | Owner | Android builds cost money; iOS builds/submits only with approval |
| Apple App Store Connect / TestFlight | iOS review, builds | Owner | Submission is the owner's decision |
| Google Play Console | Android tracks | Owner | Same |
| Firebase project (`conference-app-29ec5` **[A]**) | FCM for Android push | Owner | `google-services.json` goes into EAS env, never git |
| APNs key | iOS push | In EAS credentials | |
| Domain/DNS | Only if a custom domain is introduced | Owner | None found |
| Google Drive (Replit connector) | Photo copies | Owner | |
| Expo Push service | Push | none (public API) | `EXPO_ACCESS_TOKEN` only if enhanced security is on |

## 12. Suggested first moves for the coding tool

1. Read `CLAUDE.md` and all docs; reply with your understanding in plain language. **Make no changes until the owner assigns a task.**
2. Verify the repo state yourself: `git fetch --all`, `gh pr list`, `git log origin/main -5`.
3. Task 1: review **PR #6** for merge-readiness (`ROADMAP.md` section 5). Do not merge. Report findings in plain language, including the ratings concerns (KNOWN_ISSUES #11, #12), the missing version bump, and whether a disposable DB run of `test:voting` passed.
4. Ask the owner to record the **deployed commit** from Replit Deployments and the actual Secrets state of the vote limits.
5. Only then plan Release 2 with the owner and Gerald.

## 13. Glossary (for explaining things to the owner)

- **PR (pull request):** a proposed change on GitHub that the owner can review before it goes into the main code.
- **Merge:** accept the PR into `main`. For app changes that starts a paid Android build.
- **EAS build:** Expo's cloud service that makes the installable app files; costs credits.
- **Store build/review:** Apple and Google review each new app version; takes time.
- **OTA update:** pushing app changes without a store review. Turned off here.
- **Republish (Replit):** making the server run the newest code; the owner clicks it.
- **Secret / env var:** a private setting (like the admin PIN) stored on Replit, never in the code.
- **Rate limit:** a cap on requests per IP address per hour; everyone on venue Wi-Fi shares one address.
