# ADR-007: Hosted operations, monitoring, patching, DR and exit

- Status: PROPOSED
- Date: 2026-11-17. Author: `saas-architect`.
- Scope: PRD-050 (with PRD-021 evidence, PRD-040 sub-processors, PRD-043 control evidence); roadmap item 9.
- Route: FULL (Docker/deploy). Gate: `security-compliance-engineer`; user acceptance of RPO/RTO and residual risk; `technical-writer` for the customer-facing SLA and exit text.

## Context (`CONFIRMED`)

- Health: `/api/health/live` (200 always), `/api/health/ready` and `/api/health` (503 unless the DB answers, `assetSchemaIsCurrent()` and `assetLifecycleIsConsistent()` hold). Docker healthchecks exist for all four services (`docker-compose.yml`): web (ready endpoint, 15 s), nginx (wget ready through TLS), backup (`check-backup.mjs`, 1 min), notifications (heartbeat file age < 180 s).
- Startup safety: `docker-entrypoint.mjs` refuses to start without a 32+ char `AUTH_SECRET` or a non-HTTPS public URL; `apply-pending-restore.mjs` runs before the server; `instrumentation.ts` migrates; an older image refuses a newer schema ("The database schema is newer than this application build.", `migrateAssetManagementSchema`).
- Containers: `cap_drop: ALL`, `no-new-privileges`, `init: true`, json-file logs capped at 10 MB × 3, `USER node`, `restart: unless-stopped` (both Compose files).
- Workers: `assets-backup` and `assets-notifications` run `scripts/worker-loop.mjs` on a 60 s cycle and exit non-zero on a failed task (Docker restarts them).
- Tests that verify a deployed instance: `scripts/production-smoke.mjs` (standalone server, CSP, login), `scripts/docker-smoke.mjs` (fresh instance, health, same-origin 403).
- Nothing alerts a human today: healthchecks only flip container state; backup failure is visible only via `docker ps`.
- `docker-compose.fresh.yml` exists; CODEMAP's Docker row is correct again (PRD-050 note resolved). `PRODUCTION.txt` referenced by CODEMAP/README is absent (Phase 0 doc fix).

## Options compared (monitoring and alerting)

