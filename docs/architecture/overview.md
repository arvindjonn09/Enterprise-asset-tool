# Architecture overview: Enterprise Edition hosted platform

Author: `saas-architect`. Date: 2026-11-17. Inputs: `docs/product/roadmap.md` (nine "Now" items), `docs/product/requirements.md` (PRD-001…050), `docs/research/2026-11-17-competitive-landscape.md` §4, `docs/CODEMAP.md`, and the repository inspection cited in each ADR. Labels: `CONFIRMED` (file or URL cited), `PROPOSED` (recommendation), `ASSUMED` (unverified).

| ADR | Decision in one line | PRDs |
| --- | --- | --- |
| [adr-001-tenancy-model.md](adr-001-tenancy-model.md) | One isolated instance, SQLite file and key per customer; shared minimal control plane; `companies`/`company_id` scoping kept as defence in depth | 050, 092 |
| [adr-002-control-plane-and-provisioning.md](adr-002-control-plane-and-provisioning.md) | Git-ops customer registry + idempotent `provision-instance.mjs` extending `setup-production.mjs`; instance-side `instance-admin.mjs`; invoice-led billing from `/api/v1/instance`; Stripe webhook contract reserved | 050, 033 |
| [adr-003-identity-sso-scim-mfa.md](adr-003-identity-sso-scim-mfa.md) | `auth_providers` table (Entra from env, OIDC via `openid-client`, SAML via `@node-saml/node-saml`), one `api_tokens` store, SCIM at `/scim/v2`, TOTP with `node:crypto`, break-glass fail-closed boot check; customer-owned Entra registrations for 1.0 | 001–005 |
| [adr-004-public-api-and-webhooks.md](adr-004-public-api-and-webhooks.md) | `/api/v1` route modules over existing services; role-bound hashed tokens; Ajv JSON Schemas double as OpenAPI; outbox webhooks delivered by the existing notification worker with Stripe-style HMAC signatures | 010–012, 033, 081 |
| [adr-005-backups-encryption-and-regions.md](adr-005-backups-encryption-and-regions.md) | Envelope encryption (per-instance DEK wrapped by `ASSETS_BACKUP_KEK`), AES-256-GCM files, `rclone` sidecar to a region-pinned bucket, `restore-test.mjs` evidence | 020, 021 |
| [adr-006-configuration-branding-locale.md](adr-006-configuration-branding-locale.md) | Layering code → env seed → `companies` → `user_profiles`; brand assets blob table and nonce'd theme `<style>`; region edge Caddy with on-demand TLS for hosted, nginx unchanged for self-host; identifier check | 030–033 |
| [adr-007-hosted-operations-and-observability.md](adr-007-hosted-operations-and-observability.md) | Region hosts with per-customer stacks, Uptime Kuma probes + host cron alerts, monthly patch cadence, scripted upgrade with pre-upgrade snapshot, DR and exit procedures | 050, 021, 043 |
| [adr-008-database-evolution-sqlite-to-postgres.md](adr-008-database-evolution-sqlite-to-postgres.md) | Stay on SQLite; per-customer PostgreSQL only on measured triggers via an engine-neutral async driver refactor | — |

Resolved discrepancy: `docker-compose.fresh.yml` is present in this copy (listing 2026-11-17), so `docs/CODEMAP.md`'s Docker row is correct and the PRD-050 criterion 1 note is closed. Residual documentation gap: `docs/CODEMAP.md` and `README.md` cite `PRODUCTION.txt` and `RUN-WINDOWS-LOCALHOST.txt`, which are absent (`CONFIRMED` `ls`); `technical-writer` fixes in Phase 0.

## Topology (hosted region) — `PROPOSED`

