# ADR-006: Configuration layering, branding, custom domain and locale

- Status: PROPOSED
- Date: 2026-11-17. Author: `saas-architect`.
- Scope: PRD-030, PRD-031, PRD-032, PRD-033; roadmap items 6–7.
- Route: STANDARD (locale, branding), FULL (domain/TLS, Docker), FAST (PRD-032 check, PRD-033 count). Gate: `qa-engineer`, `code-reviewer`; `ux-designer` for theme-token criteria; `security-compliance-engineer` for the TLS/edge change.

## Context (`CONFIRMED`)

- Configuration today has three layers already: code defaults; environment (`.env.docker.example` lists every variable; 50 distinct `process.env.*` reads across `src/` and `scripts/`, 2026-11-17 grep); organisation settings on `companies` (`timezone` default `'Australia/Canberra'`, reminder settings, Microsoft flags, `it_support_email`) editable via `updateOrganisationSettings` (`src/lib/auth/auth-store.ts`) from `/admin/settings`; user preferences on `user_profiles` (`welcome_video_enabled`, avatar, etc.).
- Branding: `ASSETS_ORGANISATION_NAME` seeds `companies.name` once (`ensureBootstrapAdmin`); `src/components/shared/product-brand.tsx` renders `/logo.png` with text fallback "AM" and the name "Asset Management"; tokens live in `src/app/brand-design.css` (`--brand-*`, `--accent`, `--sidebar`, dark/light sets). The production CSP (`src/proxy.ts`) blocks inline `style=""` attributes (`style-src-attr 'none'`) but allows nonce'd `<style>` elements (`style-src 'self' 'nonce-…'`).
- Blob-per-company storage pattern exists: `company_welcome_videos(company_id pk, content blob ≤ 10 MB, updated_at)` served by `/api/settings/welcome-video` with validation and audit (CODEMAP "Sign-in welcome video"); upload validation helper `validateFormat` in `src/lib/help-resources/files.mjs`.
- Vendor/former-customer strings still present: `src/lib/email/mailer.ts` signs invitation and reset emails "Asset Management\nIGT"; `windows-installer/package.json` has `"name": "assethalo-desktop"`, `"productName": "AssetHalo"`; `ASSETHALO_ANDROID_CERT_SHA256` is read in `src/`. PRD-032's check must catch these.
- Locale: `Australia/Sydney`, `sydneyDate` and `AUD` fallbacks appear in 13 files (`src/components/assets/assets-page.tsx`, `dashboard/dashboard-confidence.tsx`, `dashboard/executive-home.tsx`, `dashboard/warranty-summary.ts`, `src/core/database/migrations/repair-currency.ts`, `src/lib/assets/asset-management.ts`, `asset-specs.ts`, `desktop-register.ts`, `import-templates.ts`, `src/lib/dashboard/metric-dictionary.ts`, `src/lib/finance/financial-intelligence.ts`, `financial-schema.ts`, `it-finance.ts`) — the PRD's 12 plus the repair-currency migration. The notification worker already formats digest time in `companies.timezone` (`generateWarrantyAlerts`).
- TLS/domain: `deploy/nginx.conf` (`server_name _`, cert files from `./tls/`), `deploy/nginx-local.conf` (localhost, cert from the `assets-tls` volume), `Dockerfile.tls` + `assets-tls-init` profile generate a self-signed cert. No ACME anywhere; `ASSETS_DOMAIN` and `ACME_EMAIL` are written by `scripts/setup-production.mjs` but unused (PRD-031 criterion 3 `ASSUMED` is therefore false today).
- Reference (accessed 2026-11-17): Caddy automatic HTTPS — ACME for public names, On-Demand TLS with an `ask` endpoint to restrict issuance, internal CA for localhost: https://caddyserver.com/docs/automatic-https.

## Options compared

### A. Where branding and locale settings live

| Criterion | 1. Env only (restart per change) | 2. `companies` columns + one blob table, seeded from env at first boot, edited in Organisation settings | 3. Separate settings service |
| --- | --- | --- | --- |
| Simplicity | Smallest, but PRD-030/031 require admin editing | Reuses `updateOrganisationSettings`, the welcome-video blob pattern and the audit path | New service |
| Isolation | Per instance | Per instance; travels with backups | — |
| Operability | Ops ticket per logo change | Self-service | — |

