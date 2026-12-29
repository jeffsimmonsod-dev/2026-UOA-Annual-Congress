# UOA Annual Congress conference app

A mobile conference app (iOS and Android) plus an admin dashboard and API server. It was built for the **Utah Optometric Association (UOA) Annual Congress** and is structured as a white-label template, so other events can reuse it.

- **Owner / product decision-maker:** Jeff Simmons, OD ("Jarf"), UOA president. He is not a software developer. Explain things in plain language.
- **First live event:** the 2027 UOA congress. The 2026 build was never used at a live congress, so there is no production history with real attendees yet.
- **Repo is PUBLIC.** Never commit secrets, PINs, keys, pricing, contracts or private business material.

> Read [`CLAUDE.md`](CLAUDE.md) first (rules for any AI coding tool or human developer), then [`docs/DEVELOPER_HANDOFF.md`](docs/DEVELOPER_HANDOFF.md).

## Fact labels used in these docs

| Label | Meaning |
| --- | --- |
| **[V]** Verified | Read from code, git, GitHub, or tool output on 2026-12-02 |
| **[A]** Assumed | Believed true from project notes or inference; not confirmed from a primary source |
| **[X]** Cannot access | Lives in a system the documentation author could not log into (Replit, App Store Connect, Play Console, Expo dashboard, DNS, secrets) |

## What it does (current `main`, commit `36c7f19`)

Attendee app: Home (announcements, quick actions, speakers), Schedule (doctor and para tracks, 4 days, swipeable), My Schedule (locally saved sessions), Community (one feed of messages and photos with likes and comments, named leaderboard), More (exhibit hall booth check-in and raffle progress, speakers, sponsors, updates, venue maps, FAQ, notes, business-meeting voting, PIN-protected admin). Push notifications.

Admin dashboard (web, `/admin-dashboard/`): conferences, speakers, sessions (with CSV import), sponsors, push announcements (immediate or scheduled), voting controls and ballot editor, community moderation.

Details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Planned work: [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Repository layout

```
artifacts/
  conference-app/   Expo 54 / React Native phone app (white-label; events/<slug>/ holds each event)
  api-server/       Express 5 + PostgreSQL API (esbuild bundle)
  admin-dashboard/  React + Vite admin web app, served by the same host at /admin-dashboard/
  mockup-sandbox/   Dev-only UI sandbox (not deployed)
lib/
  api-spec/         OpenAPI spec (source of truth for generated clients)
  api-zod/          Generated Zod schemas (Orval)
  api-client-react/ Generated React Query client (Orval)
  db/               Partial Drizzle schema (see Known Issues: do not run drizzle push)
scripts/            Workspace scripts (post-merge.sh, hello.ts)
docs/               Documentation (this handoff, NEW_EVENT.md)
.github/workflows/eas-build.yml   Paid Android build trigger (see DEPLOYMENT.md)
```

## Setup (local development)

Requirements: Node 24, pnpm 10.26.1 (via corepack), a **throwaway** PostgreSQL database for anything that writes. **[V]** versions from `.github/workflows/eas-build.yml` and `.replit`.

```bash
corepack enable pnpm && corepack prepare pnpm@10.26.1 --activate
pnpm install --frozen-lockfile
pnpm run typecheck                                   # all packages
pnpm --filter @workspace/api-server run test:unit    # no database needed
```

Run the API locally (needs `PORT`, `DATABASE_URL` for a disposable DB, and a valid `ADMIN_PIN`; see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for every variable):

```bash
PORT=8080 DATABASE_URL=postgres://localhost/uoa_dev ADMIN_PIN='<10+ char local value>' \
  pnpm --filter @workspace/api-server run dev
```

Phone app (JS dev server; the app talks to the host named by `EXPO_PUBLIC_DOMAIN`):

```bash
cd artifacts/conference-app
EVENT=uoa-2026 pnpm exec expo start       # EVENT picks events/<slug>; default uoa-2026
```

**Never point `DATABASE_URL`, `EXPO_PUBLIC_DOMAIN` or test suites at the production Replit database/host.** The DB-backed suites (`test:voting`, `test:push`, `test:community`) create and delete rows and need a disposable database.

## Shipping rules in one paragraph

Over-the-air updates are **off**, so every phone-app change needs a new store build. A push or merge to `main` that touches `artifacts/conference-app/**` starts a **paid** EAS Android build. Work on branches, open PRs, and merge only when the owner says so. Server/admin changes go live only when the owner republishes on Replit. Full procedure: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

## Documentation map

| File | Purpose |
| --- | --- |
| [`CLAUDE.md`](CLAUDE.md) | Mandatory rules and working agreements (applies to any AI tool or person) |
| [`AGENTS.md`](AGENTS.md) | Pointer for tools that look for AGENTS.md |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Stack, data model, auth, integrations |
| [`docs/DEVELOPER_HANDOFF.md`](docs/DEVELOPER_HANDOFF.md) | History, decisions, preferences, current-state verification |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Done, in progress, planned (Release 1 and 2) |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Hosting, env vars, builds, store submission, backup, rollback |
| [`docs/KNOWN_ISSUES.md`](docs/KNOWN_ISSUES.md) | Bugs, limitations, workarounds, tech debt |
| [`docs/NEW_EVENT.md`](docs/NEW_EVENT.md) | Launch checklist for a new branded event app |
| `replit.md`, `threat_model.md`, `.agents/memory/*.md` | Older Replit-era notes; partly stale, still useful (see Known Issues) |
