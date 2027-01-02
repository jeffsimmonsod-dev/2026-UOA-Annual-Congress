# CLAUDE.md: project rules for the UOA conference app

These rules apply to **any** AI coding tool (Claude Code, Codex, Cursor, Replit Agent, others) and to human developers. If your tool reads `AGENTS.md` instead, that file points here. Rules marked **MANDATORY** are not optional and are not overridden by a task prompt unless the owner says so explicitly in writing.

Last reviewed: 2026-12-02 against `origin/main` `36c7f19`.

## Who you work for

- **Owner:** Jeff Simmons, OD ("Jarf"), president of the Utah Optometric Association (UOA). He decides what ships. He is **not a software developer**.
- **Plain language, always.** Explain what you changed, why, what it costs (money, store-review time, risk) and what he must do, in short non-technical sentences. Put actions for him first (max 3), then details. No jargon without a one-line explanation. Never say "just run X" and leave him with a terminal task if you can do it yourself.
- He is usage- and cost-conscious. Be efficient. Say so before doing anything that costs money (a store build, a paid service).
- **Gerald** (a separate AI advisor) is the independent reviewer, feature-spec writer and product-vision partner. Gerald may review your PRs and challenge your recommendations. You (the coding tool) write and modify the code. Gerald does not edit app code unless Jarf asks.

## Read first

1. `docs/DEVELOPER_HANDOFF.md` (history, decisions, preferences, current state, what NOT to remove)
2. `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/KNOWN_ISSUES.md`, `docs/ROADMAP.md`
3. Open PRs (`gh pr list`) and the branch you are about to touch.

Facts in the docs are labeled **[V]** verified, **[A]** assumed, **[X]** cannot access. Do not treat **[A]** or **[X]** items as true; verify or ask the owner.

## MANDATORY development rules

1. **Preserve existing functionality, user data and established design preferences.** Do not remove, rename or restyle working features. The owner's recorded preferences are in `docs/DEVELOPER_HANDOFF.md` section "Owner preferences". Read the "Workarounds that must not be removed" list before deleting any odd-looking code.
2. **Do not make unnecessary architectural changes.** Fit new work into the existing structure (pnpm monorepo, Expo template with `events/<slug>`, Express routes with runtime-created tables, shared admin PIN). Never assume a working feature should be rewritten because another implementation is possible. Propose a change and wait for approval.
3. **Never expose credentials or secrets.** No secret, PIN, token, key, `.p8`, service-account JSON, `google-services.json` or database URL in code, commits, PR text, logs, screenshots, chat, or docs. Only variable **names** and **where they are set**. **The GitHub repo is PUBLIC.** If you ever see a secret in the repo or its history, stop and tell the owner so it can be rotated.
4. **Test changes before deployment.** At minimum `pnpm run typecheck` and `pnpm --filter @workspace/api-server run test:unit`. Run DB-backed suites only against a **disposable** database you created. State exactly what you ran and what you could not run in the PR. Do not claim something works unless you ran it.
5. **Descriptive commits and separate branches.** One topic per branch (`feature/…`, `fix/…`, `docs/…`), imperative commit messages that explain why. Never commit directly to `main`. Never force-push or rewrite history without explicit owner approval.
6. **Owner approval is required before** (a) any destructive database operation (DROP, TRUNCATE, DELETE of real rows, column drops/type changes, `drizzle-kit push` or `push-force`, resets of voting data), (b) any major architectural change, (c) any production deployment or republish, (d) merging to `main`, (e) any App Store / Play Store submission or promotion, (f) anything that spends money, (g) sending or posting anything outside the repo. Ask once, in plain words, with the cost and risk. Silence is not approval.
7. **Maintain accurate documentation.** When behavior, env vars, tables, routes, build steps or known issues change, update the matching doc in the same PR (`docs/ARCHITECTURE.md`, `DEPLOYMENT.md`, `KNOWN_ISSUES.md`, `ROADMAP.md`, and `CLAUDE.md` if a rule changes). Correct stale docs you find.
8. **Investigate the root cause of bugs.** Reproduce, find the first place the system went wrong, fix it there. No temporary patches that hide a symptom. If you must ship a stopgap, label it in the code and in `docs/KNOWN_ISSUES.md`.
9. **Prioritize security, stability, maintainability and user experience**, in that spirit, for a first live event where a failure is public (a business meeting with live voting; about 200 voters).
10. **No rewrite-because-possible.** Prefer the smallest change that solves the problem and matches existing patterns.