Decision: **2.** Layering becomes explicit: code default → env seed (first boot only, `ASSETS_DEFAULT_*`) → `companies` row (admin) → `user_profiles` (user). A tiny `src/lib/settings/instance-settings.ts` exposes `instanceSettings(companyId)` with that resolution and is the only place the 13 files call.

### B. Custom domain and TLS

| Criterion | 1. nginx + certbot sidecar per instance | 2. Caddy per instance (replaces nginx) | 3. Region edge: one Caddy per host with On-Demand TLS (`ask` → registry), instances have no proxy; self-host keeps today's nginx |
| --- | --- | --- | --- |
| Failure prevented | Expired certificates | Expired certificates | Expired certificates; also one public port per host instead of one per instance |
| Simplicity | Renew hook, reload, two containers | One container, zero scripts | One edge per host; self-host unchanged; instance Compose loses `assets-https` in the hosted profile |
| Isolation | Per instance | Per instance | Shared TLS terminator per host (standard for hosting), instance networks still separate |
| Self-hosting | Unchanged | Changes self-host deployment (FULL review of a working path) | Unchanged — same image and env contract |

Decision: **3.** Hosted: `assets-web` joins a per-host Docker network `edge`; Caddy routes `https://<ASSETS_DOMAIN>` → `<slug>-assets-web:3210` using On-Demand TLS whose `ask` endpoint is a 20-line static allow-list served from the registry (`customers/*.yaml` → `domains.txt` regenerated by `provision-instance.mjs`); ACME account email = `ACME_EMAIL`. Caddy replicates the two nginx body-size exceptions (`/api/settings/restore` 101 MB, `/api/help-resources/upload` 250 MB) and sets `X-Forwarded-Host/Proto/For` exactly as nginx does (the app trusts `x-forwarded-for` first value — `clientIp` in `auth-store.ts` — so the edge must overwrite it, as nginx does). Customer DNS: CNAME `assets.customer.example` → `<region>.ingress.<vendor-domain>`; the runbook includes the CAA/CNAME instructions. Self-host keeps nginx and its own certificate; a Caddy variant for self-host is a later convenience.

### C. Theme injection under CSP

Nonce'd `<style id="brand-overrides" nonce={nonce}>:root{--accent:…;--accent-strong:…;--sidebar:…}</style>` emitted by the root layout from `companies` values; only the tokens listed in `design/brand-rules.md` are overridable; the server validates hex colours and computes WCAG 2.2 AA contrast against `--surface`/`--bg` (relative-luminance formula, ~15 lines, no dependency), refusing or falling back with a warning (PRD-031 criterion 2).

## Decision