```mermaid
flowchart LR
  subgraph Customer["Customer organisation"]
    Users[Browsers / Windows client / PWA]
    IdP[Entra ID or SAML/OIDC IdP]
    Desk[Service desk JSM / Freshservice / SDP]
    M365[Microsoft Graph: directory, Intune, mail, Teams]
  end

  subgraph Region["Vendor region host(s), e.g. au-sydney"]
    Edge[Caddy edge: on-demand TLS, ask -> registry allow-list]
    subgraph StackA["Customer A stack (Compose project)"]
      WebA[assets-web :3210]
      BkA[assets-backup]
      NtA[assets-notifications]
      OffA[assets-offsite rclone]
      VolA[(assets-data: assets.sqlite)]
      BakA[(assets-backups: *.sqlite.enc)]
    end
    subgraph StackB["Customer B stack"]
      WebB[assets-web]
    end
    Kuma[Uptime Kuma + host cron]
    Bucket[(Region-pinned object storage, versioned)]
  end

  subgraph Control["Control plane (vendor)"]
    Repo[(asset-platform-ops git: customers/*.yaml, restore-evidence/)]
    Vault[(Secrets vault: AUTH_SECRET, ASSETS_SECRETS_KEY, ASSETS_BACKUP_KEK, ops tokens)]
    Prov[provision-instance.mjs / upgrade-instance.mjs over SSH]
  end

  Users -->|https://assets.customer.example| Edge
  Edge --> WebA
  Edge --> WebB
  WebA <--> VolA
  BkA --> VolA
  BkA --> BakA
  OffA -->|ciphertext only| Bucket
  NtA --> VolA
  NtA -->|webhooks, mail, Teams| Desk
  NtA --> M365
  WebA -->|SSO redirect / assertion| IdP
  Desk -->|Bearer token /api/v1| Edge
  Kuma -->|/api/health/ready| Edge
  Prov --> StackA
  Prov --> Repo
  Prov --> Vault
```

Self-host (Sovereign): the same image and `.env.docker` contract; the customer runs `docker-compose.yml`'s default profile (own nginx + certificate, no `assets-offsite` unless they supply a remote), holds `ASSETS_BACKUP_KEK`, and may run `provision-instance.mjs` themselves.

## Data flows — `PROPOSED`

```mermaid
sequenceDiagram
  participant B as Browser
  participant E as Edge (Caddy)
  participant W as assets-web
  participant I as IdP (Entra/OIDC/SAML)
  participant D as SQLite (per instance)
  B->>E: GET /login
  E->>W: X-Forwarded-* headers
  W-->>B: providers list (auth_providers)
  B->>W: /api/auth/<kind>/start
  W-->>B: sealed state cookie + redirect
  B->>I: authenticate (IdP enforces its MFA)
  I-->>B: code / assertion
  B->>W: callback (state, nonce / InResponseTo, audience, signature checked)
  W->>D: loginWithProvider: match user in the single company, upsert, audit
  W-->>B: session cookie, welcome flow unchanged
```

```mermaid
sequenceDiagram
  participant S as Service desk
  participant W as assets-web /api/v1
  participant D as SQLite
  participant N as assets-notifications
  participant T as Customer webhook target
  S->>W: POST /api/v1/allocations/assign (Bearer am_api_…, Idempotency-Key)
  W->>D: api_tokens lookup (hash) → actor{companyId, role} → requirePermission matrix
  W->>D: service transaction + webhook_events row (outbox)
  W-->>S: 201 / problem+json
  N->>D: every 60 s: fan out events → webhook_deliveries
  N->>T: POST signed (X-Webhook-Signature v1=HMAC-SHA256)
  T-->>N: 2xx or failure → backoff ≤ 1 h, 24 h deadline, redeliverable
```

```mermaid
flowchart LR
  DB[(assets.sqlite)] -->|SQLite backup API, every 60 s| P[latest.sqlite.partial]
  P -->|integrity_check + help sidecar| P
  KEK[ASSETS_BACKUP_KEK from vault / customer] -->|unwrap| DEK[dek-id.json wrapped]
  DEK -->|AES-256-GCM| ENC[latest.sqlite.enc]
  ENC --> H[hourly/ 48] & Dy[daily/ 30] & M[manifest.json]
  ENC -->|rclone sync, 5 min| Bucket[(region bucket)]
  Bucket -->|restore-test.mjs| Ev[restore-evidence/*.jsonl]
```

## Phased delivery — `PROPOSED`

Each phase is shippable and reversible; routes and gates follow `AGENTS.md`. Phases 1–3 (identity/API) and 4–6 (platform) can run in parallel; they touch different files except `src/proxy.ts` (Phase 3 only) and the Dockerfile COPY list (Phases 3 and 5, bundled into one FULL Docker review per the roadmap note).

