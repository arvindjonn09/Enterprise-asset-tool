# Asset Management — Enterprise Edition: project guide

This folder is the product codebase: a de-branded, data-free copy of an IT asset
management application being shaped into an enterprise SaaS product that
organisations buy and run as their own. Every agent and every human change
follows this guide. The agent pack lives in `.claude/agents/`.

## First priority: no fake data; preserve real data
- Never add demo, sample, seed, placeholder, or smoke-test records to any real
  database, connected service, or user-visible report. Never hardcode invented
  business data or fall back to fake values; show the honest empty state.
- Test fixtures live only in a disposable database the test creates itself
  (`mkdtemp` + `ASSETS_DB_PATH`). Before running any write-capable check,
  verify its database path, server URL, environment, and external calls.
- Never run seed, purge, reset, restore, or migration tools against a database
  you did not create for that run.
- Report the checks actually run and their isolation. Never invent evidence.

## Stack
Next.js 16 App Router, React 19, TypeScript, Tailwind 4, SQLite (better-sqlite3),
Docker behind nginx TLS. Request flow:
`src/app/(pages)/<x>/page.tsx` → `src/components/<subject>/` →
`src/app/api/<x>/route.ts` (`requirePermission`) → `src/lib/<subject>/` →
`src/lib/database/assets-db.ts`. `src/proxy.ts` holds CSP, same-origin, and
security headers. `src/instrumentation.ts` runs migrations at start.
`docs/CODEMAP.md` is the feature index; `docs/codebase-guide.md` the architecture.

## Product direction (the brief every agent works from)
- Sold to organisations (IT managers, CIO/CISO, procurement, finance) as a
  hosted service with a private instance per customer, their own domain, their
  own Microsoft 365 tenant, optional self-hosting.
- Must feel like the customer's own application: configurable name, logo,
  theme, region, and integrations. No vendor or former-customer branding in code.
- Enterprise expectations: SSO/SCIM, RBAC, audit trail, data residency,
  encrypted backups, SOC 2 / ISO 27001 readiness, accessibility (WCAG 2.2 AA),
  API and export, SLA-grade operability.

## Agent pack and the order of work
| Stage | Agent | Writes to |
| --- | --- | --- |
| 1 Research | `market-researcher` | `docs/research/` |
| 2 Product | `product-strategist` | `docs/product/` |
| 3 Experience | `ux-designer` | `docs/design/`, design tokens proposals |
| 4 Architecture | `saas-architect` | `docs/architecture/` (ADRs) |
| 5 Security | `security-compliance-engineer` | `docs/security/`; gate on FULL |
| 6 Build | `frontend-engineer`, `backend-data-engineer` | `src/`, `scripts/` |
| 7 Verify | `qa-engineer`, `code-reviewer` | reports only |
| 8 Customer docs | `technical-writer` | `docs/customer/` |

Research and design agents are read-only on `src/`; they write documents.
Engineers implement only from an approved design/ADR and keep diffs minimal
(Ponytail: reuse before writing, delete before adding, no speculative abstraction).

## Shared operating contract
- Inspect repository evidence before proposing. Label every claim `CONFIRMED`
  (cite file or source), `PROPOSED` (your recommendation), or `ASSUMED`.
- Research cites sources with URL and access date. Prefer vendor documentation,
  analyst reports, pricing pages, security/trust pages, and first-hand reviews;
  separate marketing claims from verified capability.
- Ask one focused batch of questions only when an unknown materially changes
  scope, security, data, cost, or deployment. Otherwise state assumptions and go.
- Approvals need evidence: files checked, commands run with exit codes, screenshots
  where visual. Verdicts: APPROVED, CONDITIONALLY_APPROVED (name the residual
  risk and owner), REJECTED.
- Security never regresses: permission checks at API boundaries, company scoping
  on every query, CSP and same-origin protections in `src/proxy.ts`.
- Migrations are additive and idempotent; never rewrite audit or allocation history.
- Never read, print, or copy `.env*`, `tls/*.key`, or `*.sqlite` contents.
- Never deploy, push, prune Docker, or delete volumes/backups unless the user asks.

## Routes
FAST: style/copy/small isolated fix → engineer + code-reviewer.
STANDARD: feature or refactor → design/ADR as needed, engineers, qa, code-reviewer.
FULL (always): auth, permissions, `src/proxy.ts`, secrets, tenancy, billing,
migrations that change meaning, Docker/deploy, releases → all relevant roles,
security gate, rollback plan, user acceptance of residual risk.

## Commands (this Windows host)
Node is not on PATH. Git Bash: `export PATH="/c/assests/assests/.tools/node-v24.21.0-win-x64:$PATH"`.
PowerShell: `$env:Path = "C:\assests\assests\.tools\node-v24.21.0-win-x64;$env:Path"`.
Then `npm run lint`, `npx tsc --noEmit`, `npm run build`, `npm run test:<area>`.
Browser smokes need `PLAYWRIGHT_CHANNEL=msedge`. Run smokes one at a time.
Known pre-existing failures: `laptop-import-smoke` (expects 3 issues, gets 2),
`home-ui-smoke` (waits for a heading no component renders), EBUSY sqlite cleanup
on Windows, `offboarding-smoke` browser step (hard-coded Chromium).

## Repository hygiene
- `.gitignore` blocks data, secrets, keys, builds, downloads. Keep it that way.
- Settings come from environment variables; `.env.docker.example` lists them all.
  Never hardcode hostnames, IPs, tenant IDs, mailboxes, package IDs, or names.
- Update `docs/CODEMAP.md` when primary files, APIs, or test commands change.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
