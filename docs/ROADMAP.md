# Roadmap

Labels: **[V]** verified in code/git/GitHub, **[A]** assumed / from owner notes (not re-verified in code), **[X]** cannot access. Dates are 2026 unless noted. Scope decisions come from the owner (Jeff "Jarf" Simmons, OD). Do not add features he has dropped.

## 1. Completed (on `main`, `36c7f19`) **[V]**

- Conference app: Home, Schedule (doctor + para tracks, 4 days, color-coded tracks, swipe between days), session and speaker detail, My Schedule (local), venue info + maps/floor plans with room overlay, sponsors by tier, updates feed, FAQ, notes, ZoomableImage, dark/light mode, iPad layout.
- Exhibit hall: booth QR check-in (printed QR or rotating 30 s codes), passport progress, raffle entries.
- Community: one feed of messages and photos (2.3.0; separate Photos and Discussion before) with likes, comments, reports, named leaderboard/prizes, reactive moderation, admin actions log + CSV export, named operator sessions.
- Voting: officer slate + trustee ballot per conference (4 candidates / pick up to 3 for UOA), signed device tokens, admin open/close/reset, ballot editor, live results.
- Push notifications: register on launch, admin send, scheduled announcements, tickets + receipts, per-conference tokens.
- Admin dashboard (`/admin-dashboard/`): conferences (create/clone), speakers, sessions (CSV import, edit dialogs), sponsors, logo upload, push, voting, community moderation.
- Security hardening (PR #2): admin PIN rules + lockout, CORS allow-list, signed voting tokens, booth check-in hardening, photo delete removes storage + Drive copies, no internal error details to clients.
- White-label template (PR #3): `events/<slug>`, `EVENT` env, sample-event starter, per-event EAS profiles, `docs/NEW_EVENT.md`, per-conference ballot.
- iOS store record targeting (PR #4).
- Polish (PR #5): community session recovery, notification prompt fix, swipeable tabs/days, admin login timeout/feedback, smoother transitions/perf. Version bumped to **2.0.3**.
- Local load test (2026-11-25, not on Replit): 300/500/1,000 simultaneous votes stored exactly once, tallies exact (`REPORT.md` on the advisor's box).

### Version 2.4.0 (branch `feature/v2-4-0`, waiting for Jarf's review) **[V]**

Course Q&A with presenter links, polls in Community, sponsor and exhibitor report (PDF + CSV), membership and PAC links, and iOS builds on Xcode 27 (Expo SDK 57). Order: merge starts a **paid** Android build; deploy the server **before** the new app reaches anyone; iOS is built and submitted separately. Still to come from UOA: the membership and PAC addresses.

## 2. In progress: Release 1, PR #6 (open, unmerged, branch `release1-2027-features`, commit `290cc3c`) **[V]**

| Item | Detail |
| --- | --- |
| Voting limit | Default per-IP tokens and submits 200 -> 500 per hour (env overrides still win) |
| Voting error message | Token/network failure shows "Couldn't connect, tap to try again" with a retry button; "Voting is Closed" only when the server says closed |
| OE Tracker button | **Scan for CE** button on CE course pages opens the official OE Tracker store page (iOS id `533351358`; Android `market://` with https fallback, package `com.saritasa.arbo.oetracker`). Launch-only. **UOA does not track anyone's credits.** JS only, no native config change |
| CE hours | Optional `ceHours` plus existing `copeId` on `conference_sessions`; through API, admin session editor, CSV import and the client mapper (which used to drop `copeId`). My Schedule shows a total of official COPE hours (a repeated `copeId` counts once; hidden if no saved session has hours) |
| Ratings | 1-5 stars + optional comment per course; one rating per signed device token per session (upsert); admin per-session view (average, count, comments) + CSV export. Since 2026-12-16: requires the voting-style signed token (401 otherwise), stores only an HMAC-derived rater key, limit 60/rater/hour and no per-network cap, CSV export neutralizes spreadsheet formulas |
| Slides links | `slidesUrl` now flows DB -> API -> admin editor/CSV -> app (KNOWN_ISSUES #1); http/https only |
| Version | 2.0.4 |
| Server address | 2.2.0 switches the app to `uoa-api.odchief.com` (Render). Merge only after the Replit-to-Neon cutover is finished and `scripts/check-api-host.sh uoa-api.odchief.com` prints READY (`docs/MIGRATION_OFF_REPLIT.md`). Replit stays up for 2.1.0 and older until they age out, then a cleanup PR removes it |

PR #6 status (2026-12-16): typecheck passed; API unit tests 23/23; dashboard CSV test 3/3; `test:voting` 7/7, `test:ratings` 7/7, `test:push`, `test:community`, `test:operator-sessions` passed against a throwaway local Postgres. Not tested on a phone or against the live server. **[V]**

**Owner steps before/after merge (Release 1):** restart the API on Replit so additive schema runs (`cope_id`, `ce_hours`, `slides_url` columns; `conference_session_ratings` table); set the two vote env vars to 500 or delete them if Secrets pins 200; enter official CE hours in the admin editor; test; then approve merge (**starts a paid Android build**); then iOS build/submit and Android promotion. **[A]** for the owner's progress.

**First job for the coding tool:** review PR #6 for merge-readiness (see section 5 below) and report to the owner. Do not merge.

## 3. Owner's pending store steps (not code) **[A]** / **[X]**

- iOS build 25 for version 2.0.3: "Add for Review" in App Store Connect.
- Android versionCode 10: promote from internal testing to production in Play Console.
- PR #6 sets the next version, 2.0.4.

## 4. Planned: Release 2 (identity, directory, leads) **[A]** (owner-approved scope, nothing built yet)

Originally deferred until after Dec 4, 2026 to conserve the previous tool's usage credits; with Claude Code, sequence it by the owner's priorities. The 2027 congress is the first live event (exact dates **[X]**).

**Status (2026-12-16):** spec committed as `docs/RELEASE2_SPEC.md` (with `docs/RELEASE2_OPEN_QUESTIONS.md`, all answered). Server work is split into stacked draft PRs to stay reviewable: badges (import, desk add, print data), identity (claim, privacy, directory, scans), exhibitors and leads, data cleanup. Then the admin dashboard PR, then the one phone build (2.1.0) after PR #6 merges.

### 4.1 Badge QR identity (owner picked this option)
- UOA uploads the **registration list**. The app generates a **unique code per person**. The admin dashboard prints **badge sheets** for UOA's **plain cardstock badges**. Attendees scan to **claim** their profile, with a **typed-code backup**. **Late registrants** can be added and printed on the spot.
- Purpose: stop one person getting two votes by reinstalling, enable the directory and exhibitor lead scanning, and let attendees share contact info deliberately.
- Open questions: registration-list columns and format; code length/alphabet (unambiguous characters for typing); one device per claim vs. multi-device; what happens when a code is claimed twice; badge layout and sheet size; whether to tie vote tokens to badge identity (the owner called this a later optional extra).

### 4.2 Center share/scan/privacy button + 5-button bottom bar
- Bottom bar becomes: **Home, Schedule, big center button, Community, More**, with **My Schedule folded into Schedule or More**.
- Center button: show/share **my QR**, **scan someone**, and the **privacy toggles**. Today the bar has five tabs (Home, Schedule, My Schedule, Community, More) and is swipeable; keep swipe behavior working.
- Note: there is **no client QR-generation library** today; the server generates booth QR images. `expo-camera` (already included) can scan.

### 4.3 Attendee directory with three privacy levels
- **Hidden**, **Name only (default: name, practice, city)**, **Full profile (adds email and phone)**. Respect the level everywhere (directory, scans, exhibitor leads, exports).
- New personal data is stored: define retention (see 4.6) and what is exportable.

### 4.4 Exhibitor lead scanning
- Exhibitors scan an attendee's QR; what they receive depends on the attendee's privacy level. Exhibitors need **their own login or a staff mode** (not the shared admin PIN) and a **self-serve lead export**.
- Open questions: exhibitor credential model, per-booth isolation, export format, consent text.

### 4.5 Camera permission wording
- Update `ios.cameraUsageDescription` in `events/uoa-2026/event.json` (currently "Used to scan booth QR codes in the exhibit hall") in the **same native build** that adds people scanning. Needs an iOS build and review; Android permission list already includes camera.

### 4.6 Data retention rule
- Decide how long attendee profile/lead/rating/vote-identity data is kept after the event, and how it is deleted. Owner approval needed before implementing deletion jobs (destructive).

### 4.7 Optional extras (not yet approved to build)
- Atomic vote close + insert (see KNOWN_ISSUES #2); count only successful votes toward the rate limit (#6); later, tie votes to badge identity (#7).

## 5. PR #6 merge-readiness checklist (for the first review)

1. Read the diff (22 files, about +871/-41). Confirm only additive DB changes (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`) and no change to vote counting.
2. Confirm `ceHours`/`copeId`/`slidesUrl` flow through every layer (DB, API, OpenAPI + generated files, admin editor, CSV import, client type and mapper). *(slidesUrl added 2026-12-16)*
3. **Ratings abuse/capacity (first-pass finding, see KNOWN_ISSUES #11 and #12):** the endpoints identify the rater by an unsigned client `X-Device-Token` (only length-checked, 8-128 chars) and cap submissions at 60 per hour per IP. Decide whether that is acceptable. Admin ratings route does use `requireAdmin`. *(Addressed 2026-12-16: signed token + per-rater limit; see KNOWN_ISSUES #11/#12.)*
4. Confirm both `app/my-schedule.tsx` and `app/(tabs)/my-schedule.tsx` behave the same.
5. Run typecheck and unit tests; run `test:voting` against a **disposable** Postgres.
6. Check `voting.tsx` retry UX: network failure, 429, closed state, and "not configured".
7. Version bump: done (2.0.4). Decide whether to batch with other phone changes (each store build costs money and review time).
8. Write a plain-language summary for the owner, including: merge starts a paid Android build; owner Replit steps; env var overrides.

## 6. Other ideas discussed **[A]**

- Fixed sponsor spot on the Home header ("Brought to you by" with a sponsor logo, event/org logo on the left; set per event in config; omit if none). Not a splash screen.
- Match the feature set of common conference apps for the base template; extras as add-ons.
- A short demo video flow using the complete UOA 2026 content as the example event (no real PINs on screen, no writes to the live server).
- Practice poll at the start of the business meeting; paper ballots as backup.
- Always-on server and database for event week; reserved/larger VM.
