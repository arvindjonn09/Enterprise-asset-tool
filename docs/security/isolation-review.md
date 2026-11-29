# Security review: tenant isolation (ADR-001 gate)

- Status: CONDITIONALLY_APPROVED
- Date: 2026-11-29. Reviewer role: `security-compliance-engineer`.
- Gates: ADR-001 (tenancy model). Related: ADR-002 (control plane), ADR-005 (backups), ADR-003 (identity), ADR-008 (database engine).
- Verdict owner accepts residual risk below: **user accepted 2026-11-29** (linear hosting cost; single-writer SQLite ceiling per instance).

## Scope

ADR-001 chose **one isolated instance per customer**. This review tests that claim:
can one customer read, corrupt, or deny service to another customer's data? It
separates what the code and Compose topology enforce **today** (`CONFIRMED`,
cite file) from what is **designed but not built** (`PROPOSED`), because the
latter are not yet controls — they are planned controls.

## Isolation boundaries

| Boundary | Mechanism | Status |
| --- | --- | --- |
| Database | One SQLite file per instance at `ASSETS_DB_PATH` (`/app/data/assets.sqlite`); no connection string shared across customers | CONFIRMED — `docker-compose.yml`, `src/lib/database/db-path.ts` |
| Storage volume | Named volumes `assets-data`, `assets-backups` per Compose project; `COMPOSE_PROJECT_NAME` randomised per install so names never collide | CONFIRMED — `docker-compose.yml`, `scripts/setup-production.mjs` (per ADR-002) |
| Process | Separate `assets-web`/`assets-backup`/`assets-notifications` containers per customer; no shared app process or memory | CONFIRMED — `docker-compose.yml` |
| Secrets | Every secret (`AUTH_SECRET`, admin bootstrap, SMTP, Microsoft, backup KEK) lives in that customer's own `.env.docker`, generated per instance and never regenerated (`wx` flag) | CONFIRMED — `.env.docker.example`, `scripts/setup-production.mjs` (per ADR-002) |
| Container privilege | `cap_drop: ALL`, `security_opt: no-new-privileges:true`, `init: true` on every app container | CONFIRMED — `docker-compose.yml` |
| Web request | Same-origin check on all mutating `/api/*` (403 otherwise); CSP with per-request nonce + `strict-dynamic`; `X-Frame-Options: DENY`; HSTS in production; `object-src 'none'` | CONFIRMED — `src/proxy.ts` |
| In-DB scoping (defence in depth) | `company_id` on every asset/employee/finance/Microsoft/reporting query (26 modules); `getSessionUser` returns `companyId`/`companyStatus`; login and reporting-token access deny non-`active` companies | CONFIRMED — `src/lib/**`, `src/lib/auth/auth-store.ts`, `src/lib/reporting/reporting-auth.ts` |
| Backups at rest | Per-instance envelope encryption (AES-256-GCM, per-instance DEK wrapped by `ASSETS_BACKUP_KEK`); off-host copy region-pinned | **PROPOSED** — ADR-005; **not built**. Today backups are `0600` **plaintext** files in the `assets-backups` volume |
| Identity / M365 | Each customer's own Microsoft app registration in the customer's own tenant | PROPOSED — ADR-003; today one tenant per instance via `MICROSOFT_COMPANY_SLUG` env gate (`CONFIRMED` gate, single-tenant per instance) |
| Control plane / secret custody | Registry + provisioning; KEK in a vault, never in the registry | PROPOSED — ADR-002; today secrets sit in `0600` `.env.docker` files on the region host, no vault |

## Threat model (cross-tenant)

1. **App-layer data leak across customers.** With instance-per-customer there is
   no second customer in the database to leak to; a missed `WHERE company_id = ?`
   can at worst expose rows within the same single-customer instance. Physical
   separation removes the class of bug that shared-DB multi-tenancy is most
   exposed to. `CONFIRMED` structural property of ADR-001.
2. **Container escape on a shared region host.** Multiple customers' containers
   share one kernel on a hosted region host. `cap_drop: ALL` +
   `no-new-privileges` + unprivileged image reduce but do not eliminate this.
   Residual, see R2.
3. **Backup theft.** A copied `assets-backups` volume or (future) bucket object
   is **plaintext today**. This is the most material gap. See R1.
4. **Secret disclosure from the host.** `.env.docker` files hold all secrets in
   plaintext at `0600`. Host root compromise = that customer's secrets. No
   vault yet. See R3.
5. **CSRF / clickjacking / injection to reach another instance.** Blocked by the
   same-origin mutation check, nonce CSP, `frame-ancestors 'none'`, and
   `nosniff`. `CONFIRMED` — `src/proxy.ts`. No cross-instance request path exists
   (separate domains, separate containers).
6. **Noisy-neighbour DoS.** SQLite single writer is per instance, so write
   contention cannot cross customers; a host-level resource exhaustion can.
   Mitigation is host sizing / cgroup limits (ADR-007). Accepted residual.

## Residual risks

| # | Risk | Severity | Mitigation / owner |
| --- | --- | --- | --- |
| R1 | Backups are plaintext at rest until ADR-005 ships | High for real customer data | **Condition C1 (in progress)**: the ADR-005 crypto core + key management landed and is tested (`src/lib/database/backup-encryption.mjs`, `test:backup-encryption`, 2026-11-29), but is **not yet wired into `backup.mjs`/`check-backup.mjs`/restore**, so live backups are still plaintext. C1 closes only when the pipeline writes `.enc` and a timed restore is recorded. Owner `backend-data-engineer`. |
| R2 | Shared-kernel container escape on a region host | Medium | cap_drop/no-new-privileges today; add per-customer host or VM isolation for Enterprise/Sovereign tiers (ADR-007). Owner `saas-architect`. |
| R3 | Secrets in `0600` host files, no vault | Medium | Acceptable at a handful of instances; **Condition C2**: adopt a vault before ~40 instances or the first Enterprise contract. Owner `saas-architect`. |
| R4 | Linear hosting cost per customer | Business, not security | Accepted by user 2026-11-29 (ADR-001). |
| R5 | Single-writer SQLite ceiling per instance | Availability | Accepted by user 2026-11-29; ADR-008 defines the per-customer Postgres path on named triggers. |

## Verdict

**CONDITIONALLY_APPROVED.** The instance-per-customer model is a sound isolation
foundation and is already enforced in code and Compose for database, process,
volume, secrets, privilege, and web-request boundaries. Approval is conditional
on:

- **C1** — ADR-005 backup encryption is implemented and a timed restore recorded
  before any real customer data is hosted (closes R1).
- **C2** — a secret vault replaces host `.env.docker` custody before ~40
  instances or the first Enterprise/Sovereign contract (closes R3).

Until C1 is met, the hosted service may run only non-production / design-partner
data that the customer has agreed may be stored unencrypted at rest. The
accepted residual risks (R2, R4, R5) are documented and owned.
