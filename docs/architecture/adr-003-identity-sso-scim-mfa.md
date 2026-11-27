# ADR-003: Identity — SAML, generic OIDC, Entra, SCIM, MFA, break-glass

- Status: PROPOSED
- Date: 2026-11-17. Author: `saas-architect`.
- Scope: PRD-001, PRD-002, PRD-003, PRD-004, PRD-005 (PRD-006 passkeys noted as the upgrade path); roadmap items 1–3 and the sequencing note "one ADR for provider abstraction, token storage and session lifecycle".
- Route: FULL. Gate: `security-compliance-engineer`. Implementers: `backend-data-engineer`, `frontend-engineer` (MFA screens, criteria from `ux-designer`).

## Context (`CONFIRMED`)

- Local auth: `src/lib/auth/auth-store.ts` — bcrypt passwords, `sessions` (hashed token, expiry, IP, UA), `audit_logs`, `login_attempts` (per-key rate limiting, 15-minute window; also reused for public endpoints by `allowPublicRequest`), `email_verifications`, `password_resets`. `getSessionUser` requires `users.status='active'` on every request, so deactivating a user ends access immediately.
- Entra SSO: `src/lib/auth/microsoft-auth.ts` uses `@azure/msal-node` `ConfidentialClientApplication` with authority `https://login.microsoftonline.com/${MICROSOFT_TENANT_ID}`, PKCE, `state` and `nonce` kept in an HMAC-sealed cookie (`sealLoginState`/`openLoginState`, 10-minute life, key `AUTH_SECRET`), scopes `openid profile email`, and maps app roles `Asset.Admin … Asset.Financial` to the seven `UserRole`s (exactly one role required). `loginWithEntra` rejects `tid !== MICROSOFT_TENANT_ID`, resolves the company by `MICROSOFT_COMPANY_SLUG`, matches by `(company_id, entra_object_id)` or email, upserts the user with `auth_provider='entra'`, and drops sessions on role change.
- "Require SSO": `login` denies local login when `MICROSOFT_REQUIRE_SSO==='true'` unless the email equals `ASSETS_BREAK_GLASS_EMAIL` (an env variable that `.env.docker.example` lists as required).
- Bootstrap admin: `ensureBootstrapAdmin` creates the first `company_admin` from env when `users` is empty; `src/instrumentation.ts` calls it in production.
- Token pattern to reuse: `src/lib/reporting/reporting-auth.ts` — table `reporting_tokens(company_id primary key, token_hash unique)`, SHA-256 of the bearer, join to `companies` with `status='active'`. One token per company, no name, expiry, or last-used.
- Roles and permissions: `src/lib/auth/permissions.ts` `permissionsByRole`, `requirePermission(request, permission)`.
- Welcome flow: every successful login checks `user_profiles.welcome_video_enabled` (CODEMAP "Sign-in welcome video"); SSO callbacks must keep returning `{ token, firstLogin, welcomeVideoEnabled, redirectTo }`.
- No SAML, SCIM, TOTP or WebAuthn code exists (grep 2026-11-17, matches `requirements.md` current-state facts).
- Dependencies installed: `@azure/msal-node`, `bcryptjs`, `better-sqlite3`, `nodemailer` (`package.json`). No `openid-client`, `jose`, SAML or TOTP library.

External references (accessed 2026-11-17):

