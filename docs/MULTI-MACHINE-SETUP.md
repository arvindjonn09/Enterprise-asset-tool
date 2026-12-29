# Working on this repo from more than one machine

This repo is the code-only, de-branded enterprise edition of the asset management app. It holds no company data. It is developed on two kinds of machine:

| Machine | Role |
| --- | --- |
| **Source machine** (has the original app) | An automated job copies the original app's changes into this repo, checks them and pushes them to a `sync-<date>` branch once a day. Someone then merges that branch through a pull request. |
| **Any other machine** | Clone, build, edit and push a branch. This is where the enterprise-only work happens. |

The sync job is not part of this repo. It lives on the source machine, so nothing here refers to the original app's location.

## 1. Set up a new machine

1. Install **Node 24** and **npm 11** (required by `package.json`), **Git**, **Docker Desktop** (only for the Docker deployment) and **Microsoft Edge** (the browser smokes use `PLAYWRIGHT_CHANNEL=msedge`).
2. Clone and install:
   ```sh
   git clone https://github.com/arvindjonn09/Enterprise-asset-tool.git
   cd Enterprise-asset-tool
   npm ci
   ```
   `better-sqlite3` is a native module; `npm ci` downloads or compiles it (about 2 minutes).
3. Check the install:
   ```sh
   npm run lint
   npx tsc --noEmit
   npm run build
   ```
   All three must pass before you start changing things.
4. Run it locally with `npm run dev`. The first start creates an empty database under `data/`, which is git-ignored.
5. For a real deployment, copy `.env.docker.example` to `.env.docker` and fill in the required values (`AUTH_SECRET`, admin email and password, organisation name, break-glass email). **Never commit `.env.docker`.** Tests need no env file: they create temporary databases.
6. Optional: set `NEXT_PUBLIC_ANDROID_PACKAGE_NAME` to your Android app's package id so the install prompt hides when that app is installed. Left empty, the prompt is never suppressed.

`AGENTS.md` mentions a bundled Windows Node path. That belongs to the source machine; on yours, just have Node 24 on `PATH`.

## 2. Rules that apply everywhere

- **No fake data, and keep real data.** Never add demo, sample or seed records to a real database, and never delete or reset data to make a test pass. Tests may only use a disposable database they create themselves (a `mkdtemp` folder plus `ASSETS_DB_PATH`). Do not point a test at a real database.
- **No company or customer names.** Use generic names ("Asset Management", "Example Owner"). Do not commit `.env*`, `*.sqlite`, TLS keys, backups or installers (`.gitignore` blocks most of these).
- `npm run build` creates empty `data/assets.sqlite.<pid>` files. They hold nothing and are safe to delete.
- Tests are run one at a time: `node --experimental-strip-types scripts/<name>-smoke.mjs`.

## 3. Day-to-day workflow on the other machine

1. `git pull` first, always.
2. Work on a branch and push it. `main` is protected: changes go in through a pull request, and the **Code Validation** and **Security Audit** checks must pass.
3. Run lint, type-check and the smokes for the area you changed before pushing. Run `npm run build` for larger changes.
4. Merge the open `sync-<date>` pull request regularly. Until it is merged, each daily run adds to the same branch. Do not delete that branch before merging it: the job stops if you do.

**How the sync job treats your edits.** Each day it starts from the latest `main` (or, if the last sync branch is not merged yet, from that branch with `main` merged in), then applies the original app's changes. A file you have not touched is simply updated. A file changed both by you here and in the original is three-way merged against the version recorded at the last sync; only a clean merge is used. If the merge conflicts, the job **skips that file** and records it in its log, and someone has to merge it by hand. A skipped file can stop the whole run if the newly synced code depends on it, because nothing is pushed unless the checks pass. Prefer new files and modules for enterprise-only work, and keep edits to the large shared files (`src/components/assets/assets-page.tsx`, `src/lib/assets/asset-management.ts`, `src/app/api/assets/route.ts`) small.

The job stops without pushing if the checks fail, a company name appears in the copied code, dependencies in `package.json` differ from the original, `main` conflicts with the open sync branch, or the enterprise folder is on any other branch or has uncommitted changes. In those cases a human has to resolve it.

## 4. What the sync job does, step by step

