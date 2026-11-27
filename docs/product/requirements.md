# Requirements (PRD)

Author: `product-strategist`. Date: 2026-11-17. Inputs: `docs/research/2026-11-17-competitive-landscape.md` ("Research §n", sources "[n]"), `docs/CODEMAP.md`, `AGENTS.md`, bounded greps of `src/` (cited per item). Personas are defined in `positioning.md` (P1 IT Operations Manager, P2 CISO / Security Lead, P3 Finance Controller, P4 Procurement / Legal / Privacy, E Employee). Priorities: **P0** = Now (closes the first paying customers), **P1** = Next, **P2** = Later. Routes and owners follow `AGENTS.md`; auth, permissions, secrets, tenancy, billing, backups, Docker/deploy are FULL.

Rules applied: every requirement names a persona and evidence; no requirement invents data; acceptance tests run only against a disposable database created by the test (`AGENTS.md` first priority). Criteria are written so `ux-designer`, `saas-architect`, engineers and `qa-engineer` can act without asking; they do not prescribe UI or architecture.

Current-state facts referenced by several items (`CONFIRMED` 2026-11-17 greps): `grep -rli "scim|saml|totp|webauthn" src` → no hits; `grep -rli "openapi|swagger" src scripts` → no hits; `grep -rli depreciat src` → no hits; `scripts/backup.mjs` keeps 48 hourly / 30 daily snapshots with SHA-256 checksums and no encryption; Sydney/AUD defaults appear in 12 files under `src/lib` and `src/components`; `src/lib/reporting/reporting-auth.ts` already issues per-company hashed bearer tokens (`reporting_tokens`); roles in `src/lib/auth/permissions.ts`: `company_admin`, `lead`, `engineer`, `read_only`, `auditor`, `it_team`, `financial`.

## A. Identity and access (P0)

### PRD-001 SAML 2.0 single sign-on
- Persona: P2 (approver), P1 (user). Priority: P0. Route: FULL. Owner: `backend-data-engineer`; ADR by `saas-architect`; gate by `security-compliance-engineer`.
- Story: As a CISO whose identity provider is not Entra (or whose policy mandates SAML), I want users to sign in through our IdP so that no password lives in the asset system.
- Acceptance criteria:
  1. Given a company administrator has uploaded IdP metadata (entity ID, SSO URL, signing certificate) in Administration, when a user chooses "Sign in with your organisation", then they are redirected to the IdP and, on a valid signed assertion, land on the existing post-login flow (welcome video preference honoured — `CONFIRMED` CODEMAP "Sign-in welcome video").
  2. Assertions are validated for signature, audience, `NotBefore`/`NotOnOrAfter`, and `InResponseTo`; a replayed assertion is rejected and written to the auth `audit_logs` (`CONFIRMED` table exists, Research §1).
  3. Users are matched by email claim to existing `company_admin`/other role accounts within the same company; unmatched users are rejected unless SCIM (PRD-003) or just-in-time creation with a default role of `read_only` is enabled by the administrator. Example: `jane@example.org` asserted for company A never resolves to an account in company B.
  4. The existing `MICROSOFT_REQUIRE_SSO` behaviour generalises to "require SSO" for any configured provider; local password login is then hidden except for break-glass (PRD-005).
  5. Regression: `npm run test:microsoft`, `test:authorization`, `test:security` pass; new smoke uses an in-memory or `mkdtemp` database and a mocked IdP.
- Traceability: Research §4 row "SSO: SAML / generic OIDC" MISSING; §7 item 1; Snipe-IT offers SAML [28]; JSM charges Guard for SSO [10].

### PRD-002 Generic OpenID Connect provider
- Persona: P2, P1. Priority: P0. Route: FULL. Owner: `backend-data-engineer`.
- Story: As an IT manager using Okta, Google Workspace, Keycloak or ADFS via OIDC, I want to configure issuer, client ID and secret so that SSO works without SAML.
- Acceptance criteria:
  1. Given issuer URL, client ID and client secret are configured, when a user signs in, then discovery (`/.well-known/openid-configuration`) is used, `state` and `nonce` are verified, and ID-token signature, `iss`, `aud`, `exp` are validated (same guarantees the Entra flow gives today — `CONFIRMED` `src/lib/auth/microsoft-auth.ts`, Research §1).
  2. Entra remains the default provider for Microsoft tenants; the generic provider reuses the same callback flow rather than a second implementation (Ponytail: reuse).
  3. Secrets are held in environment or encrypted settings and never logged or exported (AGENTS.md secrets rule).