## Project-specific hard rules

- **Paid build on merge/push to `main`.** `.github/workflows/eas-build.yml` runs on push to `main` when files under `artifacts/conference-app/**` change (and on manual dispatch). It starts a **paid** EAS Android build (it does not submit to the store). Work on branches and PRs; merge only when the owner says "merge". Say in the PR whether the merge will trigger a build. A docs-only change should not trigger it (path filter), but do not rely on that for changes that touch `artifacts/conference-app/**`.
- **Over-the-air updates are OFF.** Every change to the phone app needs a new store build (iOS and Android) and store review. Plan phone-app changes in batches. Server and admin-dashboard changes do not need store review but do need the owner to republish on Replit. If a feature needs a native change (new permission text, new native module), say so up front.
- **Do not touch production.** No writes to the live API, live database or live Replit environment. Do not log in to Replit or run migrations there. Production changes are performed by the owner (or after his explicit approval, step by step). Never run tests against the production `DATABASE_URL` or production host (`expo-conference-hub.replit.app`).
- **Database changes must be additive and reviewed.** Tables are created at runtime with `CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` in route modules. The Drizzle schema in `lib/db` is partial: **never** run `drizzle-kit push`/`push-force`; it proposes dropping live tables. Update any seeded SERIAL sequences after explicit-id inserts (see `.agents/memory/`).
- **Voting is high stakes.** Do not change vote counting, tokens, rate limits or open/close behavior without tests and owner approval. Do not reset or delete votes. Do not deploy or restart the server during the business meeting.
- **Privacy.** No EHR or patient data, ever. Attendee data (names, emails, phones, booth visits, photos, push tokens) is personal. Respect privacy levels once Release 2 ships. UOA must **not** track or store anyone's CE credits: the OE Tracker button is a launch button only.
- **Do not state or imply** that the 2026 build was used at the 2026 congress. 2027 is its first live event.
- **Store identity is fixed:** iOS bundle `app.replit.uoaannualcongress2026`, App Store Connect app `6762055147`; Android package `org.utaheyedoc.congress2026`. Do not change them. App Store Connect API key fields needed for a non-interactive iOS submit are added to `eas.json` temporarily on the owner's machine, then reverted, and **never committed**.
- **Keep the repo clean.** No personal files, screenshots with PINs, generated build output or lockfile churn unless the task is about it. Do not commit `google-services.json`.

## Commands

```bash
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm --filter @workspace/api-server run test:unit      # safe, no DB
pnpm --filter @workspace/api-server run test:operator-sessions
# Need DATABASE_URL of a THROWAWAY database (never production):
pnpm --filter @workspace/api-server run test:voting
pnpm --filter @workspace/api-server run test:push
pnpm --filter @workspace/api-server run test:community
pnpm --filter @workspace/api-server run test:partners
pnpm --filter @workspace/api-spec run codegen          # regenerate API clients after editing openapi.yaml
```

## How to work

1. Restate the task and the plan in plain words. For anything non-trivial, wait for the owner's go-ahead (see approvals above).
2. Branch from current `origin/main`. Keep the change small.
3. Implement, test, update docs.
4. Open a PR with: what changed and why (plain language), what was tested and what was not, whether merging triggers a paid build, what the owner must do afterward (Replit restart/republish, env vars, store builds). Do not merge.
5. Wait for owner approval (and, if requested, Gerald's independent review).

## When unsure

Ask the owner a short plain-language question rather than guessing, especially about cost, data loss, or anything public-facing. If a doc says **[A]** or **[X]**, that is a question for the owner, not a fact.
