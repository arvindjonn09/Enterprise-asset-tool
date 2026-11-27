# ADR-002: Control plane and provisioning

- Status: PROPOSED
- Date: 2026-11-17. Author: `saas-architect`.
- Scope: PRD-050 (scripted idempotent provisioning, exit), PRD-033 (managed-asset count for billing), roadmap item 9; billing hooks for `docs/product/pricing-packaging.md`.
- Route: FULL (Docker/deploy, billing). Gate: `security-compliance-engineer`; `backend-data-engineer` implements scripts.

## Context

`CONFIRMED` facts:

- `scripts/setup-production.mjs` already generates a complete `.env.docker` non-interactively from `SETUP_ORGANISATION_NAME`, `SETUP_ADMIN_EMAIL`, `SETUP_PORT` (falls back to prompts on a TTY), with a random `COMPOSE_PROJECT_NAME`, `AUTH_SECRET`, admin password, and — notably — `ASSETS_DOMAIN` and `ACME_EMAIL`, which nothing in `src/` or `scripts/` reads yet (grep `process.env.` 2026-11-17 lists neither). It refuses to overwrite an existing file (`flag: 'wx'`).
- `scripts/docker-entrypoint.mjs` validates `AUTH_SECRET` length, HTTPS `NEXT_PUBLIC_APP_URL`, writable `/app/data`, and applies a pending restore before `server.js`.
- `src/instrumentation.ts` runs migrations and `ensureBootstrapAdmin` at start, so first boot creates the organisation and first administrator from env; there is no separate "init" step.
- `docker-compose.fresh.yml` exists in this repository (directory listing 2026-11-17) with a `bootstrap` profile that generates a self-signed certificate into the `assets-tls` volume. `docs/CODEMAP.md` is therefore correct again; the discrepancy noted in PRD-050 criterion 1 is resolved. Residual: `docs/CODEMAP.md` Docker row and `README.md` still cite `PRODUCTION.txt` and `RUN-WINDOWS-LOCALHOST.txt`, which are absent from this copy — `technical-writer` to fix in Phase 0.
- `companies.status` supports `suspended`/`blocked`; `login` and `loginWithEntra` deny non-active companies, and `reporting-auth.ts` requires `status='active'` for token access. Suspension therefore needs no new code path, only a way to flip the row without manual edits inside containers.
- `scripts/docker-smoke.mjs` already verifies a fresh instance (one company, one user, health endpoints, same-origin rejection) and can serve as the post-provisioning acceptance check.

Unknowns (`ASSUMED`): hosting providers per region (roadmap decision 3); whether billing is invoice-led or self-service in year one (`pricing-packaging.md` implies sales-led with design partners).

## Options compared

| Criterion | A. Git-ops registry + provisioning script (files per customer on the region host, applied by one idempotent Node script over SSH/CI) | B. Dedicated control-plane web service (own DB, UI, Stripe webhooks, Docker API calls) | C. Kubernetes operator / Helm per customer |
| --- | --- | --- | --- |
| Simplicity | Extends `setup-production.mjs`; no new runtime service; registry is a committed JSON/YAML file plus the generated per-customer folders | New application to build, secure, host and audit before the first customer | New platform, new skills, new failure modes; SQLite-on-PVC is awkward |
| Isolation | Secrets stay on the region host in `0600` files; registry holds no secrets | Control plane holds every customer's secrets or a vault token for all | Cluster secrets store |
| Cost | Zero extra compute | One more always-on service + DB | Managed cluster cost per region |
| Operability | `docker compose` per customer; fleet actions are a `for` loop; every change is a reviewed commit | UI convenience; needs its own backups and HA | Mature at scale, heavy below ~100 instances |
| Compliance | Change history is git history; approvals are PR reviews | Audit log must be built | Audit via cluster audit log |
| Failure it prevents | Manual edits inside containers (PRD-050 criterion 1) and undocumented drift | Same, plus self-service sign-up (not needed yet) | Scheduling/HA (not needed yet) |

## Decision

**A now; B only when a named trigger fires.** Triggers for building B: (1) self-service sign-up is required, (2) more than ~40 instances per region makes PR-per-change slower than an hour, or (3) a billing provider requires automated suspension within minutes of a failed payment. Until then, billing is invoice-led, with usage read from each instance (below).

### Customer registry (`PROPOSED`)

A private operations repository `asset-platform-ops` (not this codebase) with:

```
customers/<slug>.yaml           # the customer record (no secrets)
regions/<region>/hosts.yaml     # host inventory
scripts/provision-instance.mjs  # idempotent; runs on the region host
```

Customer record fields: `slug`, `name`, `instanceId`, `region`, `domain`, `plan` (`professional|sovereign|enterprise`), `assetBand`, `status` (`provisioning|active|suspended|exporting|scheduled_deletion|deleted`), `adminEmail`, `supportEmail`, `backupBucket`, `backupKekRef` (vault reference, never the value), `createdAt`, `statusChangedAt`, `deleteAfter` (set on exit; 30 days per PRD-050), `notes`. Every state change is a commit; the commit message names the ticket.

### Provisioning (`PROPOSED`)

`scripts/provision-instance.mjs <slug>` on the region host, idempotent:

