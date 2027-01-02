# Architecture

Labels: **[V]** verified from code/git/tool output (2026-12-02), **[A]** assumed, **[X]** cannot access. Baseline: `origin/main` `36c7f19`. Changes that exist only in open PR #6 are marked *(PR #6)*.

## 1. Purpose and users

- **Purpose:** one app for an association's annual conference: schedule, speakers, sponsors/exhibitors, venue maps, announcements, community photo feed, exhibit-hall passport/raffle, and business-meeting voting. **[V]** (code)
- **Intended users:** attendees (optometrists, paraoptometrics, staff) on their own phones; UOA staff/admins (shared admin PIN); the owner. **[V]**/**[A]**
- **Goals:** a low-friction attendee experience (no login), a sellable white-label template for other conferences, and reliable live voting for ~200 people at the business meeting. **[A]** (owner notes)
- **Scale assumption:** a few hundred attendees on shared venue Wi-Fi. Max about 200 voters. **[A]** (owner)

## 2. Stack

| Layer | Technology | Evidence |
| --- | --- | --- |
| Monorepo | pnpm workspaces, Node 24, TypeScript 5.9, pnpm 10.26.1 | **[V]** `replit.md`, `eas-build.yml`, `pnpm-workspace.yaml` |
| Phone app | Expo SDK 54, React Native 0.81.5, React 19.1, Expo Router 6, React Compiler, new architecture on | **[V]** `artifacts/conference-app/package.json`, `app.config.ts` |
| Phone app from 2.4.0 | Expo SDK 57, React Native 0.86, React 19.2, Expo Router 57 (its own tab navigator; `react-native-tab-view` must stay installed, see KNOWN_ISSUES section D), iOS 16.4 or later, scene life cycle on | **[V]** `package.json`, `app.config.ts` |
| API | Express 5, `pg` pool (max 20), pino logging, esbuild bundle (`dist/index.mjs`) | **[V]** `artifacts/api-server` |
| Database | PostgreSQL (Replit-provided; `postgresql-16` module in `.replit`) | **[V]** config; hosting details **[X]** |
| Admin dashboard | React + Vite + Tailwind + shadcn/ui + TanStack Query | **[V]** `artifacts/admin-dashboard` |
| API contract | OpenAPI (`lib/api-spec/openapi.yaml`) -> Orval -> `lib/api-zod`, `lib/api-client-react` | **[V]** |
| Push | Expo Push service via `expo-server-sdk` | **[V]** |
| File storage | Replit Object Storage (Google Cloud Storage via Replit sidecar `127.0.0.1:1106`) and Google Drive copies via `@replit/connectors-sdk` | **[V]** code; bucket/connector config **[X]** | Off Replit (setting `OBJECT_STORAGE_PROVIDER=s3`): any S3-compatible bucket, Cloudflare R2 planned (`lib/s3ObjectStorage.ts`, chosen in `lib/storageProvider.ts`), same `/objects/uploads/<id>` paths; Drive copies off with `DRIVE_MIRROR=off`. **[V]**
| Builds | EAS Build/Submit (project id `78c58011-2ce2-4113-80cc-da38f4de6e59`), GitHub Actions for Android trigger | **[V]** |

## 3. Repository structure and important files

```
artifacts/conference-app/
  app/                    Expo Router screens. (tabs)/ = index, schedule, my-schedule, photos(Community), more
                          Root stack: session/[id], speaker/[id], para, speakers, venue, sponsors, updates, faq,
                          exhibit-hall, voting, admin, my-notes, my-schedule
  app.config.ts           Builds Expo config for ONE event chosen by env EVENT (default uoa-2026)
  eas.json                EAS build/submit profiles (production, uoa-2026, sample-event*, uoa-2026-apk)
  events/<slug>/          event.json (store identity), index.ts (config+content), content.ts, assets/
  events/sample-event/    Blank starter; events/types.ts is the contract
  metro.config.js         Resolves `@event` to the selected event; stubs react-native-worklets on web
  context/                ConferenceDataContext (live data + bundled fallback), Profile, Schedule, Theme
  services/               apiFetch (adds X-Conference-Id), community, deviceId, votingToken, pushNotifications
  components/             SessionCard, ExhibitHallMap, CommunityFeatures, modals ...
  server/, static-build/  Expo web/static hosting artifacts for Replit (static-build is committed output)
artifacts/api-server/
  src/app.ts              Express setup: trust proxy from TRUST_PROXY_HOPS (default 1), dashboard at /admin-dashboard when SERVE_ADMIN_DASHBOARD=true, CORS allow-list, X-Conference-Id middleware
  src/index.ts            Startup checks (ADMIN_PIN, PORT)
  src/routes/             admin, booths, community, conferences, health, map-calibrate, photos, push,
                          qr-codes, storage, voting, session-ratings *(PR #6)*, registrants + attendee + exhibitors + retention *(Release 2)*
  src/lib/                adminAuth, rateLimit, ratingLimits, signedToken, votingToken, serverSecret, slidesUrl, votingConfig, push, cors,
                          badgeCode, badgeClaimLimits, registrants, registrantImport, registrantTables, attendeeSession, exhibitorAuth, leadAgreement, retentionSchedule, retention, csv *(Release 2)*,
                          objectStorage/objectAcl, googleDrive, operator-session, ensureConferences
  src/data/uoa2026.ts     Seed data for conference 1
  test/, src/__tests__/   Test suites (see section 11)
artifacts/admin-dashboard/  Pages: login, conferences, conference-detail (tabs: overview, speakers, sessions,
                          sponsors, push, voting, community). PIN kept in sessionStorage.
lib/db/src/schema/index.ts  PARTIAL Drizzle schema (only conferences + a few tables)
lib/api-spec/openapi.yaml   API contract; codegen with `pnpm --filter @workspace/api-spec run codegen`
.replit, .replitignore      Replit run/deploy config (deploymentTarget = autoscale)
.github/workflows/eas-build.yml  Android build trigger
```

## 4. Multi-tenancy (conference model)

- One shared API serves many events, keyed by numeric `conference_id`. The phone app sends header `X-Conference-Id` on every call (`services/apiFetch.ts`); middleware in `app.ts` requires it (exempt: `/api/healthz`, `/api/conferences*`, `/api/admin/qr-codes`, `/api/admin/verify`, `/api/push/run-scheduled`, storage routes). **[V]**
- UOA 2026 is `conferenceId: 1`; the seeded row is created by `ensureConferences`. The API host the app calls is `EXPO_PUBLIC_DOMAIN` (`uoa-api.odchief.com` in `eas.json` from 2.2.0; 2.1.0 and older call `expo-conference-hub.replit.app`). **[V]**
- Each event is a separate store app built from `events/<slug>`; the API and database are shared. **[V]** (`docs/NEW_EVENT.md`)
- Live content (speakers, sessions, sponsors, config) is edited in the admin dashboard and stored in the database; the app falls back to the bundled `events/<slug>/content.ts` if the API is unreachable. **[V]** (commit `dab6445`, context code)

## 5. Database (PostgreSQL)

**Storage location:** a Postgres database attached to the Replit app, connection string in env `DATABASE_URL`. **[V]** variable name; the host, plan, size and backup settings are **[X]**.

**Schema management:** tables are created/altered at runtime by route modules (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, and some `DROP CONSTRAINT IF EXISTS`) the first time a route is hit or at startup. There are no migration files. Drizzle (`lib/db`) is partial and **must not be pushed**. **[V]** The `conferences` and course Q&A tables are created through `lib/tableSetup.ts` (one transaction behind a lock), because several route files create them at the same moment on startup.

| Area | Tables (all `[V]` from code) | Notes |
| --- | --- | --- |
| Tenants | `conferences` | name, org, dates, location, theme colors, logo, feature flags (voting/photos/exhibit hall) |
| Content | `conference_speakers`, `conference_sessions`, `conference_sponsors` | FK `conference_id` -> `conferences(id)` ON DELETE CASCADE; `UNIQUE(conference_id, external_id[, is_para])`. Sessions carry `copeId` (existing) and, *(PR #6)*, `ce_hours` and `slides_url` (http/https only) |
| Legacy content | `congress_sessions` | older table, still referenced in code |
| Voting | `congress_votes`, `congress_voting_state`, `congress_voting_config` | Votes unique per `(conference_id, device_id)`; `slate_vote` TEXT, `trustee_votes` TEXT[]; state `is_open` per conference; config holds trustee candidates + max picks (UOA seeded: 4 candidates, pick up to 3) |
| Secrets in DB | `congress_server_secrets` | Stores a generated voting-token signing secret if `VOTE_TOKEN_SECRET` is unset. **Sensitive; treat DB dumps as secret.** |
| Exhibit hall | `congress_booths`, `congress_booth_visits`, `congress_booth_scan_codes`, `congress_checkin_nonces`, `congress_attendees`, `congress_registration_rate` | Raffle = attendees who visited all booths |
| Community | `congress_photos`, `congress_photo_likes`, `community_profiles`, `community_discussions`, `community_replies`, `community_photo_comments`, `community_reports`, `community_settings`, `community_admin_actions`, `community_post_photos` + `community_discussion_likes` + `community_post_keys` *(2.3.0)* | Profiles keyed by `(conference_id, session_token)`. Feed storage: see section 10, "Community feed" |
| Push | `congress_push_tokens`, `congress_push_tickets`, `congress_push_sends`, `congress_scheduled_announcements` | One token row per conference + token; tickets track delivery receipts |
| Badge identity *(Release 2)* | `conference_registrants`, `conference_registrant_events`, `conference_badge_scans` | One row per registered person: random 8-character `badge_code` (31-symbol alphabet, unique per conference), contact fields, `privacy_level` (`hidden`/`name`/`full`, default `name`), `claimed_at` + `claim_session_id`, `printed_at`, `voided_at` (soft void; never hard-deleted), `details_deleted_at`. Unique `(conference_id, lower(email))` when email is set. Events log holds registrant id + action only. Separate from `congress_attendees` (raffle passport, unchanged). Import (`/api/registrants/import/preview` then `/commit`, the whole file of up to 5,000 rows in one request; the commit is one transaction; these two routes alone accept JSON bodies up to 3 MB, `lib/bodyParsers.ts`) matches on email, else name + practice, never changes a code and never deletes; for claimed people and anyone who used Delete my details, contact fields are theirs and an import does not overwrite them. Badge QR payload `UOA1:<conferenceId>:<CODE>` (no personal data), drawn as SVG on the server. The admin CSV export leaves badge codes out. |
| Exhibitor leads *(Release 2)* | `conference_exhibitors`, `conference_exhibitor_sessions`, `conference_exhibitor_leads` | One account per company: 10-character access code stored only as an HMAC (keyed with the server secret) plus the last 3 characters as a hint; `code_generation` goes up on regenerate; lead-use agreement version + acceptance time. Sessions: one row per sign-in, 4-day expiry, revocable. Leads: snapshot of exactly what the attendee shared at scan time (`privacy_level_at_scan`; email/phone empty unless Full), note, rating; `UNIQUE(exhibitor_id, registrant_id)` so a rescan updates. |
| Data cleanup *(Release 2)* | `conference_retention_state`, `conference_retention_runs` | Pause state per conference (overall `*` or one rule) and one audit row per run (rule, scheduled/manual, counts only, time). The dates live in `lib/retentionSchedule.ts` (approved by Jarf on Dec 16, 2026). |
| Ratings *(PR #6)* | `conference_session_ratings` | One rating per rater per session (upsert), unique index on `(conference_id, session_external_id, rater_key)`. `rater_key` = HMAC-SHA256(vote-token secret, `rating-rater:<conference>:<token id>`), so it can't be matched to `congress_votes`. Rows without `rater_key` (only possible in a pre-release `device_token` table) are ignored by the summary. |
| Course Q&A *(2.4.0)* | `conference_session_questions`, `conference_session_question_votes`, `conference_session_presenter_links` | Keyed by the course's `external_id`, like ratings, so a re-import with the same ids keeps its questions. One upvote per (question, Community session). One private presenter link per course. |
| Polls *(2.4.0)* | `community_polls`, `community_poll_options`, `community_poll_votes` | A poll belongs to one ordinary post (`discussion_id` or `photo_id`, deleted with it). One vote per (poll, Community session). |
| Sponsor report *(2.4.0)* | `conference_partner_stats`, `conference_partner_links` | Daily anonymous totals per listing (`view`, `link`), nothing about who looked; and records staff joined or separated by hand. |
| Membership and PAC links *(2.4.0)* | 7 nullable/defaulted columns on `conferences` (`membership_url`, `membership_button_text`, `membership_message`, `pac_url`, `pac_button_text`, `pac_message`, `support_card_on_home`) | Returned by `GET /conferences/:id/config`; copied when a conference is cloned. |

Object storage (photos, speaker images, logos): Replit Object Storage bucket (`PRIVATE_OBJECT_DIR`, `PUBLIC_OBJECT_SEARCH_PATHS`), plus Google Drive copies of uploaded photos (`drive_file_id`). **[V]** code; the bucket contents are **[X]**.

## 6. Authentication, authorization and roles

There are **no attendee accounts.** **[V]**

| Role | How identified | Capabilities |
| --- | --- | --- |
| Attendee | Anonymous. Client `deviceId`; community `session_token`; server-signed voting token | View content, save sessions locally, photos/community, booth check-in, vote once per token |
| Community participant | Name typed in app + server-issued session token (low friction by design) | Post photos, comments, discussions |
| Admin / staff | Single shared `ADMIN_PIN` in header `x-admin-pin` (admin dashboard sends `X-Admin-Pin`) | Everything administrative: push, content edit, booths/QR, voting controls, moderation, exports |
| Named operator | Dashboard login sends PIN + a name; server issues an HMAC-signed operator session (`SESSION_SECRET`) | Same admin power, but community moderation decisions are attributed to the typed name. **Self-identified, not verified.** |
| Cron caller | `x-cron-secret` = `PUSH_CRON_SECRET` (or admin PIN) | `POST /api/push/run-scheduled` |

Key mechanics **[V]**:
- Admin PIN: at least 10 characters, not a repeated character or simple sequence. In production the server **refuses to start** if `ADMIN_PIN` is missing; if weak, it starts but all admin routes return 503. Constant-time compare. Five wrong attempts lock that IP for 15 minutes. Lockout and rate limits are **in memory** (per process; reset on restart).
- Voting: `POST /api/voting/device` issues an HMAC-signed, conference-bound token; one vote per token (DB unique constraint). Legacy raw-deviceId submissions get HTTP 426. Per-IP limits on token issue and submit (defaults 200 on `main`; 500 in PR #6).
- Badge identity *(Release 2)*: claiming (`POST /api/badges/claim`, after `/badges/lookup` shows "Is this you?") is one atomic UPDATE (`... WHERE claimed_at IS NULL`), so two phones can never both win. It returns a signed attendee session (`v1.<session id>.<hmac>`, purpose `attendee-session:<conferenceId>`, same server secret as voting tokens but a different purpose, header `X-Attendee-Token`). Every attendee call re-checks `claim_session_id` in the database, so admin Release claim / Issue new code / Void cut off the old phone immediately. Privacy levels are applied on the server in one function (`sharedCard` in `lib/registrants.ts`) for scans and the directory; the directory lists only claimed people at Name only or Full who have seen the consent screen. Wrong-code protection counts **failed** claims only, per conference + IP (exact behavior in `lib/badgeClaimLimits.ts`); successful claims are never limited. Directory and scans are limited per attendee session, never per IP.
- Exhibitor leads *(Release 2)*: `POST /api/exhibitor/login` with the company code returns a signed session (purpose `exhibitor-session:<conferenceId>`, header `X-Exhibitor-Token`); every call re-checks the session row, the account (`disabled_at`) and `code_generation`. Disabling a company also revokes all its sessions in the same transaction, so turning it back on never revives old phones; regenerating the code does the same. Scans and exports are refused (403 `agreement_required`) until the current lead-use agreement (`lib/leadAgreement.ts`, text checked against the spec by a unit test) is accepted. `POST /api/exhibitor/leads` applies the attendee's level at that moment (also for scans queued offline); Hidden saves nothing. Every lead query filters on the exhibitor id from the session row, never from the request. Date gates come from `lib/retentionSchedule.ts` (approved schedule): new scans stop after June 20, 2027, sign-in and export after June 27, 2027.
- Admin dashboard Badges tab *(Release 2)*: the browser reads the CSV (`src/lib/registrantCsv.ts`: Excel BOM, quoted commas and line breaks, up to 5,000 rows; columns auto-matched by common names, staff can change them; only a name is required), sends the whole file to the preview endpoint in one request, shows the totals, and on Confirm saves the whole file in one request (one transaction: all or nothing). Badge sheets (`badge-sheets.tsx`, layouts in `src/lib/badgeLayout.ts`) are true-size Letter pages: 6-up 4 x 3 in (default, UOA's holders), 8-up 4 x 2.5 in, 10-up 4 x 2 in Avery-style; QR at least 1.4 in. Print data is fetched with the PIN in a header; badges are marked printed only after "Printed OK". `scripts/print-check/` renders the sheets to PDF and measures them.
- Admin dashboard Exhibitors and Data cleanup tabs *(Release 2)*: Exhibitors shows each company's code hint, agreement status and lead count; a new or regenerated code is shown once, with a printable access card, then never again; lead CSVs download from the server (formula-safe). Data cleanup lists every rule with its Mountain Time date, a live "if it ran now" count, what already ran (counts only), Pause/Resume for everything or one step, a paused banner, and an optional Run now (CLEAR + PIN, only once the date has come).
- Data cleanup *(Release 2)*: built **enabled and scheduled** (spec section 9). A quiet in-process timer (on by default; `RETENTION_SCHEDULER_IN_PROCESS=false` turns it off; ticks every 5 minutes, uses the database only at start, at each rule's date, after a pause/resume/manual run on this server, and at least daily) runs every due, unpaused rule once; this built-in timer is the scheduler on the always-on Render server (Jarf, Dec 16, 2026; no outside scheduler). `POST /api/retention/run-scheduled` (header `x-cron-secret: $PUSH_CRON_SECRET`, or the admin PIN) does the same check by hand. Rules run oldest first; a missed date runs at the next check. Each run is one transaction under a per-conference advisory lock, so several instances never double-run. Admins see a preview (counts) per rule and can pause/resume all or one rule; a manual run needs the rule's date to have come, the word CLEAR and the PIN typed again. **Date cutoff:** each schedule has `dataCreatedBefore` (2027: July 1, 2027, 00:00 Mountain Time) and every rule, in preview and in the run, touches only rows created before it (by each table's own creation time: `created_at`, `scanned_at` for leads, `first_scanned_at` for scans, `registered_at` for push tokens); an exhibitor account with a sign-in or lead on/after the cutoff is not deleted. This keeps a reused conference id's next-year data safe. Ballots (`congress_votes`) and Community tables are never touched. `RETENTION_TOOL_ENABLED=false` is an emergency off switch (default on).
- Ratings *(PR #6)*: the app sends the same signed token in `X-Device-Token`; invalid/missing -> 401 (the app drops it, fetches a new one and retries once). Limit: 60 saves per rater per hour; no per-network cap (Jarf, Dec 16, 2026), because the whole venue shares one IP. Shared helpers: `lib/votingToken.ts` (token purpose, verify, rater key), `lib/ratingLimits.ts`.
- Booth check-in: printed QR payload `uoa2026:boothcode:<boothId>:<code>` or live 30-second codes when `BOOTH_REQUIRE_ROTATING_CODE=true`; per-attendee velocity limit.
- CORS allow-list (Replit/Expo domains + `CORS_ALLOWED_ORIGINS`); native apps send no Origin and are unaffected.
- `app.set("trust proxy", 1)`: `req.ip` is the address seen by Replit's proxy. Everyone on venue Wi-Fi shares one IP, which is why limits are per-IP ceilings. The hop count is now the setting `TRUST_PROXY_HOPS` (unset = 1, as on Replit; 0 to 5 only, "trust everything" refused, `lib/proxyTrust.ts`). Admin page `/api/admin/client-address` (PIN form) shows which number is right on a live host. **[V]**

## 7. API surface (main) **[V]**

All under `/api`. Public: `/healthz` (checks the database), `/livez` (process only, no database; Render's health check), `/conferences*` (config, speakers, sessions, sponsors), `/booths`, `/attendees/register`, `/booths/checkin(-nonce)`, `/photos*`, `/community/*` (participant routes), `/voting/{state,config,device,status,submit}`, `/push/register`, `/storage/*`. Admin (PIN): `/admin/verify` (login), `/admin/qr-codes`, `/booths/admin*`, `/conferences` POST/PATCH/clone/bulk/logo, `/push/{send,schedule,scheduled,stats,history,check-receipts}`, `/voting/{results,open,close,reset}` + `PUT|DELETE /voting/config`, `/community/admin*`, `/session-questions/admin*`, `/partners/report`, `/partners/join`, `/photos/admin`, `/admin/map-calibrate` and related dev-calibration pages. *(PR #6)* adds `/session-ratings/:sessionId` (GET/POST) and `/session-ratings/admin`.

## 8. External services and integrations

| Service | Use | Where configured | Access |
| --- | --- | --- | --- |
| Replit | Hosting (autoscale deployment per `.replit`), Postgres, Object Storage, Secrets, dev preview | Replit project | **[X]** |
| GitHub `jeffsimmonsod-dev/2026-UOA-Annual-Congress` (public) | Source, PRs, Actions; secret `EXPO_TOKEN` exists | GitHub | **[V]** read access via `gh` |
| Expo / EAS (account `jeffsimmonsod`, slug `conference-app`) | Cloud builds, store submit, push credentials, EAS env vars (`GOOGLE_SERVICES_JSON` file env) | expo.dev | **[X]** (account name **[A]**) |
| Apple App Store Connect / TestFlight | iOS distribution; live app id `6762055147` | Apple developer account | **[X]** |
| Google Play Console | Android distribution (package `org.utaheyedoc.congress2026`; internal testing track) | Play account | **[X]** |
| Firebase (FCM V1) | Android push; project id `conference-app-29ec5` **[A]** | Firebase console + EAS credentials | **[X]** |
| APNs key | iOS push | EAS credentials | **[X]** |
| Expo Push API (`exp.host`) | Push delivery | `EXPO_ACCESS_TOKEN` only if "Enhanced push security" is on | **[X]** |
| Google Drive (via Replit connector) | Copies of uploaded photos | Replit connector | **[X]** |
| OE Tracker (ARBO) | Launch-only deep link to the store listing *(PR #6)*: iOS id `533351358`, Android `com.saritasa.arbo.oetracker`. No data is exchanged. | In code | **[V]** |
| Domain | App 2.2.0+ uses `uoa-api.odchief.com` (Render, custom domain in Cloudflare DNS); 2.1.0 and older use `expo-conference-hub.replit.app`. | Render / Replit | DNS records live in Cloudflare **[X]** |

## 9. Push notifications **[V]**

Devices call `POST /api/push/register` on every launch (token per conference). The app registers the Android channel `default` before the permission prompt and registers in the background with 10 s timeouts. Admin sends use `expo-server-sdk` with high priority; tickets are stored and receipts checked about 15 minutes later (tokens reporting `DeviceNotRegistered` are deleted). Scheduled announcements run via `POST /api/push/run-scheduled` (needs an external scheduler calling it every minute, or `PUSH_SCHEDULER_IN_PROCESS=true` on an always-on single instance; a DB claim prevents double sends). Android push needs `google-services.json` supplied to EAS (not committed) plus an FCM V1 key; iOS needs an APNs key in EAS credentials.

Whether a scheduler is currently configured on Replit is **[X]**.

In-process timer modes (`PUSH_SCHEDULER_IN_PROCESS`): `true` checks every 30 s; `quiet` (`lib/quietScheduler.ts`, for Render + Neon) only queries after start, at the next due time, after this server schedules/cancels/sends, and otherwise hourly, so a sleeping database stays asleep. Both send through the same claim-first code, so two servers never send one announcement twice. **[V]** `PUSH_SCHEDULING_MOVED=true` makes `POST /api/push/schedule` refuse with an "update the app" message (for the old server on switch day; announcements are scheduled from the phone app's admin screen). **[V]**

## 10. Phone app behavior worth knowing **[V]**

- Tabs (2.1.0): Home, Schedule, a round center button, Community, More. The four tabs are swipeable top-tabs (material-top-tabs + pager-view) behind a custom bottom bar; every file in `app/(tabs)/` becomes a pager page, so do not add files there casually. The center button is not a page: it opens the `/connect` stack route as a sheet (My badge, Scan someone, directory, people lists, Privacy, the booth code shortcut, and "Scan a lead" for signed-in exhibitors). Schedule swipes change the day, not the tab. `para`, `speakers`, `venue` are root-stack routes.
- My Schedule lives inside Schedule as an "All sessions | My Schedule" toggle (2.1.0); `/my-schedule` and `/schedule?view=mine` open it. Bookmarks are still local (AsyncStorage, same key as before), no login. Bookmarks whose session IDs no longer exist stay visible (see handoff). The COPE total and the OE Tracker "Scan for CE" launch button are there too (launch only; nothing about CE is stored).
- Badge (2.1.0, Release 2 spec 5): `context/BadgeContext.tsx` + `services/badge.ts`. Claim (scan or type the code, "Is this you?", privacy choice), My QR (drawn on the phone from the stored `qrPayload` with the pure-JS `qrcode` package and react-native-svg, so it works offline), privacy settings with Delete my details, directory, scan someone, people who scanned me. The badge session is stored under `uoa_badge_session_<conferenceId>`, separate from the exhibit hall raffle token. If the server answers `no_attendee_session` the phone forgets the badge and says the desk released it. "People I've scanned" (`uoa_my_people_<conferenceId>`) never leaves the phone.
- Scanner: `components/QrScanner.tsx` (expo-camera, QR only). `utils/badgeCode.ts` tells badge QR (`UOA1:<conferenceId>:<CODE>`) from booth QR (`uoa2026:boothcode:...`) so each scanner can say "that's a booth code" and vice versa.
- Exhibitor mode (2.1.0, spec 6): More > Exhibitor Login with the company's 10-character code. `context/ExhibitorContext.tsx` + `services/exhibitor.ts`. The Lead-Use Agreement must be accepted before scanning (text bundled in `utils/leadAgreement.ts` for offline reading; the server's copy wins when online). Scans made offline wait in `uoa_exhibitor_lead_queue_<conferenceId>` (QR text, note, rating only) and are sent when back, like the booth check-in queue; the attendee's privacy level is applied when the scan reaches the server. A manual Log out deletes the waiting scans (so they can't be sent under another company signing in on the same phone); being signed out by the server keeps them for the same company's next sign-in. Export CSV downloads the server's file and opens the share sheet (`expo-file-system` + `expo-sharing`).
- Privacy and data (2.1.0, spec 9): More > Privacy and Data, from `events/<slug>/privacyAndData.ts` (optional; leave it out to hide the screen). A unit test checks its dates against `api-server/src/lib/retentionSchedule.ts`. Contact: uoa@utaheyedoc.org.
- Voting screen fetches state/status/config once on open, then submits once; it does not poll.
- Community feed (2.3.0): the Community tab is **Feed | Leaderboard**. `GET /api/community/feed` merges `congress_photos` and `community_discussions` newest first; nothing was migrated. A post **with** photos is one `congress_photos` row (first photo; message = `caption`, optional `title`), its other photos are in `community_post_photos` (up to 6 in all). A post **without** photos is a `community_discussions` row (`title` may be empty). So comments, reports, hiding, deleting and scoring use the same tables and routes as before, by post type. Sharing is two steps: `POST /community/post-photos` per photo (private until shared; leftovers are removed after 24 hours), then `POST /community/posts`. The app sends the same `clientKey` for every try of one draft; `community_post_keys` maps it to the post it created, so a retry after a lost answer gets the original post (200) instead of a second one, even when two tries arrive together. If the draft was edited in between, the original stays as it was and the app says so and keeps the draft. Both kinds of like allow 60 per 10 minutes per attendee. Likes on photo-less posts are in `community_discussion_likes` and earn **no** points. Older apps keep using `/photos*` and `/community/discussions*`: they see a multi-photo post as its first photo, and a title-less post titled with its first words. Code: `components/CommunityFeed.tsx`, `PostCard.tsx`, `PostComposer.tsx`, `PhotoViewer.tsx` (also used by Admin > Photos), `utils/communityFeed.ts`; server `lib/communityFeedTables.ts`.
- Liked by (2.3.0): `GET /api/community/posts/:type/:id/likes` (`photo` or `discussion`, session required, visible posts of the conference only) returns `{ total, likers: [{ name, likedAt }] }`, newest first. Likes from phones without a community profile count in `total` but have no name. In the app the count sits in a summary row and opens the list; the Like button only toggles your own like. Code: `components/LikersSheet.tsx`.
- Comment threads (2.3.0): `community_photo_comments.parent_id` and `community_replies.parent_id` (nullable) point at a **top-level** comment; replying to a reply attaches to its top-level comment, so threads are one level deep. The server refuses a `parentId` that is hidden, or from another post or conference. Deleting (`ON DELETE SET NULL`) or hiding a comment keeps its replies, listed as ordinary comments (`parentId: null`); restoring a hidden one puts them back under it. Replies count and score like any comment. Apps before 2.3.0 ignore `parentId` and show a flat list. The comments screen loads all pages of 100.
- Course Q&A (2.4.0): `components/CourseQuestions.tsx` on the course page; routes in `routes/session-questions.ts`. Uses the Community session token, so posting restrictions, reports (`type: "question"`) and hide/restore (`PATCH /community/admin/content`, in the decision history) are the same as for posts. Order: most upvotes, then newest; answered ones last. Limits per attendee: 10 questions and 60 upvotes per 10 minutes. Questions alone are also checked for clearly abusive words (`lib/blockedWords.ts`), because they can be on a projector seconds later; the feed has no such check. The list refreshes every 20 s while the page is open.
- Presenter page (2.4.0): `GET /api/present/<token>` is a plain web page (`lib/presenterPage.ts`), no login. The 192-bit token in the link is the only key, is kept out of the server log, and reaches one course only. It refreshes every 5 s while visible and pauses after 4 hours without a click so a forgotten tab can't keep the database awake. A presenter can undo their own hide, never one made by staff. Dashboard: Q&A tab (copy, export, regenerate).
- Polls (2.4.0): `POST /community/posts` accepts `poll`; feed posts carry `poll` (null without one). Vote counts, including the total, are left out of the data until the attendee has voted or the poll has closed. A poll without a message stores its question as the post's text, so 2.2.0 and 2.3.0 show that text. Voting share-locks the poll row and closing locks it fully, so no vote lands after closing.
- Sponsor report (2.4.0): the app calls `POST /partners/count` when a sponsor listing or an exhibit hall booth is opened, or a website, phone or email is tapped. `lib/partnerReport.ts` shows one row per company by joining `conference_sponsors`, `congress_booths` and `conference_exhibitors` on a normalized name; a booth set on an exhibitor account joins only if the names start alike, so one company is never shown another's numbers. Staff fix the rest by hand. The PDF is made in the browser (`pdf-lib`); Print uses the same file.
- Community session recovery: on 403 "Invalid session token" or 400 "sessionToken required" the app discards its token, makes a new one, re-posts the name and retries once.
- Admin screen: PIN check with 25 s timeout and "Waking up the server..." after 3 s (autoscale cold start).
- iPad supported; content capped at 720 px wide on tablets.

## 11. Testing **[V]**

| Command | Needs DB | Covers |
| --- | --- | --- |
| `pnpm run typecheck` | no | All packages |
| `pnpm --filter @workspace/api-server run test:unit` | no | `security.test.ts`, `votingConfig.test.ts` (13 tests passed on PR #6 per its report) |
| `test:operator-sessions` | no | operator session signing |
| `pnpm --filter @workspace/conference-app run test:unit` | no | Phone app pure helpers (`artifacts/conference-app/tests/*.test.mjs`, Node's built-in test runner): QR parsing (badge vs booth), schedule toggle, privacy wording against the spec, QR output identical to the server's, My People, offline lead queue, agreement text, Privacy and data dates against the server schedule |
| `test:voting`, `test:push`, `test:community` | **yes, disposable** | Integration suites; they write/delete rows |
| `test:storage-objects` | **yes, disposable** | `GET /api/storage/objects/*`: community photos, conference logos and speaker headshots served; unrelated storage keys refused (own throwaway schema) |
| `test:partners` *(2.4.0)* | **yes, disposable** | Sponsor report, anonymous counting, joining records, membership and PAC settings. Course Q&A and polls are in `test:community` |
| `.replit` run button | uses `pnpm test:community` workflow | Replit "community-regressions" workflow |

There is **no CI test job** on GitHub: the only workflow starts an Android build. **[V]**
