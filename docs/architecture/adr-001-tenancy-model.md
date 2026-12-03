# ADR-001: Tenancy model

- Status: ACCEPTED (2026-11-29). User accepted the residual risk "linear hosting cost, single-writer ceiling per instance". Security gate: `docs/security/isolation-review.md` — CONDITIONALLY_APPROVED (conditions C1 backup encryption, C2 vault; see that review).
- Date: 2026-11-17 (proposed), 2026-11-29 (accepted). Author: `saas-architect`.
- Scope: foundation for every "Now" item; directly PRD-050, PRD-092, PRD-104 (Later), requirements §K non-goal 5.
- Route: FULL (tenancy). Gate: `security-compliance-engineer`; user accepts residual risk.

## Context

What exists today (all `CONFIRMED`):

- One SQLite file per deployment, path from `ASSETS_DB_PATH` (`src/lib/database/db-path.ts`, `resolveWritableDbPath`), opened with WAL, foreign keys and a 5 s busy timeout (`src/lib/database/assets-db.ts` `getDb`; the same pragmas in `src/lib/auth/auth-store.ts`, `scripts/notification-worker.mjs`, `scripts/microsoft-sync.mjs`).
- A `companies` table with `id, name, slug, status, created_at, updated_at` plus settings columns (`timezone`, reminder settings, Microsoft flags, `it_support_email`, `version`) in `src/lib/auth/auth-store.ts`. `CompanyStatus` is `pending | active | suspended | blocked`.
- `ensureBootstrapAdmin` (`auth-store.ts`) creates exactly one company with slug `organisation` and name from `ASSETS_ORGANISATION_NAME`, and one `company_admin` from `ASSETS_ADMIN_EMAIL` / `ASSETS_ADMIN_PASSWORD`, only when the `users` table is empty. `scripts/docker-smoke.mjs` with `ASSETS_EXPECT_FRESH=true` asserts one company and one user. So a running instance is, in practice, a single-organisation database.
- `company_id` scoping is applied in 26 modules under `src/lib/` and `src/app/api/` (grep `company_id`, 2026-11-17): every asset, allocation, employee, handover, finance, help-resources, Microsoft and reporting query carries the actor's `companyId`. Session lookup joins `companies` and returns `companyId`, `companySlug`, `companyStatus` (`getSessionUser`). `loginWithEntra` resolves the company by `MICROSOFT_COMPANY_SLUG` and rejects accounts that belong to another company.
- Several integrations are tied to one company per instance by environment slug: `MICROSOFT_COMPANY_SLUG`, `ONBOARDING_COMPANY_SLUG`, `OFFBOARDING_COMPANY_SLUG`, `SMTP_COMPANY_SLUG`, `POWER_BI_COMPANY_SLUG` (`.env.docker.example`; `src/lib/microsoft/mailbox-settings.mjs` `mailboxConfig` fails closed when the slug does not match; `docs/microsoft-integration-security.md`).
- Runtime is one Compose project per deployment: `assets-web`, `assets-https` (nginx TLS), `assets-backup`, `assets-notifications`, two named volumes `assets-data` and `assets-backups` (`docker-compose.yml`, `docker-compose.fresh.yml`). `COMPOSE_PROJECT_NAME` is randomised by `scripts/setup-production.mjs` so volumes are unique per install.
- The product brief requires "a private instance per customer, their own domain, their own Microsoft 365 tenant, optional self-hosting" (`AGENTS.md` Product direction) and requirements §K lists "shared multi-tenant database" as a non-goal.

The decision needed: what is the unit of isolation for a hosted customer, and what role does the existing `companies` table keep.

## Options compared

