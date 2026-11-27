# ADR-004: Public API v1, tokens, OpenAPI and outbound webhooks

- Status: PROPOSED
- Date: 2026-11-17. Author: `saas-architect`.
- Scope: PRD-010, PRD-011, PRD-012, PRD-033 (`/api/v1/instance`), PRD-081 (Next, audit events endpoint reserved); roadmap item 4.
- Route: FULL for tokens, permission mapping and `src/proxy.ts`; STANDARD for endpoints, OpenAPI and docs. Gate: `security-compliance-engineer` (FULL parts), `qa-engineer`, `code-reviewer`; docs `technical-writer`.

## Context (`CONFIRMED`)

- Existing JSON routes are session-cookie endpoints under `src/app/api/<x>/route.ts` that call `requirePermission(request, permission)` and then `src/lib/<subject>/` services which take an `actor` of the `SessionUser` shape (`id`, `companyId`, `role`, …), e.g. `listTaxonomy(actor)` in `assets-db.ts`. Permission sets come from `permissionsByRole` in `src/lib/auth/permissions.ts`.
- `src/proxy.ts` rejects any mutating `/api/*` request whose `Origin`/`Referer` host differs from the forwarded host (403 "Same-origin request required."); it sets the nonce CSP, `X-Request-ID`, HSTS and other headers. `scripts/docker-smoke.mjs` asserts the 403.
- `src/lib/reporting/reporting-auth.ts` is the existing bearer-token pattern (SHA-256 hash, one token per company, `companies.status='active'`), plus an env fallback `POWER_BI_REPORTING_TOKEN` + `POWER_BI_COMPANY_SLUG`. `docs/microsoft-integration-security.md` notes these tokens have no expiry.
- Rate limiting primitive: `login_attempts(key_hash, attempts, window_started_at, blocked_until)` with `allowPublicRequest(scope, request, limit)` (15-minute window, per IP).
- Outbox and retry pattern: `asset_notification_outbox` and `asset_teams_outbox` rows with `status`, `attempts`, `next_attempt_at`, `last_error`, delivered by `scripts/notification-worker.mjs` with backoff `min(3600, 2**attempts*60)` seconds and `failed` after 5 attempts; Teams delivery uses `fetch` with `redirect: 'error'` style safety in `microsoft-sync.mjs`. `scripts/worker-loop.mjs` runs `microsoft-sync.mjs` then `notification-worker.mjs` every 60 s under the `assets-notifications` service, writing `/tmp/worker-heartbeat` for the Docker healthcheck.
- The `Dockerfile` copies worker modules individually; any new `.mjs` used by the worker must be added to its COPY lines.
- Hotspot rule: `src/app/api/assets/route.ts` and `asset-management.ts` must not grow (AGENTS.md); the roadmap says v1 must be new route modules calling existing services.
- Existing Teams workflow alerts are the only outbound webhook-like feature (`MICROSOFT_TEAMS_WORKFLOW_URL`, one URL per instance).

References (accessed 2026-11-17): RFC 9457 Problem Details https://www.rfc-editor.org/rfc/rfc9457 ; Stripe webhook signing scheme as the industry pattern we mirror (`t=…,v1=HMAC-SHA256(secret, "t.body")`, 5-minute tolerance, retries with backoff, idempotency by event id) https://docs.stripe.com/webhooks.

## Options compared

### A. Authentication and permission model

| Criterion | 1. Reuse `reporting_tokens` as is | 2. New `api_tokens` table (named, role-bound, expiring, revocable) feeding the existing `SessionUser` shape | 3. OAuth 2 client-credentials server inside the app |
| --- | --- | --- | --- |
| Simplicity | No naming/expiry/last-used → fails PRD-010 criterion 2 | One table, one `requireApiToken()` that returns the same object `requirePermission` returns, so every service is reused unchanged | Token endpoint, JWT signing, key rotation, introspection |
| Isolation | Company-scoped | Company-scoped; role restricts via the existing matrix exactly | Same, more surface |
| Operability | — | Rotation and revocation in Administration; last-used visible | Clients need a token flow |
| Compliance | No audit of issuance | Issuance/revocation audited | Overkill for server-to-server integrations |

Decision: **2.** `reporting_tokens` rows are copied additively into `api_tokens` with `kind='reporting'`, `role='financial'`; the old table and env fallback keep working until removed in a later release (Power BI endpoint keeps working — PRD-010 criterion 6).

### B. Request validation and OpenAPI source of truth

| Criterion | 1. Hand-written OpenAPI JSON + hand-written checks | 2. JSON Schema objects per operation, validated with Ajv, assembled into the OpenAPI document at request time | 3. Zod + `zod-to-openapi` |
| --- | --- | --- | --- |
| Drift | Guaranteed to drift (PRD-011 forbids) | Impossible: same objects | Same, two dependencies and a generator step |
| Dependencies | 0 | 1 (`ajv`) | 2 |
| Error quality | Manual | Field paths from Ajv map to RFC 9457 `errors[]` | Good |