1. Requires a clean working tree, then checks out the unmerged sync branch if there is one, or an up-to-date `main`.
2. Copies source files changed since its last run, replacing product-name prefixes with the generic names and applying a few reviewed fixes. It never copies data, env files, keys, databases, brand images or seed/purge scripts.
3. Scans the copied files for company terms. Any hit aborts the run and rolls back.
4. Runs `npm run lint`, `npx tsc --noEmit`, `npm run build`, then the smokes it can confirm use a temporary database. It skips and logs any it cannot confirm.
5. Commits and pushes the sync branch only if all of that passes, then verifies the remote matches. It never pushes to `main` and does not open the pull request; its result file has the link.

## 5. What has changed so far

| Date | Change |
| --- | --- |
| 2026-11-17 | First enterprise copy created: de-branded, data-free, with the research, product, design and architecture docs and the ten-agent pack. |
| 2026-12-02 | Synced the original app's changes: asset import (workbook, catalog, assignment, update), location addresses, asset specs, desktop register, report builders, offline/PWA handling, organisation locations. |
| 2026-12-02 | `tsconfig.json` gained `allowImportingTsExtensions`, because the synced code imports `.ts` files directly. |
| 2026-12-02 | The PWA install prompt no longer hardcodes a package id; it reads `NEXT_PUBLIC_ANDROID_PACKAGE_NAME` (see `.env.docker.example`). |
| 2026-12-03 | Daily sync job introduced. First automated sync brought over 68 files, including the scheduled inventory report and further laptop import changes. Eight temporary-database smokes and the `report` smoke were run against it and passed. |
| 2026-12-04 | Merged `saas-tenancy-controlplane` (which contains `ui-consistency-pass`) into `main`: shared app shell and theme toggle, whole-form validation, generated asset tags and employee ids, shared HR email parser, ADR-001 accepted, isolation security review (CONDITIONALLY_APPROVED; conditions C1 backup encryption wiring and C2 secret vault still open), instance-admin CLI, backup encryption core. Both branches deleted. Builds and tests need Node 24: `better-sqlite3` in `node_modules` is compiled for it. |
| 2026-12-05 | `npm test` no longer calls `test:pilot`, which the 2026-12-03 sync referenced but no script defines; if a later sync re-adds it, `npm test` fails again until the pilot smoke is brought over. `authorization-smoke` now clears `ASSETS_ORGANISATION_NAME`, because smokes that start `next dev` also load the developer's `.env.local`. |
| 2026-12-24 | Synced three weeks of original-app changes, hand-merging 11 files. Admin pages now use the original's Admin Centre frame (its own sidebar) instead of `AppShell`, so the workspace top bar and theme toggle are not shown there. The handover form keeps the enterprise combobox and adds the original's review-email flow. Dispatch emails are now reviewed before sending. Import templates for Dock, Keyboard, Laptop and Monitor were updated. Added neutral `public/icon-192.png` and `icon-512.png` generated from `logo.png`; replace them with real product icons. |
| 2026-12-25 | Merged `rnd/baseline-48e6185`. Devices in Unusable or Not working condition can no longer be assigned, bulk-assigned, imported to an employee or dispatched, and cannot be returned to available stock (choose In Repair or Lost). After a repair is completed, edit the condition of the device before assigning it. Adds `rnd-handoff/` (R&D agent definitions and notes, not used by the app). |
| 2026-12-29 | Synced the original app, hand-merging 4 files: vendor employees use a country, contractors may omit a reporting manager until 10 January 2027, and asset assignment emails can be paused. Updated vulnerable packages (Next.js 16.5.3, `@azure/msal-node` 7, `nodemailer` 10.6.11). Microsoft sign-in now passes the expected nonce, which `msal-node` 7 requires; test it against a real tenant before going live. CI installs the browsers the tests need. The daily sync pushes a branch instead of `main`. |

## 6. Known gaps

- `asset-model-warranty-ui-smoke` fails identically in the original app (removing an in-use model returns 409 where the smoke expects 201). The sync job reports it without blocking.
- `home-ui-smoke` fails identically in the original app (it waits for a heading nothing renders).
- Some smokes hit `EBUSY` while deleting temporary databases on Windows. This is a cleanup problem, not a test failure.
- `asset-register-employee-smoke` once failed with a Next dev-server "Manifest file is empty" error and passed on retry; treat it as a flaky start-up race.
- The sync does not carry over files deleted in the original.
- The README links to `PRODUCTION.txt` and `RUN-WINDOWS-LOCALHOST.txt`, which were deliberately not copied.