1. **Locale (PRD-030).** Columns on `companies`: `default_currency` (ISO 4217), `date_format` (`'dd/MM/yyyy' | 'MM/dd/yyyy' | 'yyyy-MM-dd'`), `locale` (BCP 47, used by `Intl`), keeping `timezone`. Migration `instance-locale.ts`: add columns; **for existing databases set `default_currency='AUD'` where null** so historical fallback meaning is preserved (PRD-030 criterion 3); for a fresh database the first-boot seed comes from `ASSETS_DEFAULT_TIMEZONE`, `ASSETS_DEFAULT_CURRENCY`, `ASSETS_DEFAULT_DATE_FORMAT`, `ASSETS_DEFAULT_LOCALE`; provisioning always sets them (ADR-002) and `setup-production.mjs` prompts for time zone and currency. When none is set on a fresh database the code defaults are `UTC`, `yyyy-MM-dd`, `en` and **no currency** (money shows "currency not set" until an administrator chooses one — honest empty state rather than a vendor-region guess; open decision 5 in `overview.md`). Formatting goes through `Intl.DateTimeFormat`/`Intl.NumberFormat` with the resolved settings; `sydneyDate` becomes `instanceDate(settings)`. The worker computes overdue/warranty dates in `companies.timezone` (already partly true). Stored values are never rewritten.
2. **Branding (PRD-031).** Columns on `companies`: `brand_display_name` (defaults to `name`), `brand_accent`, `brand_accent_strong`, `brand_sidebar`, `support_url`; table `company_brand_assets(company_id, kind check in ('logo','favicon'), content blob, content_type, updated_at, primary key(company_id, kind))` ≤ 1 MB, PNG/SVG validated (SVG sanitised to a static image: reject scripts/foreignObject/external refs). Served at `/api/settings/brand/{logo,favicon}` with ETag; `product-brand.tsx` points at it with the existing text fallback; email templates, the public handover page, `manifest.webmanifest` (generated route reading the same settings) and the Windows client title (reads `/api/v1/instance` `organisationName`) use the display name and logo. Migration `brand-assets.ts`.
3. **Configuration-only identifiers (PRD-032).** `scripts/check-identifiers.mjs` (added to `npm run lint`'s sibling `npm run check:identifiers` and the `prebuild` hook): fails on hostnames (`*.onmicrosoft.com`, `*.sharepoint.com`, any FQDN not in an allow-list of standards URLs), IPv4 literals other than loopback/private examples, GUIDs, mailbox addresses, Android package IDs and the known legacy brand strings (`AssetHalo`, `assethalo`, and the former customer's name, held in the checker's deny-list) in `src/`, `scripts/`, `public/`, `windows-installer/` excluding `node_modules`, `public/vendor`, `.next*`. Phase 0 cleans `mailer.ts` and renames the installer product via config (`productName` from a build-time env).
4. **Managed-asset count (PRD-033).** `managedAssetCount(companyId)` in `src/lib/assets/asset-metrics.ts` (new small module, not `asset-management.ts`) = `count(*) from assets where company_id=? and status not in ('Decommissioned','Disposed')`; shown in Administration and on `/api/v1/instance` (ADR-004). Computed, never stored.

## Consequences

- 13 files change mechanically (locale); done before the accessibility audit (roadmap note).
- One new edge component per hosted host (Caddy); failure prevented: certificate expiry and per-instance public ports. Self-host unchanged.
- CSP stays strict; theme values are validated server-side; no inline attributes.
- Brand assets are in the SQLite file, so backups and exports carry them; size capped at 1 MB each.

## Interface contracts

Env (new, first-boot seeds only): `ASSETS_DEFAULT_TIMEZONE`, `ASSETS_DEFAULT_CURRENCY`, `ASSETS_DEFAULT_DATE_FORMAT`, `ASSETS_DEFAULT_LOCALE`; consumed now: `ASSETS_DOMAIN`, `ACME_EMAIL` (edge). Build-time: `DESKTOP_PRODUCT_NAME` for the Windows client.

API: `GET/POST /api/settings/branding` (`manage_company_users`), `GET /api/settings/brand/logo|favicon` (authenticated; public handover page gets the logo through its existing token route), `GET /api/v1/instance` fields `organisationName`, `region`, `managedAssets`.

Migrations: `instance-locale.ts`, `brand-assets.ts` (both additive, idempotent; contract file unchanged).

Edge contract (hosted): Caddy `ask` endpoint `GET http://registry-ask/allow?domain=<name>` → 200 if listed; headers `X-Forwarded-Host`, `X-Forwarded-Proto: https`, `X-Forwarded-For: <client>` overwritten; per-path body limits as in `deploy/nginx.conf`.

## Rollback

Settings columns are additive; the previous image ignores them and keeps AUD/Sydney behaviour. Branding falls back to `/logo.png` and default tokens when rows are empty. Edge rollback: an instance can be given back its `assets-https` nginx service and a host port at any time (the self-host Compose path).

## Gate and owner

Owners: `backend-data-engineer` (settings, migrations, count), `frontend-engineer` (formatting, branding UI, theme injection), `saas-architect` (edge/domain runbook). Gate: `qa-engineer` (`test:it-finance`, `test:operations`, `test:home-ui`, `node scripts/executive-overview-smoke.mjs`, repo-wide identifier check), `ux-designer` (token criteria and contrast rule), `security-compliance-engineer` (edge/TLS, SVG handling).
