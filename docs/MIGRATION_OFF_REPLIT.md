# Moving the API off Replit (to `uoa-api.odchief.com`)

Written 2026-12-16 for PR #6. Labels: **[V]** verified in code or by a check, **[A]** assumed, **[X]** cannot see from here (new server, DNS, Replit settings).

## In plain words

**Decision (Jarf, Dec 16, 2026):** PR #6 keeps the app on `expo-conference-hub.replit.app`. The commit that switched it to `uoa-api.odchief.com` was reverted (with a revert commit). The move to the new server, an always-on Render paid server, is planned as its own change.

When a later build points the app at the new host, phones cannot be redirected afterwards (over-the-air updates are off), so that build must only be made once the new server is fully working.

**Gate:** run `scripts/check-api-host.sh <new host>`. It only reads (GET requests and one CORS question). Build only when it prints `RESULT: READY`.

**Status on 2026-12-16:** `uoa-api.odchief.com` **did not exist in DNS** (Google DNS answered "no such name"; `odchief.com` itself is served by Cloudflare DNS). **[V]**

**Old apps:** every phone with 2.0.3 or older calls `expo-conference-hub.replit.app`. Keep the Replit deployment running until the new build is live in both stores and attendees have updated (plan: about late Jan / early Feb 2027). **[A]** for the date.

## What must work on the new host before the app commit may ship

| # | Must be true | How to check | Notes from the code |
| --- | --- | --- | --- |
| 1 | `https://uoa-api.odchief.com` resolves and has a **valid HTTPS certificate** | `check-api-host.sh` (health check) | Phones refuse invalid certificates. The app adds `https://` itself; the build setting holds only the host name. |
| 2 | **Same API, same data**: `/api/healthz` is ok; `/api/conferences` lists UOA; `/api/conferences/1/sessions` has the same count as Replit | `check-api-host.sh` | Point the new server at a copy of (or the same) production database. Content edited on Replit after the copy will be missing unless you switch over in one step. |
| 3 | **Vote/rating token secret carried over** | By hand | Tokens already stored in phones stay valid only if the new server uses the **same** secret. If `VOTE_TOKEN_SECRET` was set on Replit, set the same value on the new server. If it was never set, the secret lives in the database table `congress_server_secrets` (row `vote_token`); the database copy must include that table. If the secret changes, apps quietly fetch new tokens (voting and ratings both retry once), but an attendee who already voted would get a fresh token and could vote again, so **do not change the secret between the start of voting and the end of the meeting.** **[V]** (`lib/serverSecret.ts`) |
| 4 | **Required env vars** set (names only): `DATABASE_URL`, `PORT`, `NODE_ENV=production`, `ADMIN_PIN`, `SESSION_SECRET`, `PRIVATE_OBJECT_DIR`, `PUBLIC_OBJECT_SEARCH_PATHS`; recommended `VOTE_TOKEN_SECRET`, `PUSH_CRON_SECRET`; vote limits at 500 | By hand | Server refuses to start in production without `ADMIN_PIN`. Full list: `docs/DEPLOYMENT.md` section 3. |
| 5 | **CORS** allows `https://uoa-api.odchief.com` | `check-api-host.sh` (preflight) | Today the allow-list is built from Replit's `REPLIT_DOMAINS` etc. (`lib/cors.ts`). Those are not set off Replit, so set `CORS_ALLOWED_ORIGINS=https://uoa-api.odchief.com` (plus any other web origin). Native phone apps send no Origin and are not affected; the browser dashboard and Expo web are. |
| 6 | **Client IP is correct behind the proxy** | By hand (server logs or a test request) | `app.set("trust proxy", 1)` trusts exactly **one** proxy hop. If the new host is, for example, Cloudflare in front of nginx in front of Node, that is two hops and `req.ip` would be a Cloudflare address (unrelated users share limits). If Node faces the internet directly, a client could fake `X-Forwarded-For` and dodge per-IP limits. Either way, set the hop count to match the real setup before going live. Per-IP vote, rating and PIN-lockout limits depend on this. **[V]** (`app.ts`, `lib/adminAuth.ts`) |
| 7 | **Path routing**: `/api/*` -> Node API (port from `PORT`); `/admin-dashboard/*` -> static files from `artifacts/admin-dashboard/dist/public` with fallback to `index.html` | `check-api-host.sh` (dashboard page) | On Replit this routing is done by Replit's router from `.replit-artifact/artifact.toml`. Build the dashboard with `BASE_PATH=/admin-dashboard/`. The new host needs its own reverse proxy rules. |
| 8 | **Photos/images (Object Storage)** work | By hand: upload a test image in a **test** conference, view it, delete it | `lib/objectStorage.ts` talks to Replit's local sidecar (`127.0.0.1:1106`) for credentials and signed URLs. **That does not exist off Replit**: uploads, image serving and photo deletes will fail until this is replaced (e.g. a Google Cloud Storage service account or another bucket). This is a code change, not done in PR #6. Existing images must also be copied out of the Replit bucket. **[V]** |
| 9 | **Google Drive photo copies** | By hand | `lib/googleDrive.ts` uses `@replit/connectors-sdk` (Replit's Google Drive connector). Off Replit it will fail; needs replacing (service account / OAuth) or turning off. Code change, not done in PR #6. **[V]** |
| 10 | **Scheduled push** runs | By hand | Replit has no built-in cron here either: an external scheduler must call `POST /api/push/run-scheduled` with `x-cron-secret`, or set `PUSH_SCHEDULER_IN_PROCESS=true` on a single always-on instance. |
| 11 | **Database backups** on the new host | By hand | Confirm automatic backups and a tested restore before event week. Dumps contain `congress_server_secrets`: keep them private. |
| 12 | **Always-on** during event week | By hand | In-memory rate limits and lockouts are per process; run one instance, or accept per-instance limits. |

Items 8 and 9 mean the new server is **not** a drop-in copy today: photos and Drive copies need code work first (or can be accepted as not working). Decide that before switching.

## Switch-over order (suggested)

1. Stand up the new server with a **copy** of the database; fix items 5-9; run `scripts/check-api-host.sh uoa-api.odchief.com` until READY.
2. Pick a quiet time (not during the business meeting). Freeze admin edits, take a final database copy, point the new server at it, re-run the check.
3. Only then make the app build that points at the new host, and submit it.
4. Keep Replit running (same database or kept in sync) until old app versions have aged out.
5. Retire Replit; remove `.replit`, the Replit sidecar code and `static-build/` in a later cleanup PR.

## Where the app's server address lives

PR #6 does not change it (see the decision above). When the app is switched:
- `artifacts/conference-app/eas.json`: `EXPO_PUBLIC_DOMAIN` (host only, no https://) in `production` (inherited by `uoa-2026` and `uoa-2026-apk`), `sample-event` and `sample-event-preview`.
- `events/uoa-2026/event.json` and `events/sample-event/event.json`: `serverDomain` (the fallback).
- No other hard-coded host in `app/admin.tsx`, `app/exhibit-hall.tsx`, `app/voting.tsx`, `services/community.ts`, `services/pushNotifications.ts`, `components/CourseFeedback.tsx`: they all use `conferenceConfig.apiBaseUrl` (built from `EXPO_PUBLIC_DOMAIN` / `serverDomain`). **[V]**
- `static-build/**` (old committed build output) still contains the Replit host about 140 times; not used by store builds, left unchanged (KNOWN_ISSUES #15).
- Nothing on the server or in production was changed.