| Phase | Tasks (ADR) | Depends on | Route | Gate / owner | Exit check |
| --- | --- | --- | --- | --- | --- |
| 0 Prep (1 week) | `check-identifiers.mjs`, rename the `AssetHalo` product name (`mailer.ts` already clean) (ADR-006); `ASSETS_INSTANCE_ID/REGION/PLAN` read-only in Administration (ADR-001); `managedAssetCount` + `/api/v1/instance` stub (ADR-004/006); fix CODEMAP/README `PRODUCTION.txt` references; add `ASSETS_SECRETS_KEY` generation to `setup-production.mjs` | — | FAST/STANDARD | `code-reviewer`; `technical-writer` | `npm run check:identifiers` passes; CODEMAP updated |
| 1 Identity core | `api-tokens.ts` migration + `requireApiToken`; `auth-providers.ts`; generic OIDC; `AUTH_REQUIRE_SSO`; MFA tables, TOTP, recovery codes, policy; break-glass boot check + notification (ADR-003) | 0 | FULL | `security-compliance-engineer`; `qa-engineer`; `ux-designer` (MFA screens) | `sso-oidc-smoke`, `mfa-smoke`, existing `test:microsoft/authorization/security` pass |
| 2 SAML + SCIM | SAML SP with `@node-saml/node-saml`; `/scim/v2` Users/Groups/discovery; role mappings; proxy exemption for `/scim/v2` (ADR-003) | 1 | FULL | `security-compliance-engineer`; `qa-engineer` runs Microsoft SCIM Validator on a disposable instance | `sso-saml-smoke`, `scim-smoke`; validator report filed |
| 3 API v1 + webhooks | Route modules, Ajv schemas → `openapi.json`, idempotency, rate limit, problem details; webhooks tables, `emitEvent`, `webhook-deliver.mjs`, worker-loop + Dockerfile COPY; proxy exemption for `/api/v1` (ADR-004) | 1 | FULL (tokens/proxy), STANDARD (endpoints/docs) | `security-compliance-engineer`; `qa-engineer` (three recipes); `technical-writer` (reference) | `api-v1-smoke`, `webhook-smoke`; `docker-smoke` still asserts cookie same-origin 403 |
| 4 Locale + branding | `instance-locale.ts`, `brand-assets.ts`, `instance-settings.ts`; replace Sydney/AUD in 13 files; branding UI, nonce'd theme style, contrast check; manifest/email/handover/Windows title (ADR-006) | 0 | STANDARD | `qa-engineer`; `ux-designer`; `code-reviewer` | `test:it-finance`, `test:operations`, `test:home-ui`, executive-overview smoke; accessibility audit (PRD-042) starts after |
| 5 Backups | Envelope encryption in `backup.mjs`/`check-backup.mjs`/`restore.mjs`/`apply-pending-restore.mjs`/`database-restore.ts`; `assets-offsite` service (hosted profile); `restore-test.mjs` (ADR-005) | 0 | FULL | `security-compliance-engineer`; `backend-data-engineer` | `test:backup` with rotation case; one timed restore per committed region recorded |
| 6 Hosted ops | Ops repository, `provision-instance.mjs`, `instance-admin.mjs`, `upgrade-instance.mjs`, Caddy edge + `ask`, Uptime Kuma + cron, runbook, SLA/exit text, sub-processor list (ADR-002/006/007) | 4, 5 | FULL | `security-compliance-engineer`; `qa-engineer` (provision + upgrade + DR drill on disposable hosts); user accepts RPO/RTO | Enterprise 1.0 gate items 1, 3, 5 in `roadmap.md` |

Enterprise 1.0 is reached when all six phases are APPROVED/CONDITIONALLY_APPROVED, the release build passes `npm run lint`, `npx tsc --noEmit`, `npm run build`, `npm test`, and the sales pack exists (`roadmap.md` gate).

## Environment contract additions — `PROPOSED`

All optional for self-host unless stated; all to be documented in `.env.docker.example` in the phase that introduces them.