| Criterion | 1. Prometheus + Alertmanager + Grafana + Loki + exporters per region | 2. One Uptime Kuma per region (external HTTPS probes of every instance's `/api/health/ready`, Docker-container monitors via socket on the host, email/Teams alerts, public status page) + host cron running `docker compose ps` and `check-backup` and posting failures | 3. SaaS monitoring (Datadog, Better Stack) |
| --- | --- | --- | --- |
| Simplicity | Five services to run and secure before customer one | One container per region plus a 30-line shell cron | Zero to run |
| Isolation | Vendor-side | Vendor-side; probes see only health JSON | Sub-processor with access to health data and hostnames |
| Cost | Compute per region | One small container | Per-monitor fees |
| Operability | Dashboards, long retention | Alerts, uptime history, status page; no metrics history (`ASSUMED` acceptable until > 40 instances) | Mature |
| Compliance | Self-contained | Self-contained; region-local | Adds a sub-processor to PRD-040 |
| Failure prevented | Silent degradation | Silent outage, silent backup failure, silent certificate failure | Same |

Decision: **2** for Enterprise 1.0; trigger for 1: more than ~40 instances per region or a customer SLA requiring latency metrics. Logs stay on the host (json-file, rotated) and in the database audit tables; a region-local Loki is the upgrade path, not a Now item.

## Decision

### Topology per region (`PROPOSED`)

- One or more Docker hosts (provider chosen by the user — open decision 1), each with: the Caddy edge (ADR-006), the per-customer stacks under `/srv/customers/<slug>/`, the `rclone` offsite sidecar inside each stack (ADR-005), and a host-level `ops` cron. One Uptime Kuma instance per region (own small VM or the first host), region-pinned.
- Networks: each customer stack has its own Compose network; only `assets-web` additionally joins the host `edge` network. No instance can reach another's containers. Host firewall: 443/80 to the edge only; SSH from the vendor bastion only.
- Secrets on host: `.env.docker` per customer, `0600`, owner `ops`; KEK references in the vault; no secrets in the registry repository.

### Monitoring and alerting

- Probes: `https://<domain>/api/health/ready` every 60 s (3 failures → alert), TLS expiry < 14 days → alert, `assets-backup` container health → alert (via Docker socket monitor), `assets-notifications` health → alert, offsite freshness: a daily cron compares the newest object in each customer prefix with now (> 30 min → alert).
- Alert channels: vendor on-call email and Teams (same workflow-URL pattern the app already uses).
- Status page: Uptime Kuma public page per region listing "Hosted service — <region>" (not per-customer domains).
- Evidence for SOC 2 (PRD-043): alert history export monthly into the ops repository.

### Patch cadence and upgrades

- Base image `node:24-bookworm-slim`; rebuild monthly and within 7 days of a critical advisory (`npm audit`, base image CVEs). Image tags are immutable (`<version>-<gitsha>`); the registry pins the tag per customer.
- Maintenance window per region (e.g. Sunday 02:00 local), customers notified ≥ 5 business days ahead by email from the registry contact list; security hotfixes may be applied with 24 h notice.
- Upgrade procedure per customer (`scripts/upgrade-instance.mjs` in the ops repository, idempotent): manual encrypted snapshot (`manual/pre-upgrade-<ts>.sqlite.enc`) → `docker compose pull` → `up -d` → wait healthy → `docker-smoke.mjs` (without `ASSETS_EXPECT_FRESH`) → registry commit. Expected downtime < 60 s (`ASSUMED`; measured in Phase 6).
- Rollback: previous tag + restore of the pre-upgrade snapshot through the pending-restore mechanism (because older images refuse newer schemas); recorded in the registry.

### RPO / RTO statement (for `technical-writer`)

- RPO ≤ 1 hour (engineering: ≤ 6 minutes, ADR-005). RTO ≤ 8 hours for Professional, measured by `restore-test.mjs` evidence; Enterprise tier RTO is negotiated per contract.
- DR procedure (host loss): provision a replacement host → `provision-instance.mjs <slug>` (re-creates the stack from the registry and vault) → `restore-test.mjs --apply` pulls the latest offsite snapshot, decrypts and stages it as `restore-pending` → start → health → DNS unchanged (CNAME to the regional ingress) → customer notified.

### Customer exit (PRD-050 criterion 5)

As ADR-002: export xlsx + encrypted snapshot + key hand-over → 30-day retention → deletion → written confirmation. Deletion includes the offsite prefix and any Uptime Kuma monitor.

### Runbook location

`docs/customer/` gets the customer-facing SLA and exit statement (`technical-writer`); the operator runbook lives in the ops repository with this ADR as its source. Control evidence (restore tests, alert exports, access reviews) goes to `docs/security/` references owned by `security-compliance-engineer`.

## Consequences

- New components: Caddy edge (ADR-006), Uptime Kuma per region, `rclone` sidecar (ADR-005), host cron. Each prevents a named silent failure; none runs inside the customer stack except `rclone`.
- The same image and `.env.docker` contract serve hosted and self-host; the hosted profile differs only in omitting `assets-https` and adding `assets-offsite`.
- Operator access (SSH, vault) becomes the main control to document for SOC 2.

## Interface contracts

- Compose profiles: `hosted` (adds `assets-offsite`, joins `edge`, no `assets-https`), default (self-host, unchanged). Implemented in the repository's `docker-compose.yml` via `profiles:` so there is still one file.
- Health endpoints unchanged. Optional `GET /api/health/ready?verbose=1` (no auth) returns `{ status, schemaVersion, appVersion }` for the probe's version inventory (`PROPOSED`).
- Registry events: `upgraded`, `restored`, `dr_invoked`, each a commit with the evidence file path.

## Rollback

Monitoring and edge are vendor-side; removing them does not affect an instance. Upgrade rollback as above.

## Gate and owner

Owner `saas-architect`; scripts `backend-data-engineer`. Gate: `security-compliance-engineer` (host hardening, access, alerting evidence); `qa-engineer` executes one full provisioning + upgrade + DR drill on disposable hosts and records timings; user accepts RPO/RTO and the residual risk "no metrics history until the Prometheus trigger".