- Entra multi-tenant conversion and issuer validation: https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant ("validate that the `issuer` property in the published metadata matches the `iss` claim … in addition to the usual check that the `iss` claim contains the tenant ID (`tid`)"; use `/organizations` when personal accounts are not supported).
- Entra admin consent endpoint: https://learn.microsoft.com/en-us/entra/identity-platform/v2-admin-consent (`https://login.microsoftonline.com/{tenant}/v2.0/adminconsent?client_id&scope&redirect_uri&state`; response carries `admin_consent=True&tenant=<guid>`; warning: never authenticate or authorise with the `tenant` query value).
- Entra SCIM requirements: https://learn.microsoft.com/en-us/entra/identity/app-provisioning/use-scim-to-provision-users-and-groups (`/Users`, `/Groups`, filter on `userName` and `externalId`, groups on `displayName`, `excludedAttributes=members`, PATCH with case-insensitive `op` values `Add/Replace/Remove`, soft delete via `active=false`, single bearer token, `ListResponse` for every filter query, 409 on duplicate create). Validator: https://scimvalidator.microsoft.com/ (https://learn.microsoft.com/en-us/entra/identity/app-provisioning/scim-validator-tutorial — "Soft deletes (disables) aren't yet supported" by the validator; resolves PRD-003 criterion 5's `ASSUMED`: the tool exists and is free).
- SCIM protocol: RFC 7644 https://www.rfc-editor.org/rfc/rfc7644 (discovery `/ServiceProviderConfig`, `/ResourceTypes`, `/Schemas`; filter grammar; atomic PATCH; error schema `urn:ietf:params:scim:api:messages:2.0:Error` with `status` and `scimType`).
- SAML library: `@node-saml/node-saml` https://github.com/node-saml/node-saml (MIT; signed responses and assertions required by default; `validateInResponseTo: "always"` with a cache provider; audience check; `NotBefore`/`NotOnOrAfter` with `acceptedClockSkewMs`).
- OIDC library: `openid-client` https://github.com/panva/openid-client (MIT; OpenID Certified Basic RP; discovery; PKCE; Node ≥ 20).
- TOTP: RFC 6238 https://www.rfc-editor.org/rfc/rfc6238 (HMAC-based; implementable with `node:crypto` only).

## Options compared

### A. Provider abstraction and where configuration lives

| Criterion | 1. Env-only per provider (`OIDC_*`, `SAML_*` like `MICROSOFT_*`) | 2. DB table `auth_providers` for non-secret config; secrets encrypted in the same row | 3. External vault/IdP broker (Keycloak, Authentik) in front of the app |
| --- | --- | --- | --- |
| Simplicity | Smallest code; but PRD-001 requires admin upload of IdP metadata in Administration | One table, one encrypt helper (`node:crypto` AES-256-GCM, key from env) | A whole new service to host, patch and back up per customer |
| Isolation | Per-instance env is already per-customer (ADR-001) | Same; secret key never leaves env, ciphertext travels in backups (ADR-005 encrypts those) | Broker holds all identities |
| Operability | Every IdP change is an ops ticket and container restart | Customer admin self-serves; vendor never handles the IdP secret | Two admin consoles |
| Compliance | Fine | Fine; audit entry on every change | Adds a sub-processor if hosted by vendor |

Decision: **2**, with 1 kept for Entra (unchanged env contract) and as the Sovereign override: if `OIDC_ISSUER`/`OIDC_CLIENT_ID`/`OIDC_CLIENT_SECRET` are set in env they seed the row at boot and the UI shows them read-only (one code path writes the table; the UI reads it).

### B. Microsoft app registration: customer-owned single-tenant vs vendor multi-tenant