- Traceability: Research §7 item 1; §4 "SSO: SAML / generic OIDC".

### PRD-003 SCIM 2.0 user provisioning
- Persona: P2, P1. Priority: P0. Route: FULL. Owner: `backend-data-engineer`.
- Story: As an IT manager, I want joiners, role changes and leavers in Entra/Okta to create, update and deactivate application users automatically so that access reviews pass and leavers lose access the same hour.
- Acceptance criteria:
  1. `/scim/v2/Users` and `/scim/v2/Groups` support create, read, patch (`active=false`), filter by `userName` and `externalId`; bearer token is per company, stored hashed (same pattern as `reporting_tokens` — `CONFIRMED` `reporting-auth.ts`).
  2. Group-to-role mapping is configurable (example: IdP group "AssetAdmins" → `company_admin`; "Auditors" → `auditor`); a user in no mapped group gets `read_only` or is left inactive, per administrator choice.
  3. Deactivation ends active sessions within 5 minutes and is recorded in the audit log with actor "SCIM".
  4. Users are never deleted by SCIM; only deactivated (data-preservation rule).
  5. Entra provisioning connector passes Microsoft's SCIM validator (`ASSUMED` tool availability; `qa-engineer` to confirm).
- Traceability: Research §7 item 1; §4 row "SCIM provisioning" MISSING; JSM Guard Standard includes SCIM [10]; Freshservice SCIM gated (`UNVERIFIED` [45]).

### PRD-004 Multi-factor authentication for local accounts
- Persona: P2. Priority: P0. Route: FULL. Owner: `backend-data-engineer` (server), `frontend-engineer` (enrolment UI), `ux-designer` (criteria for enrolment and recovery screens).
- Story: As a CISO, I want every local (password) account to require TOTP so that a leaked password alone cannot reach the asset register.
- Acceptance criteria:
  1. Enrolment via RFC 6238 TOTP with a QR code and manual key; 10 single-use recovery codes shown once and stored hashed.
  2. Administrator policy: "Require MFA for all local accounts" with a grace period (default 7 days) after which un-enrolled users are forced to enrol at next login. Example: policy enabled on 1 March → on 8 March, user without MFA sees enrolment, not the dashboard.
  3. Login rate limiting applies to the TOTP step; failed codes are audited.
  4. Accessible authentication: the enrolment and challenge screens meet WCAG 2.2 "Accessible Authentication (Minimum)" (no cognitive-function test beyond entering the code) (`CONFIRMED` WCAG 2.2 criteria [44c]).
  5. Passkeys/WebAuthn are P1 (PRD-006), not required for P0.
- Traceability: Research §7 item 2; §4 row "MFA for local accounts" MISSING; Snipe-IT TOTP [28]; Freshservice 2FA [5].

### PRD-005 Break-glass administrator
- Persona: P2. Priority: P0. Route: FULL. Owner: `backend-data-engineer`; `security-compliance-engineer` gate.
- Story: As a CISO who enforces SSO, I want one documented emergency local administrator per instance so that an IdP outage does not lock us out.
- Acceptance criteria:
  1. When "require SSO" is on, exactly one designated local account (MFA mandatory, no grace) can still use the password form reached by an explicit path, and every such login sends a notification to the configured IT support address (`CONFIRMED` `companies.it_support_email`, CODEMAP Handovers) and writes an audit entry.
  2. The bootstrap administrator created by `src/instrumentation.ts` in production (`CONFIRMED` AGENTS.md) is that account by default.
- Traceability: Research §7 item 2 ("break-glass admin").

### PRD-006 Passkeys (WebAuthn) for local accounts
- Persona: P2. Priority: P1. Route: FULL. Owner: `backend-data-engineer`.
- Story: As a security lead, I want phishing-resistant sign-in for the few local accounts that remain.
- Acceptance: registration and assertion per WebAuthn Level 2; at least one TOTP or recovery path remains; audited.
- Traceability: Research §7 item 2 ("TOTP/passkey").

## B. API and integration (P0)