| Criterion | A. Shared multi-tenant database (one app, one DB, `company_id` rows) | B. One isolated instance per customer (one Compose stack, one SQLite file, one key) — shared control plane | C. One process, many SQLite files (router picks DB by host header) |
| --- | --- | --- | --- |
| Simplicity (Ponytail) | Requires removing every `*_COMPANY_SLUG` env gate, per-company secrets in DB, per-company Microsoft credentials, per-company backup/restore; the restore flow replaces the whole file (`scripts/apply-pending-restore.mjs`) so per-company restore would need a rewrite | Zero application change: current code already runs this way. Work moves to provisioning scripts | Changes `getDb()` singleton (`assets-db.ts`), `auth-store.ts` module-level `db`, every worker; Next.js module caching makes per-request DB selection error-prone |
| Isolation | Logical only; one bug in a `where company_id=?` leaks across customers; one noisy customer affects all (SQLite single writer) | Physical: separate file, volume, process, env, keys, domain; a scoping bug cannot cross a customer boundary | Separate files, but shared process memory, env and secrets |
| Cost | Lowest compute per customer | ~4 small containers per customer; on a 4 vCPU/8 GB host roughly 15–25 instances (`ASSUMED`, to be measured in Phase 6) | Between A and B |
| Operability | One upgrade for all; one incident for all; cannot pin a customer to a region or version | Per-customer upgrade, suspend, export, delete, region, version pin; `docker compose` is the whole toolchain; backup = one file | Per-file backups, but one upgrade for all, one crash for all |
| Compliance | Residency per customer impossible without separate deployments anyway; questionnaires ask "is our data logically or physically separated" | Physical separation, per-customer encryption key, per-region placement, straightforward DPA/sub-processor statements, customer-held keys possible (Sovereign) | Physical files, shared runtime: weaker answer than B |
| Self-hosting | Diverges from self-host (self-host is single-org anyway) | Identical image and Compose contract for hosted and self-host | Diverges |

## Decision

**B: one isolated instance per customer.** Each customer gets its own Compose stack (`assets-web`, `assets-backup`, `assets-notifications`; the TLS proxy is per-stack for self-host and shared per region host for hosted — ADR-007), its own SQLite file and volumes, its own `.env.docker` (so every secret is per customer by construction), its own backup data key (ADR-005), its own domain (ADR-006), and its own Microsoft app registrations in the customer's tenant (ADR-003). A shared, minimal control plane (ADR-002) holds the customer registry and runs provisioning.

The `companies` table and `company_id` scoping stay exactly as they are (`PROPOSED`):

1. One instance holds one active company row (the `organisation` slug created by `ensureBootstrapAdmin`). We do not create a second company for sandbox or anything else; PRD-092 sandbox is a second instance.
2. `company_id` scoping remains mandatory on every query (AGENTS.md non-negotiable). It is defence in depth, keeps restore of older multi-company databases working, and keeps the option of consolidating small customers later without a schema change.
3. The `*_COMPANY_SLUG` env gates stay; provisioning sets them all to `organisation`. Removing them is not worth a FULL security review now.

## Consequences

- Positive: no application code changes for tenancy; per-customer blast radius; residency and key custody are placement decisions, not code; the Sovereign tier is literally the same stack on the customer's host.
- Negative: hosted cost scales linearly with customers (acceptable at the planned price points in `docs/product/pricing-packaging.md`); fleet operations (upgrade 50 instances) need scripting (ADR-002/007); no cross-customer reporting (PRD-104 is explicitly "via tokens, without a shared database").
- Capacity ceiling: SQLite single-writer per instance. ADR-008 defines the trigger for moving an individual large customer to PostgreSQL; the tenancy model does not change when that happens.
- `ASSETS_INSTANCE_ID` and `ASSETS_REGION` become part of the env contract (ADR-002) so the instance can state its identity and region in Administration (PRD-021).

## Interface contracts

- Env (new, set by provisioning; optional for self-host): `ASSETS_INSTANCE_ID` (opaque, `inst_<hex>`), `ASSETS_REGION` (free text shown read-only, e.g. `au-sydney`, `eu-frankfurt`), `ASSETS_PLAN` (`professional | sovereign | enterprise`, informational), `ASSETS_ASSET_LIMIT` (integer band ceiling; soft — see open decision 3 in `overview.md`).
- Instance introspection API: `GET /api/v1/instance` (ADR-004) returns `{ instanceId, region, organisationName, managedAssets, schemaVersion, appVersion }`; `managedAssets` is computed (PRD-033: assets whose `status` is not `Decommissioned`/`Disposed`, matching the exclusion already used by `generateWarrantyAlerts` in `scripts/notification-worker.mjs` — `CONFIRMED`).
- No schema change.

## Rollback

None needed: this ADR changes no code. If the user chooses A or C instead, ADR-002 to ADR-007 must be re-planned; nothing is lost.

## Gate and owner

Owner `saas-architect`. Gate: `security-compliance-engineer` reviews the isolation claims above against `docs/security/` once that folder exists; user accepts the residual risk "linear hosting cost, single-writer ceiling per instance".