| Criterion | 1. Customer creates app registrations in their own tenant (today's model) | 2. Vendor publishes one multi-tenant app; admin-consent flow per customer |
| --- | --- | --- |
| Code change | None; `tid` pinning already exists | New: `/organizations` authority, issuer-vs-`tid` validation, consent callback, tenant allow-list per instance |
| Isolation | Credentials unique per customer; compromise of one instance exposes one tenant | One client secret/certificate is valid for every consenting tenant; it must be present in every instance's env |
| Onboarding friction | Customer IT creates 1–3 registrations (SSO, directory/Intune read, mailbox) following `docs/customer/` guide | One click by a Global Administrator |
| Compliance | Matches "their own Microsoft 365 tenant" and Sovereign expectations; the security review already recommends separate registrations and least privilege (`docs/microsoft-integration-security.md` §4) | Vendor-controlled identity surface across customers; harder questionnaire answer |

Decision: **1 for Enterprise 1.0**; 2 is designed below and deferred to Next (open decision 2 in `overview.md`). A multi-tenant SSO-only registration (no Graph application permissions) would be acceptable because `openid profile email` needs no admin consent, but it still shares one secret across customers.

### C. Token store for SCIM, API, reporting

Generalise `reporting_tokens` into one `api_tokens` table (ADR-004 defines it). SCIM tokens are `kind='scim'`. Rationale: the roadmap sequencing note asks for one store; the hash/compare code is identical.

### D. MFA factor and secrets

TOTP per RFC 6238 implemented with `node:crypto` (HMAC-SHA1, 30 s step, 6 digits, ±1 step window) — roughly 20 lines, no dependency; QR rendering needs one small dependency (`qrcode`, SVG output rendered inline with the CSP nonce) or the manual key only. Passkeys (PRD-006) are the Next upgrade path with `@simplewebauthn/server`; the `user_mfa` table is designed to hold both factor kinds.

## Decision

1. **Provider model.** New module `src/lib/auth/providers.ts` with a single `AuthProvider` type `{ id, companyId, kind: 'entra'|'oidc'|'saml', displayName, enabled, config, createdAt, updatedAt, version }` persisted in `auth_providers`; secrets in `secret_enc` (AES-256-GCM, key = HKDF(`ASSETS_SECRETS_KEY`, info `auth-provider`)). `kind='entra'` is a virtual row built from env so Entra keeps working with zero migration. The login page lists enabled providers; "Sign in with your organisation" starts `/api/auth/<kind>/start`. Each kind shares the existing sealed-cookie state (`sealLoginState`), the existing user matching and upsert (`loginWithEntra` is renamed in place to `loginWithProvider(input, request)` with `provider: kind` and the same return shape so the welcome flow is untouched), and the same `audit_logs` actions (`assets_sso_login_success`, `assets_sso_login_denied`).
2. **Generic OIDC (PRD-002)** via `openid-client`: discovery, PKCE, `state`, `nonce`, ID-token `iss/aud/exp/signature` validation. Claims mapping: email claim (configurable, default `email` then `preferred_username`), name, and role from a configurable claim (`roles`/`groups`) through the same group-to-role mapping table used by SCIM (below). Entra stays on `msal-node` (no rewrite); the two paths share everything after the token exchange.
3. **SAML 2.0 (PRD-001)** via `@node-saml/node-saml`: SP metadata served at `/api/auth/saml/metadata`; IdP metadata (entity ID, SSO URL, signing certificate) stored in `auth_providers.config`; `validateInResponseTo: "always"` with a cache provider backed by a small `saml_requests(id, company_id, created_at, expires_at)` table (one instance, one process — no shared cache needed); audience = SP entity ID; clock skew 60 s; replay rejections audited. Just-in-time creation is off by default; when on, default role `read_only`. Matching is by email within the single company only.
4. **Require SSO (PRD-001 criterion 4)**: `AUTH_REQUIRE_SSO=true` generalises `MICROSOFT_REQUIRE_SSO` (the old variable remains an alias; either true means required). The local form is hidden except at `/login/emergency`.
5. **SCIM 2.0 (PRD-003)** at `/scim/v2/{ServiceProviderConfig,ResourceTypes,Schemas,Users,Groups}` as route handlers under `src/app/scim/v2/…` (outside `/api/`, so `src/proxy.ts`'s cookie same-origin check does not apply; these routes never read cookies). Auth: `Authorization: Bearer` → `api_tokens` row with `kind='scim'`. Users map to `users` (`userName`→`email`, `externalId`→`users.scim_external_id`, `active`→`status`, names), never deleted (`DELETE /Users/{id}` returns 204 after setting `status='deactivated'`, matching the data-preservation rule; documented deviation from hard delete). Groups map to `scim_groups(id, company_id, external_id, display_name)` and `scim_group_members`; role resolution: the user's role = highest-privilege role among mapped groups (`role_mappings(company_id, provider_group, role)`), else the administrator's choice `read_only` or `inactive`. Deactivation writes `audit_logs` with `actor_user_id='scim'` and takes effect on the next request (`getSessionUser`), satisfying "within 5 minutes".
6. **MFA (PRD-004)**: tables `user_mfa(user_id pk, kind 'totp', secret_enc, enrolled_at, last_step)` and `user_recovery_codes(id, user_id, code_hash, used_at)`. Login becomes two steps for enrolled local users: password → sealed `mfa-pending` cookie (same `sealLoginState` helper, 5 minutes) → `/login/mfa` → code → session. Policy on `companies`: `mfa_required_local` (0/1), `mfa_grace_until` (ISO date). Failed codes go through `login_attempts` with scope `mfa:<userId>`. SSO users are not prompted (their IdP enforces MFA; PRD-004 scopes to local accounts).
7. **Break-glass (PRD-005)**: `ASSETS_BREAK_GLASS_EMAIL` stays the designation; the account must have `user_mfa` enrolled before `AUTH_REQUIRE_SSO` can be switched on (validated at boot: refuse to start with a clear error if required-SSO is on and the break-glass user lacks MFA — fail closed). Every emergency login sends mail to `companies.it_support_email` via `sendOperationalEmail` and writes `assets_break_glass_login`. The bootstrap administrator is the default break-glass account; provisioning (ADR-002) sets `ASSETS_BREAK_GLASS_EMAIL=ASSETS_ADMIN_EMAIL`.

## Consequences

- Two new dependencies (`openid-client`, `@node-saml/node-saml`), one optional (`qrcode`). Each prevents a hand-rolled cryptographic validator — the failure prevented is an assertion/ID-token validation bug.
- `src/proxy.ts` gains one rule (ADR-004): skip the cookie same-origin check for `/scim/v2/` and `/api/v1/` only when `Authorization: Bearer` is present; everything else is unchanged.
- The welcome-video flow, `audit_logs`, `login_attempts` and the session table are reused, not duplicated.
- Secrets at rest in SQLite are ciphertext under `ASSETS_SECRETS_KEY`; losing that key disables SSO/SCIM/webhooks until re-entered (documented in the runbook; the key lives in the vault beside `AUTH_SECRET`).
- Backup/restore contract unchanged: all new tables are additive; `schema-v11-contract.json` is not modified; restoring an older backup simply recreates empty tables at next start (`src/instrumentation.ts`).

## Interface contracts

Env (new): `ASSETS_SECRETS_KEY` (base64, 32 bytes; required in production once any provider/webhook secret is stored; generated by `setup-production.mjs`), `AUTH_REQUIRE_SSO` (alias of `MICROSOFT_REQUIRE_SSO`), optional seeds `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `SAML_IDP_METADATA_URL`.

Routes: `GET/POST /api/auth/oidc/start|callback`, `GET /api/auth/saml/metadata`, `GET /api/auth/saml/start`, `POST /api/auth/saml/acs`, `POST /api/auth/mfa/{enrol,verify,recovery}`, `GET/POST /api/settings/auth-providers` (`manage_company_users`), `GET/POST /api/settings/role-mappings`, `/scim/v2/*` as above, `/login/emergency`, `/login/mfa`.

SCIM error body: `{ "schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"], "status": "409", "scimType": "uniqueness", "detail": "…" }`.

Migrations (idempotent modules in `src/core/database/migrations/`, called from `src/instrumentation.ts`): `auth-providers.ts` (`auth_providers`, `role_mappings`, `saml_requests`), `user-mfa.ts` (`user_mfa`, `user_recovery_codes`, `companies.mfa_required_local`, `companies.mfa_grace_until`), `scim.ts` (`users.scim_external_id`, `scim_groups`, `scim_group_members`). Token table comes from ADR-004 (`api-tokens.ts`).

Smokes (disposable `mkdtemp` databases, mocked IdPs): `scripts/sso-oidc-smoke.mjs`, `scripts/sso-saml-smoke.mjs`, `scripts/scim-smoke.mjs`, `scripts/mfa-smoke.mjs`; existing `test:microsoft`, `test:authorization`, `test:security` must pass unchanged.

## Rollback

Feature flags are the rows: disable a provider (`enabled=0`) or set `AUTH_REQUIRE_SSO=false` to return to today's behaviour. Revoking a SCIM token stops provisioning without data loss. Tables remain (additive); the previous image ignores them.

## Gate and owner

Owner `backend-data-engineer`. Gate: `security-compliance-engineer` reviews assertion validation settings, secret encryption, break-glass fail-closed boot check, and the proxy exemption; `qa-engineer` runs the Microsoft SCIM validator against a disposable instance and records the result; `ux-designer` signs the MFA screens against WCAG 2.2 Accessible Authentication.