### PRD-010 Published REST API with per-company tokens
- Persona: P1 (integrates with the service desk), P2 (controls tokens). Priority: P0. Route: FULL for token issuance and permission mapping; STANDARD for read/write endpoints. Owner: `backend-data-engineer`; ADR by `saas-architect`.
- Story: As an IT manager, I want a documented, versioned API so that our service desk (JSM, Freshservice, ServiceDesk Plus) and scripts can read and update assets, employees and allocations without a browser session.
- Acceptance criteria:
  1. `/api/v1/` exposes assets, employees, allocations (assign/return), repairs, stocktakes (read), handovers (read, resend), locations, and audit events; every call carries a company-scoped bearer token and the same `requirePermission` checks as the UI (`CONFIRMED` pattern, Research §1; AGENTS.md security rule).
  2. Tokens: created by `company_admin` with a name, a role (permission set reused from `permissionsByRole`), optional expiry; shown once; stored hashed; revocable; last-used timestamp visible. Example: token "jsm-sync" with role `it_team` cannot read repair cost because `it_team` lacks `view_asset_financials` only if that is the role's matrix — behaviour follows the existing matrix exactly.
  3. Writes are idempotent by `Idempotency-Key` header for 24 hours; validation errors return RFC 9457 problem details with field names.
  4. Rate limit per token (default 600 requests/minute, configurable; Snipe-IT tiers 120–unlimited [26] as the market reference).
  5. Mutating calls from tokens are exempt from the same-origin cookie check only on `/api/v1/*` and never on the session routes; CSP and headers in `src/proxy.ts` are unchanged (`CONFIRMED` `src/proxy.ts`).
  6. Backward compatibility: existing UI JSON routes are not removed; the Power BI endpoint keeps working.
- Traceability: Research §7 item 4; Gartner inclusion criterion "published API" [41]; §4 row "Public documented REST API" MISSING; Snipe-IT API shape [29].

### PRD-011 OpenAPI document and API reference
- Persona: P1. Priority: P0. Route: STANDARD. Owner: `backend-data-engineer` (generation), `technical-writer` (reference in `docs/customer/`).
- Acceptance: `GET /api/v1/openapi.json` is served from the same source that validates requests, so it cannot drift; the customer docs include authentication, pagination, error format, and three worked recipes (sync assets to JSM, create an allocation from a ticket, nightly export).
- Traceability: Research §7 item 4; Snipe-IT Swagger [29]; §4 row MISSING.

### PRD-012 Outbound webhooks
- Persona: P1. Priority: P0 (minimum events) / P1 (full catalogue). Route: STANDARD. Owner: `backend-data-engineer`.
- Story: As an IT manager, I want the asset system to notify our service desk when an asset is assigned, returned, decommissioned, a handover is confirmed, or a leaver has unreturned devices, so that tickets update without polling.
- Acceptance criteria:
  1. Administrator registers an HTTPS endpoint and a secret; deliveries are signed (HMAC-SHA256 over body with timestamp) and retried with backoff for 24 hours; a delivery log shows status and lets an admin redeliver.
  2. P0 events: `asset.assigned`, `asset.returned`, `asset.decommissioned`, `handover.confirmed`, `offboarding.unreturned_devices`. Delivery runs through the existing notification worker (`CONFIRMED` `scripts/notification-worker.mjs`, CODEMAP), not a new service.
  3. Payloads never include repair cost or finance fields unless the webhook is created with a finance-capable role.
- Traceability: Research §7 item 4 ("webhooks"); §7 "Explicitly not recommended now" (integrate with tickets instead of building a desk).

## C. Data protection and residency (P0)

### PRD-020 Encrypted backups
- Persona: P2, P4. Priority: P0. Route: FULL. Owner: `backend-data-engineer`; ADR by `saas-architect`; gate by `security-compliance-engineer`.
- Story: As a CISO, I want every backup snapshot encrypted with a key we control (Sovereign) or a per-customer key (hosted), so that a lost backup volume is not a data breach.
- Acceptance criteria:
  1. `scripts/backup.mjs` output (`hourly/`, `daily/`, `manual/`, `latest.sqlite`, help-resources sidecars — `CONFIRMED` script constants and CODEMAP "Help & resources") is encrypted at rest with authenticated encryption (AES-256-GCM or equivalent) and a per-instance data key wrapped by a key that is never stored beside the backups.
  2. `scripts/restore.mjs` and the Administration restore flow (`CONFIRMED` `src/lib/database/database-restore.ts`) decrypt transparently; checksum and schema-version checks continue to run (`CONFIRMED` Research §1).
  3. Key rotation re-wraps data keys without re-encrypting history; a restore test from a rotated key is part of `npm run test:backup` using a `mkdtemp` database.
  4. Sovereign: the customer supplies and holds the wrapping key; the vendor cannot decrypt.
  5. Existing unencrypted snapshots are never deleted by the change; they age out through the existing 48/30 retention.
