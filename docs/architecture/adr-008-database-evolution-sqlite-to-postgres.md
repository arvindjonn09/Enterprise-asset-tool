# ADR-008: Database evolution — SQLite now, PostgreSQL only on named triggers

- Status: PROPOSED
- Date: 2026-11-17. Author: `saas-architect`.
- Scope: role responsibility "SQLite → PostgreSQL trigger criteria and path"; informs ADR-001, ADR-005, PRD-104 (Later).
- Route: FULL when triggered. Gate: `security-compliance-engineer`, `code-reviewer`, `qa-engineer`.

## Context (`CONFIRMED`)

- Every data module uses `better-sqlite3`'s synchronous API (`db.prepare(...).get()/all()/run()`, `db.transaction(...)`) — `src/lib/database/assets-db.ts`, `src/lib/auth/auth-store.ts` (module-level `const db = new Database(...)`), `src/lib/assets/asset-management.ts` (~3.2k lines), workers in `scripts/*.mjs`. Migrations are SQLite-specific (`pragma table_info`, `sqlite_master`, `alter table … add column`, table rebuilds with `legacy_alter_table`), tracked in `schema_migrations` (`asset-management` version) plus idempotent modules in `src/core/database/migrations/`. Restore compatibility is defined by `src/lib/database/schema-v11-contract.json` (table/column names and SQLite type names) checked by `schemaV11IsCompatible`.
- Backup, restore, admin restore, pending restore and health all assume a single file (ADR-005 context).
- Concurrency controls: WAL mode, `busy_timeout = 5000` in every process; three processes write (`assets-web`, `assets-backup` read-only, `assets-notifications`).
- Admin restore accepts files ≤ 100 MB (`database-restore.ts`); nginx allows 101 MB on that route.
- ADR-001 fixes one database per customer; the question is only the engine per instance.

## Options compared

| Criterion | 1. Stay on SQLite per instance (scale by instance and host) | 2. PostgreSQL per customer (one database per customer on a regional managed Postgres), async data layer | 3. Shared Postgres cluster with `company_id` rows |
| --- | --- | --- | --- |
| Simplicity | No change | Rewrite of every data module from sync to async, every migration, every worker, backup/restore pipeline, health checks; estimated weeks of FULL-route work | Same plus abandoning ADR-001 |
| Isolation | File per customer | Database per customer on shared server | Rows |
| Cost | Zero | Managed Postgres per region (fixed cost even for five customers) | Same |
| Operability | One file, trivial backup, restore-tested already | Point-in-time recovery, HA, but a new operational skill set | Same |
| Compliance | Simple statements | Managed service as sub-processor per region | Same |
| Ceiling | Single writer per instance; single host per instance; file size practical to tens of GB, admin upload restore 100 MB | Multi-host, HA, large data | Large data |

Decision: **1**, with measurable triggers for **2** applied to an individual customer, never fleet-wide by default.

## Decision

### Triggers (any one, sustained over 30 days, measured per instance)

1. Database file > 2 GB (`pragma page_count * page_size`, exported via `/api/health/ready?verbose=1` and the `usage` command in ADR-002) or admin restore uploads routinely exceed 100 MB.
2. Write contention: more than 10 `SQLITE_BUSY` errors per day in `assets-web` logs after busy-timeout, or p95 API latency > 2 s under normal load attributable to lock waits.
3. A contractual requirement for active-active or multi-host HA for a single instance (SQLite cannot be shared across hosts safely).
4. A required RPO under 1 minute that Litestream-style WAL shipping (ADR-005 upgrade path) cannot satisfy for that customer.
5. Group reporting across instances with joins (PRD-104) — explicitly designed to be token-based reads without a shared database, so this is a non-trigger unless the user changes that requirement.

### Interim measures before any migration (cheap, ordered)

1. Keep hot paths short: extract modules out of `asset-management.ts` rather than growing it (AGENTS.md); add missing indexes found by `explain query plan` on the top five queries (`PROPOSED` task for Phase 6 measurement).
2. `pragma mmap_size` and `cache_size` tuning per instance size (env `ASSETS_SQLITE_CACHE_KB`, optional).
3. Litestream (or `rclone` of WAL segments) for sub-minute RPO when a customer pays for it.
4. Raise the admin upload restore limit per instance (`ASSETS_RESTORE_MAX_MB`, default 100) with matching edge body limit, so file size alone is not a trigger.

### Path if triggered (per customer, FULL route, reversible until cut-over)

1. **Abstraction first, no engine change.** Introduce `src/lib/database/driver.ts` exposing `query`, `get`, `all`, `run`, `transaction` as `async` functions over the SQLite connection. Convert modules one at a time to async (tests guard behaviour); the SQLite build keeps shipping throughout. Workers follow. This is the bulk of the cost and is engine-neutral.
2. **Schema portability.** Replace SQLite-only DDL in migrations with a two-dialect migration runner keyed by `schema_migrations`; keep type names in the contract file as logical types with a mapping.
3. **Cut-over per customer.** Freeze writes (suspend), export SQLite → load into the customer's Postgres database (one-off `scripts/migrate-engine.mjs`), switch `ASSETS_DB_URL=postgres://…` (new env; `ASSETS_DB_PATH` remains for SQLite), start, run the full smoke set against a disposable copy first, then production; keep the SQLite file and encrypted snapshots for 90 days for rollback.
4. **Backups** become `pg_dump` encrypted with the same envelope format (ADR-005) into the same bucket prefix; restore test tooling gains an engine switch.

### Non-decision

No shared Postgres cluster (option 3) — restates requirements §K non-goal 5 and ADR-001.

## Consequences

- No work now beyond exposing the size metric and logging `SQLITE_BUSY` counts (small, Phase 6).
- The async-driver refactor is large; it is scheduled only when a trigger fires for a paying customer, and it is engine-neutral, so even then the fleet can stay on SQLite.
- Capacity planning for hosts uses instances per host, not rows per database.

## Interface contracts

- Env (future, reserved): `ASSETS_DB_URL` (Postgres; mutually exclusive with `ASSETS_DB_PATH` use), `ASSETS_SQLITE_CACHE_KB`, `ASSETS_RESTORE_MAX_MB`.
- Metric: `/api/health/ready?verbose=1` adds `dbBytes` and `busyErrors24h` (`PROPOSED`, with ADR-007's verbose flag).
- Migration naming when the path starts: `engine-portability-<n>.ts`.

## Rollback

Until cut-over, nothing changes. After cut-over, revert to the retained SQLite file plus replay of the audit gap is not automatic; the runbook requires a write freeze during migration so the retained file is exact. 90-day retention of the pre-migration snapshot is mandatory.

## Gate and owner

Owner `saas-architect` (triggers, measurement), `backend-data-engineer` (driver refactor when triggered). Gate: `code-reviewer` and `qa-engineer` for the async refactor; `security-compliance-engineer` for the managed-Postgres sub-processor and connection security; user approves the first triggered migration per customer.
