# Handoff: resuming the enterprise edition on another machine

> **Start with [MULTI-MACHINE-SETUP.md](MULTI-MACHINE-SETUP.md).** It has the current setup steps, the daily sync behaviour and the change log. This file is the original 2026-11 handoff; where the two differ, the setup guide is newer (the repo now lives on GitHub, so ignore "unzip" and "no remote exists" below).

Snapshot date: 2026-11-26 (code synced through the original's 2026-11-26 10:50 changes; plan docs dated 2026-11-17). This folder is the code-only, de-branded copy of the
asset management app plus the research, product, design and architecture plan.
It contains **no company data**: no databases, `.env*`, TLS keys, backups,
built installers, logos, or seed scripts.

## What is here
| Path | Contents |
| --- | --- |
| `AGENTS.md`, `.claude/agents/` | Project guide and the ten agents (researcher, strategist, UX, architect, security, engineers, QA, reviewer, writer). Open the folder in Claude Code and they register automatically. |
| `docs/research/` | Competitive landscape, buyer needs, pricing anchors (46 sources, accessed 2026-11-17). |
| `docs/product/` | Positioning, pricing tiers, Now/Next/Later roadmap, 37 requirements (PRD-001..PRD-105). |
| `docs/design/` | Journeys, information architecture, screen states, white-label design system, WCAG 2.2 AA checklist. |
| `docs/architecture/` | Eight ADRs and `overview.md`: one isolated instance per customer, phased delivery plan, env contract. |
| `src/`, `scripts/`, `deploy/`, config, Docker files | The application. |

## Setup on the new machine
1. Install Node 24, Docker Desktop, Git, and Microsoft Edge (the browser smokes use `PLAYWRIGHT_CHANNEL=msedge`).
2. Unzip, then in the folder run `npm ci` (about 2 minutes; native module `better-sqlite3` compiles or downloads a prebuilt binary).
3. Verify: `npm run lint`, `npx tsc --noEmit`, `npm run build`. All three passed on 2026-11-17.
4. Create `.env.docker` from `.env.docker.example` (never commit it). Tests need none; they create their own temporary databases.
5. `git init`, review `git status` (nothing sensitive should appear), then make the first commit. No remote exists yet.

The Windows-only paths in `AGENTS.md` (`C:\assests\assests\.tools\...`) refer to the
original machine's bundled Node. On the new machine put Node 24 on `PATH` and
edit that "Commands" section.

## State of the checks (2026-11-17)
- `npm run lint`, `npx tsc --noEmit`, `npm run build`: pass. Note: `npm run build` creates empty `data/assets.sqlite.<pid>` files; they hold no data, are git-ignored, and are safe to delete.
- Passing smokes: authorization, operations, profile, http-deployment, asset-review-warranty, asset-model-options, asset-model-warranty-ui, place-policy, location-asset-types, laptop-dock-place, location-asset-types-ui, asset-register-employee, page-names, m365-users.
- Known failures that exist identically in the original app: `laptop-import-smoke` (expects 3 issues, gets 2), `home-ui-smoke` (waits for a heading no component renders), `offboarding-smoke` browser step (hard-coded Chromium), EBUSY sqlite cleanup on Windows in several smokes.

## Next steps (in order)
1. Decide the open questions below (recommended defaults are in the reports).
2. Phase 0 and Phase 4 of `docs/architecture/overview.md` (prep, locale + branding): STANDARD routes, the first visible demo wins.
3. Phases 1-3 (identity, API) and 5-6 (backups, hosted ops): FULL routes with the security gate.

### Decisions still open
1. Positioning: standalone Microsoft-native asset system that integrates with existing service desks (default) vs head-on with ITSM modules.
2. Pricing metric and SOC 2 timeline: asset bands, unlimited users, Type I at launch (default).
3. Regions and hosting provider: Sydney + Frankfurt, one provider with Docker VMs and S3-compatible storage (default).
4. Microsoft app: customers register it in their own tenant for 1.0 (default).
5. Lists: server-side cursor queries for large customers (default).
6. Theme override: nonce'd style block (default).
7. First run: dismissible checklist (default). Navigation: 15 items (default).
8. Ownership: confirm in writing that the code may be taken and sold. Do this before any push to GitHub.

## Staying in sync with the original app
The enterprise copy was made from `C:\assests\assests\assests` and last synced
**2026-11-26 10:50** (adds Laptop/Dock place policy and import templates, location asset-type overview, employee asset register, renamed pages, Microsoft 365 users page updates). The original was still being edited at that time.
The original kept changing after that. To bring over later changes on the
original machine:
1. List files modified since the last sync (skip `node_modules`, `.next*`, `data`, `dist`, `tls`, `.env*`, `*.sqlite`, and generated `tsconfig.json` / `next-env.d.ts`).
2. Diff each against the copy after applying the de-branding substitutions: the source app's product-name prefix in titles, report names and footers becomes the generic names ("Asset Management", "Asset Inventory", "Asset Report", "People Report"). Test fixtures must use neutral names such as "Example Owner".
3. Copy the substituted file over, re-scan the copy for the former customer's name, internal IPs and domains (expect zero matches), then run lint, type-check and the relevant smokes.
4. Never copy `data/`, `tls/`, `.env*`, `public/downloads`, brand images, or seed/purge scripts.

Known follow-ups from the reports: `getWarrantyStatus` still uses a hardcoded
Sydney date (covered by PRD-030); the Windows installer `productName` is still
"AssetHalo" (PRD-032); `CODEMAP.md` mentions two files that were deliberately not
copied (`PRODUCTION.txt`, `RUN-WINDOWS-LOCALHOST.txt`).