- Traceability: Research §7 item 5; §4 row "Encrypted backups" MISSING; questionnaire items on DR and encryption [44f][44g].

### PRD-021 Region-pinned storage and restore evidence
- Persona: P4, P2. Priority: P0. Route: FULL. Owner: `saas-architect` (runbook, ADR), `security-compliance-engineer` (evidence), `technical-writer` (customer statement).
- Story: As a privacy officer, I want a written statement of exactly where the instance, its backups and its logs reside, and proof that restore works, so that I can sign the DPA and answer APP/GDPR transfer questions.
- Acceptance criteria:
  1. Each hosted instance records its region in configuration and shows it read-only in Administration; backups and logs are stored only in that region (`ASSUMED` cloud provider mechanics; `saas-architect` to confirm).
  2. A restore test is performed per instance at onboarding and at least annually; the evidence (date, snapshot id, duration, outcome) is retained and can be given to the customer on request.
  3. The sub-processor list names each hosting region and provider.
- Traceability: Research §5 (residency vs sovereignty [44j]; competitor residency baseline [7][11][24]); §7 item 5.

## D. Instance settings and branding (P0)

### PRD-030 Instance locale: time zone, currency, date format
- Persona: P1, P3. Priority: P0. Route: STANDARD. Owner: `backend-data-engineer` (settings, fallbacks), `frontend-engineer` (formatting), `code-reviewer`, `qa-engineer`.
- Story: As an IT manager in Frankfurt, I want dates in my time zone and EUR as the default currency so that reports and alerts are correct without workarounds.
- Acceptance criteria:
  1. Organisation settings hold `timeZone` (IANA), `defaultCurrency` (ISO 4217) and `dateFormat`; defaults are taken from environment at first boot and editable by `company_admin`.
  2. Every current use of `Australia/Sydney`, `sydneyDate` and the `AUD` fallback (`CONFIRMED` 12 files: `src/lib/assets/asset-management.ts`, `asset-specs.ts`, `desktop-register.ts`, `import-templates.ts`, `src/lib/dashboard/metric-dictionary.ts`, `src/lib/finance/financial-intelligence.ts`, `financial-schema.ts`, `it-finance.ts`, `src/components/assets/assets-page.tsx`, `src/components/dashboard/dashboard-confidence.tsx`, `executive-home.tsx`, `warranty-summary.ts`) reads the setting instead; a repair without a stored currency falls back to the asset's purchase currency, then the instance default (today "then AUD" — `CONFIRMED` CODEMAP Stocktakes/repairs).
  3. Stored historical values are not rewritten; only display and new-record defaults change (data rule). Example: a repair saved in 2025 with no currency on an AUD instance still reads as AUD after the instance default is changed to EUR, because the asset's purchase currency or the historical fallback is recorded at migration time.
  4. The notification worker computes overdue/warranty dates in the instance time zone (`CONFIRMED` worker alerts, CODEMAP Handovers).
  5. Regression: `test:it-finance`, `test:operations`, `test:home-ui`, `node scripts/executive-overview-smoke.mjs`.
- Traceability: Research §1 "Region assumptions in code"; §7 item 5 ("removal of Sydney/AUD defaults").

### PRD-031 Instance branding and domain
- Persona: P4 (procurement expects "our application"), P1. Priority: P0. Route: STANDARD (FULL for nginx/TLS domain changes). Owner: `frontend-engineer`, `saas-architect` (domain/TLS), `ux-designer` (theme token criteria).
- Story: As an IT manager, I want our name, logo, colours and domain on the application so that employees trust the handover emails and links.
- Acceptance criteria:
  1. Name, logo (PNG/SVG, size-limited, validated like help uploads — `CONFIRMED` upload validation pattern, CODEMAP Help & resources), accent colours and support contact are set in Organisation settings; email templates, public handover page, PWA manifest and the Windows client title use them.
  2. Theme values flow through the tokens in `src/app/brand-design.css` only (`CONFIRMED` AGENTS.md UI rule); contrast is checked against WCAG 2.2 AA when an administrator picks colours, with a warning and safe fallback.
  3. Custom domain per instance with managed TLS (`ASSUMED` ACME automation in `assets-https`; `saas-architect` to confirm).
  4. No default string, image or email in the build names a vendor or former customer (`CONFIRMED` requirement in AGENTS.md; `qa-engineer` runs a repo-wide grep as the check).
