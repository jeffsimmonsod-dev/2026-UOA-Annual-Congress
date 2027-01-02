# Deployment, hosting, backup and rollback

Labels: **[V]** verified from code/git/tool output (2026-12-02), **[A]** assumed, **[X]** cannot access (Replit, EAS dashboard, App Store Connect, Play Console, DNS were not logged into). Nothing here was changed in production.

## 1. Who does what

| Action | Who | Notes |
| --- | --- | --- |
| Write code, open PRs | Coding tool (Claude Code) | Branches only |
| Review PRs | Gerald (advisor) and owner | |
| Merge to `main` | Only when the owner says "merge" | May trigger a paid build |
| Republish API/admin on Replit | **Owner**, on the Replit website | Needed after server/DB changes **[A]** (owner notes: "republishing when there are database changes must be done by Jarf himself") |
| Store builds / submissions / promotions | Owner approves each one | Apple and Google accounts are the owner's |

## 2. Hosting layout

- **One Replit app** hosts the API, the admin dashboard and the Expo web/static pieces behind a path router. `.replit`: `deploymentTarget = "autoscale"`, `router = "application"`. **[V]**
  - API: path `/api`, port 8080, build `pnpm --filter @workspace/api-server run build`, run `node --enable-source-maps artifacts/api-server/dist/index.mjs`, health check `/api/healthz`. **[V]** (`artifact.toml`)
  - Admin dashboard: path `/admin-dashboard/`, static build `artifacts/admin-dashboard/dist/public`. **[V]**
  - Expo artifact: `expo-domain` router, served from the same Repl. **[V]**