Decision: **2.**

### C. Webhook delivery

| Criterion | 1. Synchronous `fetch` inside the API/UI request | 2. Outbox table + existing notification worker | 3. New queue service |
| --- | --- | --- | --- |
| Failure prevented | — (loses events on target outage) | Lost events on target outage; retried for 24 h; redeliverable | Same as 2 |
| Simplicity | Smallest but wrong | Same pattern as `asset_teams_outbox`; ≤ 60 s latency (worker cadence) | New service, new healthcheck |

Decision: **2**, as PRD-012 criterion 2 requires.

## Decision

### Tokens

Table `api_tokens(id text pk, company_id text not null, kind text check in ('api','scim','reporting','ops'), name text not null, role text not null, token_hash text not null unique, created_by text, created_at text, expires_at text, last_used_at text, revoked_at text, version integer not null default 1)`; unique `(company_id, kind, name)` where `revoked_at is null`. Token format `am_<kind>_<32 random bytes base64url>`; only the SHA-256 is stored; shown once. `last_used_at` is updated at most once per minute to avoid write amplification.

`src/lib/auth/api-tokens.ts`: `requireApiToken(request, permission)` → parses `Authorization: Bearer`, hashes, loads an unrevoked, unexpired token whose company is `active`, builds `{ id: token.id, companyId, role: token.role, email: null, tokenName }` and checks `permissionsByRole[role]` includes `permission`. Services receive it as the actor; audit rows record `actor_user_id = 'token:<id>'`. A token never gets a cookie session and never reads cookies.

Administration (`manage_company_users`): create (name, role, optional expiry), revoke, list with last-used. Audit actions `api_token_created`, `api_token_revoked`.

### Proxy change (FULL)

In `src/proxy.ts`, the same-origin check is skipped only when the path starts with `/api/v1/` or `/scim/v2/` **and** an `Authorization: Bearer` header is present. All other `/api/*` paths keep the check unchanged. The CSP and headers are unchanged. Routes under `/api/v1/` and `/scim/v2/` must not call `requirePermission` (cookie) — `code-reviewer` greps for it in those folders.

### Endpoints (`/api/v1/`, new route modules under `src/app/api/v1/`, each calling existing `src/lib` services)

| Resource | Methods | Permission (existing matrix) |
| --- | --- | --- |
| `instance` | GET | `view_asset_management` |
| `assets`, `assets/{id}` | GET, POST, PATCH | `view_asset_management` / `manage_asset_records` |
| `employees`, `employees/{id}` | GET, POST, PATCH | `view_asset_management` / `manage_asset_records` |
| `allocations` (`POST …/assign`, `POST …/return`) | GET, POST | `manage_asset_allocations` |
| `repairs` | GET, POST | `view_asset_management` (cost fields only with `view_asset_financials`) |
| `stocktakes` | GET | `view_asset_management` |
| `handovers`, `handovers/{id}/resend` | GET, POST | `manage_asset_allocations` |
| `locations` | GET | `view_asset_management` |
| `audit-events` | GET (cursor, `since`, `until`) | `view_asset_audit` (PRD-081 shape reserved now) |
| `webhooks`, `webhooks/{id}`, `webhooks/{id}/deliveries`, `…/redeliver` | GET, POST, DELETE | `manage_company_users` |
| `openapi.json` | GET (no auth) | — |

Conventions: JSON; cursor pagination `?cursor=&limit=` (default 100, max 500) returning `{ items, nextCursor }`; `Idempotency-Key` on POST/PATCH stored in `api_idempotency_keys(company_id, token_id, key, request_hash, status, body, created_at)` for 24 h (same key with a different body → 422); errors are RFC 9457 `application/problem+json` `{ type, title, status, detail, instance, errors: [{ field, message }] }`; `X-Request-ID` echoed (already set by the proxy). Rate limit per token: `API_RATE_LIMIT_PER_MINUTE` (default 600) via a 60-second window on the `login_attempts` table keyed `api:<tokenId>` (a sibling of `allowPublicRequest`); exceeded → 429 with `Retry-After`.

Finance fields (`purchase_cost`, repair cost, budgets) are present only when the token role has `view_asset_financials`, exactly like the UI (PRD-010 example; CODEMAP repairs note confirms the existing rule).

### Webhooks

Tables: `webhook_endpoints(id, company_id, url, secret_enc, events text /* JSON array */, role, active, created_by, created_at, updated_at, version)`; `webhook_events(id, company_id, type, payload, created_at)` written inside the service transaction that performs the change (one `emitEvent(db, companyId, type, payload)` helper in `src/lib/webhooks/events.mjs`, importable by both the app and the worker); `webhook_deliveries(id, endpoint_id, event_id, status 'pending'|'sent'|'failed', attempts, next_attempt_at, last_status, last_error, created_at, sent_at)`.