- Traceability: AGENTS.md "Product direction"; Research §4 row "White-label branding" PARTIAL.

### PRD-032 Configuration-only identifiers
- Persona: P2. Priority: P0. Route: FAST. Owner: `backend-data-engineer`, `code-reviewer`.
- Acceptance: a static check (script in `scripts/`) fails the build if `src/` contains hardcoded hostnames, IP addresses, tenant IDs, mailboxes or package IDs outside `.env.docker.example` documentation (`CONFIRMED` AGENTS.md "Repository hygiene"). Example: a literal `*.onmicrosoft.com` tenant string in `src/lib/microsoft/` fails the check.
- Traceability: AGENTS.md; Research §1 (defaults baked into code).

### PRD-033 Managed-asset count for billing
- Persona: P4 (procurement/billing), vendor operations. Priority: P0. Route: FAST. Owner: `backend-data-engineer`.
- Acceptance: Administration shows "Managed assets: N (excludes decommissioned)" and the same number is available on `/api/v1/instance` to a token with `view_asset_management`; the count is computed, never stored or edited; the definition matches `pricing-packaging.md` §1.
- Traceability: `pricing-packaging.md` §6; Research §6 observation 1.

## E. Compliance evidence (P0, documentation and process)

### PRD-040 Data processing agreement and sub-processor list
- Persona: P4. Priority: P0. Route: n/a (documents). Owner: `security-compliance-engineer` (content), `technical-writer` (customer docs). Legal review by the user's counsel (`ASSUMED` available).
- Acceptance: a standard DPA covering each GDPR Art. 28(3) element (documented instructions, confidentiality, Art. 32 security, sub-processor conditions, data-subject assistance, deletion/return, audit rights) (`CONFIRMED` [44a]); a sub-processor list naming hosting providers per region and the Microsoft Graph dependency; Australian Privacy Act / APP 8 cross-border wording verified by `security-compliance-engineer` (OAIC pages could not be fetched — `ASSUMED`, Research §5).
- Traceability: Research §2 row 4; §5; §7 item 3.

### PRD-041 Security overview and penetration test summary
- Persona: P2. Priority: P0. Owner: `security-compliance-engineer`.
- Acceptance: a customer-shareable security overview (architecture, encryption in transit/at rest, RBAC, audit, backup/DR, vulnerability management, incident response, data deletion on exit); an independent penetration test of the hosted instance with a summary letter and remediation status; a CAIQ-lite or SIG-lite answer set maintained alongside (`CONFIRMED` questionnaire items [44f][44g][44h]).
- Traceability: Research §7 item 3.

### PRD-042 Accessibility conformance (WCAG 2.2 AA) and VPAT/ACR
- Persona: P4 (requests VPAT), E (uses the public handover page). Priority: P0. Route: STANDARD for fixes. Owner: `ux-designer` (audit, criteria), `frontend-engineer` (fixes), `qa-engineer` (verification), `technical-writer` (ACR document).
- Acceptance criteria:
  1. An audit of login, dashboard, assets list and detail, allocation dialog, public handover page, stocktake photo batch, and administration against WCAG 2.2 AA, including the 2.2 additions (Focus Not Obscured, Target Size Minimum, Consistent Help, Redundant Entry, Accessible Authentication) (`CONFIRMED` [44c]).
  2. Findings fixed or documented as exceptions; an ACR using ITI VPAT 2.5Rev INT edition (`CONFIRMED` [44b]) is published in `docs/customer/`.
  3. Existing accessible-dialog, reduced-motion and `aria-live` work is retained (`CONFIRMED` `src/components/shared/accessible-dialog.tsx`, Research §1).
- Traceability: Research §4 row "VPAT" MISSING; §5 accessibility; AGENTS.md "WCAG 2.2 AA".