- **Public host the phone app calls:** from **2.2.0**, `uoa-api.odchief.com` (the always-on Render server): `EXPO_PUBLIC_DOMAIN` in every `eas.json` profile and `serverDomain` in each `events/<slug>/event.json`. **[V]** 2.1.0 and older call `expo-conference-hub.replit.app` and can't be redirected, so Replit stays up, pointed at the same Neon database and R2 bucket, until those versions age out (KNOWN_ISSUES #13). Before the 2.2.0 build (merging its PR starts it), `scripts/check-api-host.sh uoa-api.odchief.com` must print READY (`docs/MIGRATION_OFF_REPLIT.md`).
- **Planned new host (not live):** one always-on Render web service (`render.yaml`, plan `0.5c-512mb`, $7/month) serving the API and the dashboard, a Neon Postgres database (free plan) and a private Cloudflare R2 bucket for photos. Everything is chosen by settings; with none of them set the code behaves exactly as on Replit. Step-by-step: `docs/MIGRATION_OFF_REPLIT.md`.
- **Custom domain / DNS:** none found in the repo. Whether one is attached in Replit is **[X]**. (DNS resolution could not be meaningfully checked from the documentation author's sandbox.)
- **Deployment type in force today:** repo says autoscale; the owner may have changed it in the Replit UI. **[X]**. Autoscale can sleep and cold-start (the admin screen has a "Waking up the server..." workaround), and in-memory rate limits/lockouts are per instance and reset when instances restart.
- **Which commit is deployed to production:** **[X]**. GitHub `main` is `36c7f19` **[V]**. Replit's own "Published your App" commits on `main` (latest `bc61d6d`, 2026-10-17) show that Replit has committed to this repo at publish time **[V]**, but there is no record in git of what Replit last *deployed* after PRs #2-#5 merged. **First task for the owner/Claude: open Replit > Deployments and note the deployed commit/time, then record it here.**
- **GitHub vs Replit sync:** Replit's git integration presumably pulls/pushes this repo **[A]**. Uncommitted work inside the Replit workspace cannot be seen from outside **[X]**.

## 3. Environment variables (names only; never put values in the repo)

### API server (set in Replit Secrets / deployment secrets) **[V]** names from code, values **[X]**

| Name | Required? | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Postgres connection (Replit-provided) |
| `PORT` | Yes | Set to `8080` by `artifact.toml`; server throws if missing |
| `NODE_ENV` | Set by artifact | `production` in deployment |
| `ADMIN_PIN` | **Yes** (server will not start in production without it) | Shared admin PIN, 10+ chars, not simple. Rotating it logs out admins. |
| `SESSION_SECRET` | Yes for dashboard named-operator login | Signs operator sessions; login with a name throws if absent |
| `VOTE_TOKEN_SECRET` | Recommended (32+ chars) | Signs voting tokens. If unset, a secret is generated and stored in table `congress_server_secrets`. Changing it invalidates existing tokens (apps fetch new ones automatically). |
| `VOTE_DEVICE_TOKENS_PER_IP_PER_HOUR`, `VOTE_SUBMISSIONS_PER_IP_PER_HOUR` | Set to **1000** | Per network per hour. Code default 500 (PR #6; 200 on older `main`). **Jarf set both to 1000 in Replit Secrets** (Dec 2026); `render.yaml` sets the same 1000 for the new server. Keep the two hosts the same. |
| `ATTENDEE_REGISTRATIONS_PER_IP_PER_HOUR` (1000), `COMMUNITY_SESSIONS_PER_IP_PER_HOUR` (1000), `PUSH_REGISTRATIONS_PER_IP_PER_10_MIN` (1000), `BOOTH_CHECKINS_PER_ATTENDEE_PER_10_MIN` (15) | Optional | Rate limits. The first three count everyone on one network, because no attendee is known yet (raised from 200, 30 and 120 in 2.3.0). If a host sets one of them, that value wins. |
| `BADGE_CLAIM_FAILURES_PER_IP_PER_10_MIN` (150), `BADGE_CLAIM_FAILURE_DELAY_MS` (300), `DIRECTORY_REQUESTS_PER_SESSION_PER_10_MIN` (120), `ATTENDEE_SCANS_PER_SESSION_PER_HOUR` (300) | Optional *(Release 2)* | Badge claiming counts failed codes only per network; directory and scans are per attendee session. Leave unset unless the desk sees "too many wrong codes" at the venue (then raise the first one and restart). |
| `EXHIBITOR_LOGIN_FAILURES_PER_IP_PER_10_MIN` (60), `EXHIBITOR_SCANS_PER_SESSION_PER_HOUR` (300) | Optional *(Release 2)* | Exhibitor sign-in counts wrong codes only per network; lead scans are limited per signed-in phone, never per IP. |
| `RETENTION_TOOL_ENABLED` (default on), `RETENTION_SCHEDULER_IN_PROCESS` (default on) | Optional *(Release 2)* | Data cleanup schedule. Leave both unset: the quiet timer built into the server (`lib/retention.ts`) ticks every 5 minutes but only uses the database about a minute after start, at each rule's date, right after a pause/resume/manual run on that server, and otherwise once a day, so a sleeping database (Neon free plan) stays asleep. Each run still takes the per-event database lock, so several servers never run a rule twice. **Decided (Jarf, Dec 16, 2026): the new host is an always-on Render paid server, so the built-in timer is the scheduler; no outside scheduler and no Render cron job.** Set `RETENTION_TOOL_ENABLED=false` only as an emergency stop (the admin Pause button is the normal way). `POST /api/retention/run-scheduled` stays available for a manual check with the admin PIN. |
| `RATING_SUBMISSIONS_PER_RATER_PER_HOUR` (60) | Optional *(PR #6)* | Course ratings per signed device token (per person). There is no per-network cap. Leave unset unless you want a different number. |
| `BOOTH_REQUIRE_ROTATING_CODE` | Optional (default false) | Require live 30 s booth codes |
| `LISTING_COUNTS_PER_IP_PER_10_MIN` (6000) | Optional *(2.4.0)* | Ceiling on anonymous sponsor-listing counts from one network. Leave unset. |
| `CORS_ALLOWED_ORIGINS` | Optional | Extra browser origins |
| `PUSH_CRON_SECRET` | Recommended on Replit if a cron job calls the run endpoint (24+ chars); **not needed on Render** | Protects `POST /api/push/run-scheduled` (`x-cron-secret`). Unset, that endpoint only accepts the admin PIN. Render's in-process timer doesn't use it. |
| `PUSH_SCHEDULING_MOVED` | Optional *(move off Replit)*; set `true` **on Replit only, on switch day** | New scheduled announcements are refused on that server with "please update the app" (sending right away still works), so old app versions can't schedule something the new server's quiet timer would only notice at its hourly check. |
| `PUSH_SCHEDULER_IN_PROCESS` | Optional (default off); **`quiet` on Render** (set in `render.yaml`; Jarf's decision: no outside scheduler) | `true`: in-process timer that checks every 30 s (always-on single instance only). `quiet` *(move off Replit)*: same sending, but only touches the database when something can be due (after start, at the next announcement/receipt time, after this server schedules/cancels/sends, otherwise hourly), so a sleeping database (Neon free plan) can stay asleep. Used on Render. |
| `PUSH_SCHEDULER_SAFETY_CHECK_MINUTES` | Optional (60) *(move off Replit)* | `quiet` timer only: the hourly safety check (5 to 1,440). |
| `EXPO_ACCESS_TOKEN` | Optional | Only if "Enhanced push security" is enabled in Expo |
| `PRIVATE_OBJECT_DIR`, `PUBLIC_OBJECT_SEARCH_PATHS` | Yes for photos/images | Object Storage paths (set by Replit Object Storage setup) |
| `OBJECT_STORAGE_PROVIDER` | Optional *(move off Replit)* | Unset or `replit`: Replit Object Storage (today). `s3`: an S3-compatible bucket (Cloudflare R2 on Render). Same `/objects/uploads/<id>` paths either way. The server stops at startup and names any missing setting. |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Yes when `OBJECT_STORAGE_PROVIDER=s3` | R2: endpoint `https://<account-id>.r2.cloudflarestorage.com`, bucket `uoa-congress-photos` (private), an API token with Object Read & Write on that bucket. Key and secret are secrets. |
| `S3_REGION` (`auto`), `S3_KEY_PREFIX` (none) | Optional | R2 uses `auto`. A prefix puts files in a folder inside the bucket. |
| `DRIVE_MIRROR` | Optional *(move off Replit)* | Unset or `replit`: copy community photos to Google Drive through Replit's connector (today). `off`: no Drive copies (Render; decided by Jarf Dec 16, 2026). |
| `SERVE_ADMIN_DASHBOARD`, `ADMIN_DASHBOARD_DIR` | Optional *(move off Replit)* | `true` serves the built dashboard at `/admin-dashboard/` from the API server (Render; on Replit, Replit's router does it). Folder default `artifacts/admin-dashboard/dist/public` (build with `BASE_PATH=/admin-dashboard/`). |
| `TRUST_PROXY_HOPS` | Optional (1) *(move off Replit)* | Proxy hops in front of the server, for visitor addresses (per-network limits). 0 to 5 only; `true` is refused. Render: expected 2, confirm with `/api/admin/client-address`. |
| `MAP_ASSETS_DIR` | Optional | Folder of the admin map-calibration images; by default Replit's path, then the repo's `artifacts/conference-app/...` folders. |
| `LOG_LEVEL` | Optional | pino level |
| `REPLIT_DOMAINS`, `REPLIT_DEV_DOMAIN`, `REPLIT_EXPO_DEV_DOMAIN`, `EXPO_PUBLIC_DOMAIN` | Set by Replit | Auto-allowed CORS origins |

### Phone-app build **[V]**
| Name | Where set | Purpose |
| --- | --- | --- |
| `EVENT` | `eas.json` profile env (`uoa-2026`) | Which `events/<slug>` to bundle |
| `EXPO_PUBLIC_DOMAIN` | `eas.json` profile env | API host baked into the app |
| `EXPO_PUBLIC_USE_RN_FETCH` | `eas.json` profile env (`1`) | Keeps React Native's own networking on Expo SDK 57 (KNOWN_ISSUES section D) |
| `GOOGLE_SERVICES_JSON` | EAS "file" environment variable (never committed) | Android FCM config; Android push does not work without it **[X]** whether set |
| `EXPO_TOKEN` | GitHub Actions secret (exists, created 2026-05-08) and the developer's shell | EAS authentication |

### Admin PIN handling
Stored only in Replit Secrets and with the owner. Never paste it in chat, PRs, screenshots, demo videos or docs.

## 4. Development workflow

1. `git fetch`, branch from `origin/main`: `git switch -c feature/<topic> origin/main`.
2. Implement. Run `pnpm run typecheck` and `pnpm --filter @workspace/api-server run test:unit`. If you edit `lib/api-spec/openapi.yaml`, run codegen and commit generated files.
3. DB-backed tests only against a disposable database.
4. Open a PR. Describe changes in plain language, tests run/not run, owner steps, and whether merge triggers a paid build.
5. Owner approves. Merge (squash or merge commit as the owner prefers; history so far uses merge commits for PRs #2-#5).
6. Deploy per sections 5 and 6.

`scripts/post-merge.sh` (Replit post-merge hook) only runs `pnpm install --frozen-lockfile`; it intentionally does **not** run a DB push. **[V]**

## 5. Server / admin deployment (Replit)

1. Merge to `main` (owner approval).
2. In Replit, make sure the workspace has pulled `main` **[X]**.
3. The owner republishes (Deployments > republish). Runtime table creation (`IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`) runs when the new code starts or first serves the route. Additive only.
4. Set/adjust env vars in Replit Secrets; restart so they take effect.
5. Smoke test read-only: `GET /api/healthz`, open `/admin-dashboard/`, load the app.
6. **Do not deploy or restart during the business meeting.**

Event-week checklist (from the local load test, `uoa-loadtest`, 2026-11-25; the test ran locally, not on Replit) **[V]** for the code behavior, **[X]** for Replit settings:
- Vote limits at least 500 per hour per IP (PR #6 sets the default), restart after changing.
- Server and database always-on / no sleep, enabled several days early; consider a reserved or larger VM for event week.
- Run a practice poll early in the meeting; keep paper ballots as backup; watch the Replit dashboard.

## 6. Phone app builds and store submission

- **App identity:** iOS bundle `app.replit.uoaannualcongress2026`, ASC app `6762055147`; Android `org.utaheyedoc.congress2026`; EAS project `78c58011-2ce2-4113-80cc-da38f4de6e59`. **[V]**
- **Version:** `events/uoa-2026/event.json` `version`: 2.0.4 (PR #6), 2.1.0 (Release 2), **2.2.0** (new server address, `expo-location` removed), **2.3.0** (combined Community feed), **2.4.0** (course Q&A, polls, sponsor report, membership and PAC links, Xcode 27). **[V]** The same rule holds for 2.4.0: deploy the server first, or the new screens say they can't load. 2.3.0 needs its server code live first: deploy the server on Render (Manual Deploy) before anyone installs a 2.3.0 build, or the Feed says "Feed unavailable". Older apps work with the new server. `eas.json` uses `appVersionSource: remote` + `autoIncrement`, so EAS (not git) tracks build numbers / version codes; the local `buildNumber`/`versionCode` in `event.json` are only seeds and are left alone. **[V]**
- **OTA updates are OFF** (`updates.enabled: false`). Every app change needs a store build. **[V]**
- **Android:** the GitHub workflow runs `eas build --platform android --profile production --non-interactive --no-wait` on push to `main` touching `artifacts/conference-app/**`, or manual dispatch. It builds an AAB and **does not submit**. **Paid.** Last runs on `main`: success, 2026-10-30 02:33 UTC, which is the evening of Oct 29 Mountain time (PR #5 merge). **[V]** Submission to the Play internal track and promotion to production are done in EAS/Play Console by the owner **[X]**.
- **iOS:** built and submitted manually with the EAS CLI (`eas build --platform ios --profile production`, then `eas submit`). A non-interactive iOS submit needs App Store Connect API key fields added to `eas.json` temporarily and reverted; **never commit them**. **[A]** (owner notes)
- **iOS build tools (2.4.0):** production and preview iOS builds pin the EAS image `macos-tahoe-26.6-xcode-27.2` (Xcode 27.2, iOS 27 SDK), which meets Apple's April 2027 rule (ITMS-90725). Expo's default image for SDK 57 is still Xcode 26.6, so the pin is needed. In the build log, "Spin up build environment" must say Xcode 27.2. Android has no pinned image (Expo picks the SDK 57 one). **[V]** resolved with Expo's own `eas.json` reader; no build was run.
- **Other events:** `sample-event` profiles exist; other events are built locally, and the workflow still builds UOA only. **[V]**
- **Local APK for testing:** profile `uoa-2026-apk` (internal APK, no autoIncrement). **[V]**
- **Render build command** (`render.yaml`): Render's build container mounts `/usr/bin/pnpm` read-only, so a plain `corepack enable` fails with `EROFS`; the command installs corepack's pnpm into `$HOME/.local/bin` and puts it first on `PATH` (verified live on Render, Dec 2026). **[V]**
- **Pending owner steps as of 2026-12-02 [A], from owner/advisor notes; App Store Connect and Play Console state cannot be verified:** iOS build 25 for version 2.0.3 needs "Add for Review"; Android versionCode 10 needs promoting from internal testing to production. Earlier PR #5 test builds were iOS 2.0.2 (24) in TestFlight and Android 2.0.2 (9) internal.
- **Camera permission wording** (`NSCameraUsageDescription`) lives in `event.json` `ios.cameraUsageDescription` and is also passed to the expo-camera plugin. Since 2.1.0: "The camera is used only to scan QR codes: exhibit hall booth codes, your own badge, and other attendees' badges. It does not take or save photos." **[V]**

## 7. Does a merge trigger a paid build?

`.github/workflows/eas-build.yml` triggers on `push` to `main` **only when files under `artifacts/conference-app/**` changed**, plus manual dispatch. **[V]**
- Automatic (push) builds always use the `production` profile (Play Store AAB).
- A manual run (GitHub > Actions > EAS Build > Run workflow) has a **profile** choice: `production` (default) or `uoa-2026-apk` (an APK to install directly on Android phones for testing; internal, no version auto-increment). Either choice is a **paid** EAS build.
- PR #6 touches `artifacts/conference-app/**` -> merging **will** start a paid Android build.
- A docs-only merge (this handoff PR) touches none of those paths -> it **should not** start a build **[V]** from the workflow file. Merging to `main` is still the owner's call. If a build starts unexpectedly, cancel it in the EAS dashboard.
- Replit's own commits/pushes to `main` ("Published your App") can also trigger builds when they touch the app folder **[A]**.

## 8. Backups and data protection

- **Repo contains no backup or restore tooling** (no `pg_dump`, scheduled export, or runbook). **[V]**
- **Database backups:** Replit-managed Postgres may keep its own history/checkpoints; settings, retention and restore process are **[X]**. Treat as **unverified** until the owner checks the Replit database tools. Recommended before the 2027 event: confirm Replit's backup/restore options, and take a manual dump of the production DB (including `congress_server_secrets`) stored privately (not in the repo).
- **Object Storage (photos, images):** only in Replit's bucket plus Google Drive copies of community photos **[V]** code, **[X]** state. No independent backup of speaker/sponsor images exists outside the repo's bundled assets.
- **Content in the DB that is not in git:** everything edited via the admin dashboard (sessions, speakers, sponsors, config, voting ballot, announcements, scheduled sends, push tokens, community content, booths, attendees, votes). The bundled `events/uoa-2026/content.ts` is only a fallback and may be stale. **[V]**
- **Secrets:** only in Replit Secrets, EAS (env + credentials), GitHub Actions secrets, Apple/Google/Firebase consoles. None are in git (a pattern scan of `origin/main` found only test fixture PINs in tests). **[V]** for the scan; full history was not scanned.
- **Public repo:** `.gitignore` already excludes `google-services.json`; keep all secrets and business material out.
- **Protection controls absent:** branch protection on `main` is **not** enabled **[V]** (GitHub API 404 "Branch not protected").

## 9. Rollback

| What | How | Notes |
| --- | --- | --- |
| Server/admin code | Replit Deployments: redeploy a previous deployment/checkpoint **[X]**; or revert the commit on a branch and republish | Runtime DDL is additive, so older code keeps working with newer tables/columns |
| Database | Restore from a Replit checkpoint/backup **[X]**, or manual dump | **Owner approval required.** Never DROP/TRUNCATE to "undo" |
| Env var change | Restore the previous value in Replit Secrets and restart | |
| `main` branch | `git revert` via a PR. No force-push. | Reverting an app change on `main` can trigger another paid build |
| iOS app | Cannot un-install. Submit the previous code as a new build with a higher build number (and version rules), or remove the new version from sale in ASC **[X]** | Review times apply |
| Android app | Halt the staged rollout and promote a previous bundle in Play Console **[X]** | |
| Voting | Admin "close" and "reset" controls; paper ballots as backup | Reset deletes votes: owner approval only |

Because phone apps cannot be hot-patched (OTA off), keep the **server backward-compatible** with the apps in users' hands (the live app version range is **[X]**). Avoid removing or renaming endpoints/fields without a deprecation period.