Emission points (P0 events): `asset.assigned` and `asset.returned` (allocation services in `asset-management.ts`/`bulk-allocations.ts` — call the helper, do not grow logic there), `asset.decommissioned`, `handover.confirmed` (`operations/handovers.ts`), `offboarding.unreturned_devices` (`scripts/notification-worker.mjs` alert generation). Payload is rendered at fan-out time with the endpoint's `role`, so finance fields are omitted unless the endpoint role allows them (PRD-012 criterion 3).

Delivery (`scripts/webhook-deliver.mjs`, added to `worker-loop.mjs`'s `notifications` task list and the `Dockerfile` COPY list): for each pending delivery due now, `POST url` with headers `Content-Type: application/json`, `X-Webhook-Id: <delivery id>`, `X-Webhook-Event: <type>`, `X-Webhook-Timestamp: <unix seconds>`, `X-Webhook-Signature: v1=<hex HMAC-SHA256(secret, timestamp + "." + body)>`; 10 s timeout; `redirect: 'error'`; HTTPS only; target hostname resolved and rejected if private/loopback unless `WEBHOOK_ALLOW_PRIVATE_TARGETS=true` (self-host convenience). 2xx → `sent`; otherwise retry at `min(3600, 2**attempts*60)` s until `created_at + 24 h`, then `failed`. Administration shows the delivery log and a "Redeliver" action (creates a new pending delivery for the same event). Secrets are generated by the app (`whsec`-style, 32 bytes), shown once, stored encrypted with `ASSETS_SECRETS_KEY` (ADR-003) because signing needs the plaintext.

Payload shape:

```json
{
  "id": "evt_…", "type": "asset.assigned", "createdAt": "2026-11-17T03:00:00.000Z",
  "instanceId": "inst_…",
  "data": { "asset": { "id": "…", "assetTag": "…", "serial": "…", "type": "…" },
            "employee": { "id": "…", "name": "…", "email": "…" },
            "allocation": { "id": "…", "assignedAt": "…", "expectedReturnAt": null } }
}
```

### OpenAPI

`src/lib/api/v1/schemas.ts` exports one object per operation `{ method, path, summary, permission, request?: JSONSchema, response: JSONSchema }`. Route handlers call `validate(op, body)` (Ajv, compiled once). `GET /api/v1/openapi.json` assembles `openapi: 3.1.0` from the same objects plus the `bearerAuth` security scheme. `technical-writer` renders the reference in `docs/customer/` from this document; the three recipes (JSM sync, allocation from ticket, nightly export) run in QA against a disposable instance (PRD-011).

## Consequences

- One new dependency (`ajv`); failure prevented: schema/docs drift and hand-written validation gaps.
- Webhook latency ≤ 60 s plus retry; acceptable for ticket updates.
- Token rate limiting reuses an existing table; no new store.
- `scripts/worker-loop.mjs` and the `Dockerfile` change (FULL, bundled with ADR-005/007's Docker review per roadmap note).
- Session-cookie routes are untouched; `test:security` and `docker-smoke.mjs` continue to assert the same-origin 403 for cookie routes, and a new assertion checks that `/api/v1/assets` with a cookie and no bearer is rejected (401), proving the exemption cannot be abused by a browser.

## Interface contracts

Env (new): `API_RATE_LIMIT_PER_MINUTE` (default 600), `WEBHOOK_ALLOW_PRIVATE_TARGETS` (default `false`). Reuses `ASSETS_SECRETS_KEY` from ADR-003.

Migrations: `api-tokens.ts` (`api_tokens`, backfill from `reporting_tokens`, `api_idempotency_keys`), `webhooks.ts` (`webhook_endpoints`, `webhook_events`, `webhook_deliveries`). All additive; contract file unchanged.

Smokes: `scripts/api-v1-smoke.mjs` (disposable DB; token creation, permission matrix, idempotency replay, 429, problem details, cookie-without-bearer rejection), `scripts/webhook-smoke.mjs` (local HTTPS listener with self-signed cert; signature verification; retry after a 500; redeliver). Both added to `npm test`.

## Rollback

Revoke tokens or deactivate endpoints to stop traffic; previous image ignores the new tables. The proxy exemption is a single conditional that can be reverted independently.

## Gate and owner

Owner `backend-data-engineer`; ADR `saas-architect`. Gate: `security-compliance-engineer` on tokens, proxy exemption, SSRF rules and secret storage; `qa-engineer` runs both smokes and the three documented recipes against a disposable instance; `technical-writer` publishes the reference.