### PRD-043 SOC 2 Type I readiness
- Persona: P2, P4. Priority: P0 (readiness and Type I), P1 (Type II, PRD-090). Owner: `security-compliance-engineer`; user decides the auditor and budget.
- Acceptance: policies (access control, change management, backup/DR, incident response, vendor management, logging) written and adopted; control evidence collected from the hosted operations runbook (PRD-050); a Type I examination scheduled; an ISO 27001 scope statement drafted for later certification (PRD-100).
- Traceability: Research §7 item 3; §5 questionnaire expectations [44f][44g]; `roadmap.md` open decision 2.

## F. Hosted operations (P0)

### PRD-050 Per-customer provisioning, monitoring and DR runbook
- Persona: P2, P4 (SLA and DR evidence), vendor operations. Priority: P0. Route: FULL (Docker/deploy). Owner: `saas-architect` (ADR, runbook), `backend-data-engineer` (scripts), `security-compliance-engineer` (gate), `technical-writer` (customer-facing SLA).
- Story: As a CISO, I want written assurance that our instance is provisioned repeatably, monitored, patched and restorable within a stated time, so that I can accept the hosted tier.
- Acceptance criteria:
  1. A new instance is provisioned by a scripted, idempotent procedure that takes organisation name, administrator email, region and domain; no manual edits inside containers. Note: `docs/CODEMAP.md` and Research §1 cite `docker-compose.fresh.yml`, but on 2026-11-17 this repository holds only `docker-compose.yml`, `Dockerfile` and `Dockerfile.tls` (`CONFIRMED` directory listing); `saas-architect` decides whether to restore the portable Compose file or script provisioning from `docker-compose.yml`, and `docs/CODEMAP.md` must be corrected in that change.
  2. Health checks for `assets-web`, `assets-https`, `assets-backup`, `assets-notifications` (`CONFIRMED` `docker-compose.yml`, Research §1) are monitored with alerting to the vendor; backup success is alerted on failure.
  3. Stated RPO ≤ 1 hour (hourly backups exist — `CONFIRMED` `scripts/backup.mjs`) and RTO ≤ 8 hours for Professional (`PROPOSED`; `saas-architect` to validate with a timed restore).
  4. Security patch cadence and maintenance window are documented; customers are notified before upgrades.
  5. Customer exit: full data export (application export xlsx — `CONFIRMED` CODEMAP Reports) plus encrypted database snapshot handed over, then deletion with written confirmation within 30 days (`CONFIRMED` DPA deletion/return term [44a]).
- Traceability: Research §5 (DR evidence [44f]); §7 item 5; AGENTS.md "SLA-grade operability".

## G. Finance (P1)

### PRD-060 Straight-line depreciation
- Persona: P3. Priority: P1. Route: STANDARD (additive migration). Owner: `backend-data-engineer`, `frontend-engineer`; criteria from `ux-designer` for the finance screens.
- Story: As an asset accountant, I want book value per asset and per period so that the fixed-asset register reconciles to the ledger.
- Acceptance criteria:
  1. Per asset type a default useful life (months) and salvage percentage; per asset optional overrides; method straight-line (declining balance is P2).
  2. Book value at any date = cost − accumulated depreciation, computed, not stored; the Financials screen and `/api/v1/assets` expose current book value and the monthly charge; the xlsx export adds columns.
  3. Assets without purchase cost or date show "not available", never an invented value (AGENTS.md data rule).
  4. Example: cost 2,400, 36 months, 0% salvage, purchased 2026-01-15 → monthly charge 66.67; book value on 2027-01-15 = 1,600.
- Traceability: Research §4 row "Depreciation" MISSING; §7 item 6; ServiceNow/Ivanti model it [34c][36].

### PRD-061 Contracts, purchase orders and warranty renewals
- Persona: P3, P1. Priority: P1. Route: STANDARD. Owner: `backend-data-engineer`, `frontend-engineer`.
- Acceptance: a contract/PO record (vendor, reference, start/end, value, currency, linked assets); renewal alerts at 90/60/30 days through the existing `generateWarrantyNotifications` path (`CONFIRMED` `src/lib/operations/asset-operations.ts`) and the notification worker; vendor spend report includes contract value; optional procurement fields on assets remain optional (`CONFIRMED` CODEMAP "Asset procurement").
- Traceability: Research §4 row "Contracts / purchase orders" MISSING; §7 item 6; Freshservice Pro [3], ServiceDesk Plus Pro [23].