1. Read `customers/<slug>.yaml`; refuse if `status` is not `provisioning` or `active`.
2. Create `/srv/customers/<slug>/` (mode `0700`); write `docker-compose.yml` (the hosted profile of the repository Compose file, pinned image tag) and, if absent, `.env.docker` via the existing generator with `SETUP_ORGANISATION_NAME`, `SETUP_ADMIN_EMAIL` plus the hosted values (`NEXT_PUBLIC_APP_URL=https://<domain>`, `ASSETS_DOMAIN`, `ASSETS_INSTANCE_ID`, `ASSETS_REGION`, `ASSETS_PLAN`, `ASSETS_ASSET_LIMIT`, `MICROSOFT_COMPANY_SLUG=organisation` and the other slug gates, `ASSETS_BACKUP_KEK` from the vault, `ASSETS_OFFSITE_REMOTE`, locale defaults). The generator's `wx` flag guarantees secrets are never regenerated for an existing customer.
3. Register the domain with the region edge (ADR-006/007) and `docker compose up -d`.
4. Wait for `assets-web` healthy; run `scripts/docker-smoke.mjs` with `ASSETS_EXPECT_FRESH=true` on first provisioning only.
5. Create the operations token: `docker compose exec assets-web node scripts/instance-admin.mjs create-token --name ops-usage --role read_only` (ADR-004) and store the hash reference, never the token, in the registry; the token goes to the vault.
6. Send the first-admin invitation: the bootstrap administrator password is generated into `.env.docker` and is the break-glass account (PRD-005); the human administrator is invited through the existing user invitation flow (`createUser` with `invitationDelivery`, `src/lib/auth/auth-store.ts` — `CONFIRMED`) by the operator, so no customer password is ever typed by the vendor.
7. Set `status: active` and commit.

Re-running the script on an active customer only re-applies Compose (image upgrade) and never touches `.env.docker` or volumes.

### Instance-side admin commands (`PROPOSED`, new file `scripts/instance-admin.mjs`, copied into the image by the `Dockerfile` COPY list)

Runs inside `assets-web` against `ASSETS_DB_PATH`; every action writes an `audit_logs` row with `actor_user_id = 'ops'` (`audit_logs` table `CONFIRMED` in `auth-store.ts`):

- `suspend` / `resume`: `update companies set status='suspended'|'active'` for the single company; sessions keep expiring naturally and `getSessionUser` already denies non-active companies at next request.
- `create-token`, `revoke-token` (ADR-004 store).
- `export`: runs the application export (`src/lib/reporting/application-export.ts` — `CONFIRMED` CODEMAP Reports) to `/app/backup/manual/export-<ts>.xlsx` and a manual encrypted snapshot (ADR-005).
- `usage`: prints `{ managedAssets, activeUsers, dbBytes }` (same computation as `/api/v1/instance`).

### Billing hooks

- Usage: a monthly job in the ops repository calls `GET /api/v1/instance` on each active customer with its `ops-usage` token and writes `usage/<yyyy-mm>.csv`; invoices are raised from that (sales-led). Nothing is stored in the instance for billing.
- Stripe/Paddle (when B is built, or earlier as a tiny endpoint in the ops repository): verify `Stripe-Signature` (`t` + `v1` HMAC-SHA256 over `t.body`, 5-minute tolerance, idempotent by event id; Stripe docs https://docs.stripe.com/webhooks, accessed 2026-11-17); map `invoice.payment_failed` → open ticket, `customer.subscription.deleted` → `status: suspended` after the grace period in the contract. Suspension stays a human-approved commit until self-service exists.

### Suspension, export, deletion (`PROPOSED`)

- Suspend: `instance-admin.mjs suspend` + registry commit; containers keep running (backups continue) so data is never at risk from a billing dispute.
- Exit (PRD-050 criterion 5): `export` → hand over `export-<ts>.xlsx` and `manual/<ts>.sqlite.enc` with the data key per ADR-005 → `status: scheduled_deletion`, `deleteAfter = now + 30 days` → after the date: `docker compose down -v`, delete the offsite prefix, revoke KEK in the vault, `status: deleted`, written confirmation from the template in `docs/customer/`.
- Deletion never runs automatically before `deleteAfter`, and the script refuses while `status != scheduled_deletion`.

## Consequences

- No new runtime component; the failure prevented is drift from manual edits (PRD-050) and loss of history on who changed what.
- Fleet upgrade = pull new tag, `for` loop over active customers in a region, each with a pre-upgrade manual snapshot (ADR-007).
- Operators need SSH to region hosts and vault access; that access list is a SOC 2 control (PRD-043).
- The Sovereign tier uses the same `provision-instance.mjs` on the customer's host with `ASSETS_BACKUP_KEK` supplied by the customer and no `ASSETS_OFFSITE_REMOTE` unless they provide one.

## Interface contracts

Env added to the contract (all optional for self-host, all documented in `.env.docker.example`):

| Variable | Read by | Meaning |
| --- | --- | --- |
| `ASSETS_INSTANCE_ID` | `/api/v1/instance`, Administration | Opaque instance identifier |
| `ASSETS_REGION` | same | Region label shown read-only (PRD-021) |
| `ASSETS_PLAN` | same | Informational plan name |
| `ASSETS_ASSET_LIMIT` | Administration banner, `/api/v1/instance` | Soft ceiling; shows a warning, never blocks writes (open decision) |

Registry record schema: as listed above (YAML). Audit action names: `ops_suspend`, `ops_resume`, `ops_token_created`, `ops_token_revoked`, `ops_export`.

## Rollback

Provisioning is additive per customer: a failed provision is `docker compose down -v` plus deleting the customer folder, allowed only while `status: provisioning` (the script checks). A failed upgrade is rolled back per ADR-007 (previous tag + pre-upgrade snapshot).

## Gate and owner

Owner `saas-architect` (design, runbook), `backend-data-engineer` (scripts). Gate: `security-compliance-engineer` reviews host access, vault usage and the deletion procedure; `qa-engineer` runs `provision-instance.mjs` against a disposable host/VM and verifies idempotence (second run changes nothing). User decides the hosting provider per region before Phase 6 starts.