| Variable | ADR | Phase | Notes |
| --- | --- | --- | --- |
| `ASSETS_INSTANCE_ID`, `ASSETS_REGION`, `ASSETS_PLAN`, `ASSETS_ASSET_LIMIT` | 001/002 | 0 | Identity and soft limit shown in Administration and `/api/v1/instance` |
| `ASSETS_SECRETS_KEY` | 003/004 | 0 | 32-byte base64; encrypts provider secrets and webhook secrets at rest; required in production once any are stored |
| `AUTH_REQUIRE_SSO` | 003 | 1 | Generalises `MICROSOFT_REQUIRE_SSO` (kept as alias) |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `SAML_IDP_METADATA_URL` | 003 | 1–2 | Optional seeds for Sovereign; UI is the primary path |
| `API_RATE_LIMIT_PER_MINUTE` (600), `WEBHOOK_ALLOW_PRIVATE_TARGETS` (false) | 004 | 3 | |
| `ASSETS_BACKUP_KEK` (required in production), `ASSETS_BACKUP_KEK_PREVIOUS`, `ASSETS_BACKUP_ENCRYPTION` (`on`) | 005 | 5 | |
| `ASSETS_OFFSITE_REMOTE`, `RCLONE_CONFIG_*` | 005 | 5 | Sidecar only; hosted profile |
| `ASSETS_DEFAULT_TIMEZONE`, `ASSETS_DEFAULT_CURRENCY`, `ASSETS_DEFAULT_DATE_FORMAT`, `ASSETS_DEFAULT_LOCALE` | 006 | 4 | First-boot seeds only |
| `ASSETS_DOMAIN`, `ACME_EMAIL` | 006 | 6 | Already emitted by `setup-production.mjs`; consumed by the edge |
| `DESKTOP_PRODUCT_NAME` | 006 | 0 | Build-time, Windows client |
| Reserved: `ASSETS_DB_URL`, `ASSETS_SQLITE_CACHE_KB`, `ASSETS_RESTORE_MAX_MB` | 008 | — | Only if triggered |

Migrations introduced (idempotent modules in `src/core/database/migrations/`, called from `src/instrumentation.ts`; all additive; `schema-v11-contract.json` unchanged): `api-tokens.ts`, `auth-providers.ts`, `user-mfa.ts`, `scim.ts`, `webhooks.ts`, `instance-locale.ts`, `brand-assets.ts`.

New dependencies, each with the failure it prevents: `openid-client` and `@node-saml/node-saml` (hand-rolled token/assertion validation bugs), `ajv` (schema/docs drift), optional `qrcode` (manual-key-only enrolment). New vendor-side components: Caddy edge (certificate expiry, per-instance ports), `rclone/rclone` sidecar (host loss), Uptime Kuma + cron (silent outages and backup failures).

## Open decisions for the user (recommended default first)

1. **Hosting provider per region** (ADR-002/005/007; roadmap decision 3). Default: one provider offering Docker-capable VMs and S3-compatible object storage in both Sydney and Frankfurt so the runbook and sub-processor list stay single-vendor; `ASSUMED` until named. Affects PRD-040 and the IRAP path later.
2. **Microsoft app registration model** (ADR-003 option B). Default: customer-owned registrations in the customer's tenant for Enterprise 1.0 (zero code, strongest isolation); vendor multi-tenant app with admin-consent flow in Next as an onboarding convenience. Changing to multi-tenant now adds a FULL item to Phase 1 and a shared credential across customers.
3. **Asset band enforcement** (ADR-001/002). Default: `ASSETS_ASSET_LIMIT` is a soft limit — a banner in Administration and a field on `/api/v1/instance` — and never blocks creating an asset; overage is handled commercially. Alternative: hard block at the API, which risks blocking a customer's work during a true-up.
4. **Monitoring depth** (ADR-007). Default: Uptime Kuma + host cron per region now; Prometheus/Loki when a region exceeds ~40 instances or a contract needs latency metrics.
5. **Default currency on a fresh instance** (ADR-006). Default: none until set (provisioning and `setup-production.mjs` always ask), with "currency not set" shown; existing databases keep `AUD` recorded at migration. Alternative: default `AUD` everywhere (simpler, but a vendor-region guess for EU customers).
6. **Secret-at-rest key split** (ADR-003/005). Default: three keys — `AUTH_SECRET` (sessions), `ASSETS_SECRETS_KEY` (settings secrets), `ASSETS_BACKUP_KEK` (backups) — so backup custody can sit with a Sovereign customer while the vendor still operates SSO. Alternative: derive all from `AUTH_SECRET` (one key, but customer-held backup keys become impossible).
7. **SCIM hard delete** (ADR-003). Default: `DELETE /Users/{id}` deactivates and returns 204 (data-preservation rule; documented deviation accepted by Entra which uses `active=false`). Alternative: 501 for DELETE, which some IdPs log as errors.
8. **Edge for self-host** (ADR-006). Default: keep nginx + customer certificate for self-host; Caddy only at the hosted edge. Alternative: Caddy in both for ACME convenience, which changes a working self-host path under FULL review.