### PRD-062 Finance dataset for Power BI
- Persona: P3. Priority: P1. Route: STANDARD. Owner: `backend-data-engineer`, `technical-writer` (Power BI guide).
- Acceptance: the existing per-company bearer-token endpoint (`CONFIRMED` `reporting-auth.ts`) serves a documented finance dataset (TCO, repair spend by currency, budgets vs actual, depreciation once PRD-060 ships) with a sample Power BI template file that contains no data.
- Traceability: Research §7 item 9.

## H. Microsoft-native differentiators (P1)

### PRD-070 Intune drift report
- Persona: P1, P2. Priority: P1. Route: STANDARD. Owner: `backend-data-engineer`, `frontend-engineer`.
- Story: As an IT manager, I want to see Intune devices with no register record and register records with no Intune device, so that the register is the single source of truth.
- Acceptance criteria:
  1. Using existing reconciliation columns (`intune_device_id`, `intune_compliance_state`, `intune_primary_user`, `intune_last_sync_at` — `CONFIRMED` `src/lib/microsoft/microsoft-integration.ts`) and `microsoft_sync_runs`, a report lists: Intune-only devices (with enrol date and primary user), register-only devices of enrollable types, primary-user mismatches versus the current allocation, and devices not synced for more than N days.
  2. One-click "create register record from Intune device" pre-fills serial, model, OS; it never auto-creates records without a user action.
  3. Export to xlsx with the existing `export_asset_reports` permission.
- Traceability: Research §7 item 8; Intune gaps [37][37c]; Freshservice weekly refresh that never deletes [4].

### PRD-071 Entra leaver trigger for offboarding
- Persona: P1. Priority: P1. Route: STANDARD. Owner: `backend-data-engineer`.
- Story: As an IT manager, I want an Entra account being disabled or deleted to open an offboarding record with the employee's outstanding devices, so that leavers are never missed when HR email intake fails.
- Acceptance: directory sync (`CONFIRMED` `scripts/microsoft-sync.mjs`, CODEMAP workers) detects `accountEnabled=false` or deletion for a matched `asset_employees.entra_object_id`; an offboarding record is created if none exists, listing unreturned allocations; the existing unreturned-device alerts and Teams notice apply; nothing is deleted or reassigned automatically.
- Traceability: Research §2 ("stop chasing leavers for laptops" [42]); §7 item 7.

## I. Platform (P1)

### PRD-080 Service desk integration recipes
- Persona: P1. Priority: P1. Owner: `technical-writer` with `backend-data-engineer`.
- Acceptance: tested, documented recipes for Jira Service Management Assets, Freshservice and ServiceDesk Plus using PRD-010/012: asset lookup by serial from a ticket, allocation on ticket resolution, and nightly reconciliation; each recipe runs against a disposable instance in QA.
- Traceability: Research §7 "Explicitly not recommended now" (integrate, don't build ticketing); positioning decision 1.

### PRD-081 Audit log export for SIEM
- Persona: P2. Priority: P1. Route: STANDARD. Owner: `backend-data-engineer`.
- Acceptance: `asset_audit_logs` and auth `audit_logs` (`CONFIRMED` Research §1) are readable via `/api/v1/audit-events` with cursor pagination and time filters, and optionally pushed as JSON lines to a webhook (PRD-012); records are immutable and complete (no filtering by actor role beyond `view_asset_audit`).
- Traceability: questionnaire "audit-log samples" [44f]; Research §4 row "Audit trail".

### PRD-090 SOC 2 Type II report
- Persona: P2, P4. Priority: P1. Owner: `security-compliance-engineer`; auditor engaged by the user.
- Acceptance: observation period started within one month of the Type I report; report issued at the end of the period; bridge letters available between reports.
- Traceability: `roadmap.md` open decision 2; Research §5.

### PRD-091 Additional hosted region (US)
- Persona: P4. Priority: P1. Route: FULL. Owner: `saas-architect`.
- Acceptance: provisioning (PRD-050), backups (PRD-020/021), sub-processor list and DPA updated for the new region; a restore test performed there before the first customer.
- Traceability: `roadmap.md` open decision 3; competitor residency baseline [7][11].

### PRD-092 Sandbox instance
- Persona: P1. Priority: P1. Route: FULL (provisioning). Owner: `saas-architect`.
- Acceptance: a second instance per customer with configuration copied and no production records; customers load their own test data; no vendor-supplied sample data (AGENTS.md data rule).
- Traceability: `pricing-packaging.md` §4; Freshservice gates sandbox [1].

## J. Later (P2)

### PRD-100 ISO/IEC 27001 certification
- Persona: P2, P4. Owner: `security-compliance-engineer`. Acceptance: certificate with a scope statement covering the hosted service. Traceability: competitor attestations [6][18][24][35][36b].

### PRD-101 IRAP assessment and Australian sovereign hosting partner
- Persona: P4 (AU government). Route: FULL. Owner: `saas-architect`, `security-compliance-engineer`. Acceptance: IRAP assessment of the Sovereign dedicated-hosting offer on an IRAP-assessed provider; alignment statement against ISM and Essential Eight asset-inventory expectations (`CONFIRMED` [44d][44i][44j]). Traceability: Research §5.

### PRD-102 Jamf and Google Workspace reconciliation
- Persona: P1 (mixed estates). Route: STANDARD. Owner: `backend-data-engineer`. Acceptance: same reconciliation model as Intune (PRD-070) for Jamf Pro and Google endpoint management. Traceability: Research §7 "integrate instead (Intune today; Jamf/Google later)".

### PRD-103 Native barcode/QR scan page
- Persona: P1, E. Route: STANDARD. Owner: `frontend-engineer`. Acceptance: `/scan` resolves an asset by barcode using the camera; today `/scan` redirects to `/assets` with the handler parked (`CONFIRMED` CODEMAP Assets row). Traceability: Research §4 row "Barcode/QR labels and scan" (native scan deferred).

### PRD-104 Group reporting across instances
- Persona: P3 (group finance). Route: FULL (cross-instance data). Owner: `saas-architect`. Acceptance: read-only consolidated reporting across a customer's instances via tokens, without a shared database. Traceability: Enterprise tier, `pricing-packaging.md` §2.

### PRD-105 Declining-balance depreciation and disposal gain/loss
- Persona: P3. Route: STANDARD. Acceptance: additional method and disposal accounting on top of PRD-060. Traceability: ServiceNow model [34c].

## K. Non-goals (explicit)

`PROPOSED` from Research §7 "Explicitly not recommended now" and the positioning decision. Revisit only with new evidence of demand from paying customers.

1. ITSM ticketing or a service desk. Integrate via PRD-010/012/080 instead.
2. CMDB, service mapping or dependency mapping.
3. Network, agent-based or agentless discovery. Endpoint-management integrations (Intune now; Jamf/Google later) are the discovery substitute.
4. Software licence or SaaS spend management (through Later). Hardware stays the system of record; a licence module would compete with Freshservice Pro/Flexera on their ground [3][35].
5. Shared multi-tenant database. One database per customer stays the architecture (`CONFIRMED` AGENTS.md product direction; Snipe-IT norm [28]).
6. Native iOS/Android apps. The PWA and offline stocktake cover field use (`CONFIRMED` CODEMAP PWA row, `stocktake-offline.ts`).
7. Non-IT asset classes as a target market (furniture, vehicles, plant). The data model may hold them, but no persona or evidence supports building for them now (Hardcat/Asset Panda territory [30][38]).
8. RFID hardware or label printing hardware integrations.
9. Building an identity provider or password manager; the product consumes SSO.
10. Per-feature tier gating of SSO, SCIM, MFA, audit, API or regions (`pricing-packaging.md` §4).
11. Vendor-supplied demo or sample data in any customer instance, including sandboxes (AGENTS.md first priority).

## L. Traceability index

| Research item | Requirements |
| --- | --- |
| §7 must-have 1 SSO/SCIM | PRD-001, 002, 003, 005 |
| §7 must-have 2 MFA | PRD-004, 005, 006 |
| §7 must-have 3 compliance evidence | PRD-040, 041, 042, 043, 090, 100, 101 |
| §7 must-have 4 API | PRD-010, 011, 012, 080, 081 |
| §7 must-have 5 backups/regions | PRD-020, 021, 030, 050, 091 |
| §7 must-have 6 finance | PRD-060, 061, 062, 105 |
| §7 differentiators 7–11 | PRD-071 (7), PRD-070, 102 (8), PRD-062 (9), PRD-103 (10), `pricing-packaging.md` (11) |
| AGENTS.md product direction (own application, regions) | PRD-030, 031, 032, 033, 092, 104 |
