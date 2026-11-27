# Competitive landscape: enterprise hardware asset management (2026-11-17)

Author: `market-researcher`. Scope: hardware/IT asset management (HAM/ITAM) for organisations buying a hosted, private-instance product with optional self-hosting, Microsoft 365-centric, with Australia, EU and US buyers in view.
Evidence labels: `CONFIRMED` (file path or source URL), `PROPOSED` (my recommendation), `ASSUMED` (unverified). All web sources were accessed on 2026-11-17; numbered references are in section 8. Pages that returned 403/404/timeouts are named so the gap is visible; nothing below is invented to fill those gaps.

## Executive summary

1. The product today is a credible mid-market HAM system: register, assignments, employee-confirmed handovers, stocktakes with photos, repairs, onboarding/offboarding, IT finance, Intune/Entra reconciliation, RBAC and an asset audit log (`CONFIRMED`, section 1).
2. Buyers in this segment mostly pick between an ITSM suite add-on (Freshservice, Jira Service Management, ServiceDesk Plus) and a discovery-first or low-cost register (Lansweeper, Snipe-IT); pure enterprise ITAM (ServiceNow, Flexera, Ivanti) is quote-only and sold on platform, not on HAM alone [1][14][17][22][26][34][35][36].
3. Price anchors: per-agent ITSM ($19–$99 agent/month Freshservice; ~$21.50–$55.28 JSM third-party reported) plus asset packs ($125/month per 500 asset units Freshservice); per-asset (ManageEngine US$955/yr for 250 assets to US$11,995/yr for 10,000); flat hosting (Snipe-IT $399.99–$7,500/yr) [1][2][14][22][26].
4. Procurement gates that currently block an enterprise sale: no SAML/SCIM, no MFA for local accounts, no published API/OpenAPI, unencrypted backups, no SOC 2/ISO 27001 evidence, no VPAT, and Sydney/AUD defaults baked into code (`CONFIRMED`, section 4).
5. Gartner's February 2026 HAM Market Guide screens vendors on a published API, discovery, endpoint-management integration and external reporting; the product meets one of four today (Intune integration) [41].
6. Genuine differentiators to keep: employee-confirmed handovers and leaver device recovery, finance intelligence (budgets, TCO, repair currency), photo-evidenced offline stocktakes, and a private instance per customer at asset-based pricing.
7. Market is growing 6–8% CAGR; cloud is ~63% of spend; Asia-Pacific is the fastest-growing region; Australian government buyers additionally expect IRAP/ISM alignment and onshore data [40][44].
8. Recommendation: ship the "must-have-to-sell" pack (SSO/SCIM, MFA, API, encrypted backups, regional defaults, compliance evidence) before any new feature work; then sharpen the three differentiators.

## 1. Product baseline (what we are comparing against)

All items `CONFIRMED` from the repository unless noted.

| Capability | Evidence |
| --- | --- |
| Screens: overview, assets, employees, allocations, dispatch, activity, stocktakes, repairs, handovers, notifications, onboarding, offboarding, financials, admin, m365-users, reports, help-resources, profile, welcome, public privacy/support/data-request | `docs/CODEMAP.md` Screens table; `src/app/(pages)/` directory listing |
| Authentication: local email/password with reset/verify flows; Microsoft Entra SSO using OIDC scopes `openid profile email`; optional `MICROSOFT_REQUIRE_SSO` | `src/lib/auth/auth-store.ts`, `src/lib/auth/microsoft-auth.ts` (scopes at lines 72, 88), `.env.docker.example` |
| No SAML, no SCIM, no OpenID generic provider, no MFA/TOTP for local accounts | grep of `src/` for `scim|saml|openid|oidc` hits only `microsoft-auth.ts`; grep of `src/lib/auth` for `mfa|totp|two.?factor|2fa|passkey|webauthn` returns 0 |
| RBAC: seven fixed roles (`company_admin`, `lead`, `engineer`, `read_only`, `auditor`, `it_team`, `financial`) mapped to a permission matrix; `requirePermission` enforced at API routes | `src/lib/auth/permissions.ts` (`permissionsByRole`, `requirePermission`) |
| Company scoping on queries; one SQLite database per instance | `src/app/api/assets/route.ts` (`company_id`/`requirePermission`), `src/lib/database/assets-db.ts`, `src/lib/database/db-path.ts` |
| Audit: `asset_audit_logs` (actor, action, entity, previous/new values, reason) scoped by company; auth `audit_logs`; immutability trigger on decommission records; immutable `asset_handover_events` | `src/lib/assets/asset-management.ts` (lines 462–477), `src/lib/auth/auth-store.ts` line 34, `src/core/database/migrations/handover-requests.ts` |
| Intune read-only reconciliation (device id, compliance state, OS, primary user, last sync); Entra directory sync; M365 user pages showing managed devices; Teams workflow webhook; Graph mail and SMTP delivery | `src/lib/microsoft/microsoft-integration.ts` (lines 20–31, 75), `src/lib/microsoft/m365-users.ts`, `.env.docker.example` (`MICROSOFT_TEAMS_WORKFLOW_URL`, `SMTP_*`) |
| Onboarding/offboarding workflows with mailbox intake; grouped handovers with employee-only confirmation link; overdue temporary device alerts; dispatch packing slips | `docs/CODEMAP.md` rows Onboarding, Offboarding, Handovers, Dispatch |
| Stocktakes with photo batches and offline support; uppercase serial/barcode normalisation; device label check | `src/lib/operations/stocktake-photos.ts`, `stocktake-offline.ts`; CODEMAP "Serial and barcode casing"; `scripts/device-label-smoke.mjs` |
| Repairs with per-repair currency; IT finance budgets; per-asset TCO; vendor spend | CODEMAP Stocktakes/repairs and IT finance rows; `src/lib/finance/` |
| No depreciation, software licence, contract or purchase-order management | grep of `src/` for `depreciat` returns 0; grep of `src/lib` for `licen[cs]e|contract|software` hits only employment-type strings |
| Reporting: xlsx overview export; report builder; application export; Power BI bearer-token endpoint per company | CODEMAP Reports row; `src/lib/reporting/reporting-auth.ts` (lines 8–32) |
| No public/documented API or OpenAPI; UI routes are session-cookie JSON endpoints | grep of `src/` for `openapi|swagger` returns 0 |
| Backups: hourly/daily retention (48/30), SHA-256 checksum, schema version check; not encrypted | `scripts/backup.mjs` lines 8–11, 57–60; grep for `encrypt|cipher|gpg` returns 0 in that file |
| Deployment: Docker Compose (`assets-web`, `assets-https` nginx TLS, `assets-backup`, `assets-notifications`); fresh-install Compose; Windows Electron client; PWA | `docker-compose.yml`, `docker-compose.fresh.yml`, `windows-installer/`, `public/sw.js` |
| Security headers: nonce CSP, same-origin check on mutating `/api` calls | `src/proxy.ts` |
| Accessibility work exists (focus-trapped dialog, reduced-motion handling, `aria-live`) but no audit report or VPAT in the repo | `src/components/shared/accessible-dialog.tsx`; grep hits in 14 files; `docs/` contains no accessibility conformance document |
| Region assumptions in code: Sydney dates, AUD fallback currency | CODEMAP Home dashboard (`sydneyDate`), repair currency fallback "then AUD"; grep of `src/lib` for `Australia/Sydney|sydneyDate|AUD` hits 10 files |
| Configurable organisation name; brand tokens | `.env.docker.example` (`ASSETS_ORGANISATION_NAME`), `src/app/brand-design.css`, `src/components/shared/product-brand.tsx` |
| Help & resources module with uploads, PDF viewer, feedback; welcome video | CODEMAP Help & resources row |

## 2. Buyer personas and jobs-to-be-done

Derived from analyst summaries, review-site data and community threads (sources cited per item). Quotes are kept short; where a page could not be fetched the statement is limited to what the search index returned.

| Persona | Jobs-to-be-done | Evidence / signal |
| --- | --- | --- |
| IT manager / sysadmin (50–2,000 devices) | Know who has what, without manual data entry; reconcile the register with Intune/MDM automatically; stop chasing leavers for laptops; export to Excel for audits | r/sysadmin Feb 2025 thread explicitly seeks alternatives to Snipe-IT and a reply cites "the limitations of non-automated asset management (IE Snipe)" [42]; Freshservice Intune app only refreshes existing devices weekly and never deletes removed devices [4]; Intune refreshes hardware inventory every 7 days and has no purchase, warranty or cost fields [37] |
| CIO / CISO | Reduce risk from untracked hardware; evidence for audits; SSO/MFA enforcement; data residency; vendor security attestations | Gartner positions HAM as "an increasing executive priority" and judges tools on being a "trusted single source of truth" [41]; typical questionnaire asks for SOC 2 Type II/ISO 27001, DPA, pen test, DR evidence [44f][44g] |
| Finance / asset accountant | Budget vs actual, TCO, repair spend, depreciation, warranty renewals, vendor spend | ServiceNow HAM models GL account, cost centre, depreciation (effective date, salvage, residual) and warranty end [34c]; Ivanti markets "Track cost, depreciation and spend trends" [36] |
| Procurement / legal | Standard DPA, sub-processor list, accessibility conformance (VPAT/ACR), onshore hosting, exit/data return | GDPR Art. 28(3) mandates processor contract terms including deletion/return and audit rights [44a]; ITI VPAT 2.5Rev (April 2025) with Section 508, EN 301 549, WCAG and INT editions [44b]; Australian Government procurement anchors on PSPF 2024, ISM, Essential Eight and IRAP, with cyber model clauses published 17 March 2025 [44d] |
| Employee (end user) | Confirm what they received, return devices at exit, self-serve help content | Product already has employee-only confirmation links and the Help & resources module (`CONFIRMED`, section 1); no competitor in the top four exposes an employee confirmation flow natively in the sources reviewed (`UNVERIFIED` for ServiceNow mobile) |

Switching triggers seen repeatedly: (a) price restructuring and minimum asset tiers (Lansweeper's 2,000-asset Starter minimum; a community thread titled "Unannounced Lansweeper price quadrupling" exists but redirected to the support portal when fetched) [17][20]; (b) "missing/limited features" is the most-cited con for Freshservice on G2 (83 and 56 mentions respectively) [9]; (c) lack of automation in free tools [42]; (d) ITSM-bundled asset modules that force buying agents to get asset tracking (ServiceDesk Plus assets only in Professional/Enterprise editions) [23].

## 3. Competitor profiles

Format per vendor: segment; pricing model and public prices; deployment; SSO/SCIM; audit; API; Microsoft integrations; compliance claims; weaknesses from reviews. "Not stated" means the fetched page did not say it.

### 3.1 ServiceNow Hardware Asset Management (HAM)
- Segment: large enterprise, sold on the Now Platform with ITSM/ITAM packages. `CONFIRMED` capability from a ServiceNow community article (2020): lifecycle state/substate, stockrooms and stock rules, GL account/cost centre, depreciation, disposal certificates, contracts and warranty end [34c]. Mobile stockroom picking in Mobile Agent (Paris release notes) [34d].
- Pricing: no list price; quote-only. Third-party estimates only ($70–$150 per fulfiller/month; implementation from ~$40k) [34a][34b] — `UNVERIFIED`, treat as planning ranges. The product page returned 403 at access time.
- Deployment: SaaS; ServiceNow Protected Platform (Azure) for Australian PROTECTED workloads; "all data—including backups and logs—remains on Australian soil" per ServiceNow architect blog [34e]; 2017 ASD/IRAP assessment covered Sydney and Brisbane data centres [34f].
- SSO/SCIM/API: platform-level, `ASSUMED` present (not fetched).
- Reviews: Gartner Peer Insights ServiceNow SAM 4.3/5; cited dislike "cost is on the higher side compared to lighter tools" [34g].
- Weakness for our segment: cost and implementation effort; buying HAM means buying the platform.

### 3.2 Freshservice (Freshworks) incl. Device42 / ITAM on-premises
- Segment: SMB to mid-enterprise ITSM with ITAM add-on.
- Pricing `CONFIRMED` [1]: Starter $19, Growth $49, Pro $99 per agent/month billed annually; Enterprise custom. Asset Units "can be purchased in packs of 500"; "Pricing starts at $125/mo per 500 Asset Units" [2]. Unit weights: server/VM/network 4 AU; desktop/mobile 1 AU; physical non-IP asset 1/25 AU; mainframe 400 AU [2][3]. Audit logs and sandbox are Enterprise-only [1]. ITAM Growth excludes contracts/POs and SAM; Pro adds them; Enterprise adds service/dependency mapping [3].
- Device42: `device42.com/pricing` now 301-redirects to "Freshservice ITAM On-premises by Freshworks", which is quote-only [8]. Listing sites show historical $20/$36 per device/year — `UNVERIFIED` [33].
- Deployment: SaaS with data centres in US, EU, India, Australia (choose at signup); Middle East appears in the 2025 sub-processor list [7].
- SSO/SCIM: not on the pricing page; a third-party provisioning vendor claims SCIM is gated to Pro — `UNVERIFIED` [45].
- Intune: marketplace app (techaffinity, Freshworks-verified); daily option syncs only new devices, "Existing devices will still be updated once a week"; devices removed in Intune are not deleted [4].
- Compliance `CONFIRMED` [6]: SOC 1/2 Type 2, SOC 3, ISO/IEC 27001:2022, ISO 27701:2019, CSA STAR L1, TX-RAMP, Cyber Essentials Plus, DPF. Security page lists 2FA and role-based access [5].
- Reviews: G2 4.6/5 (1,315 reviews); top cons "Missing Features (83)" and "Limited Features (56)" [9].
- Weakness: asset depth tied to agent seats plus AU packs; hardware asset inventory score "Not enough data" on G2 [9].

### 3.3 Jira Service Management Assets (Atlassian)
- Segment: Atlassian shops; Assets is bundled in the Service Collection ("Jira Service Management, Customer Service Management, and Assets") [15].
- Pricing: Atlassian's pricing page could not be extracted (navigation only) [15]. Third-party guides citing the Atlassian page as of 20 Oct 2026 list Standard $21.50 and Premium $55.28 per agent/month, Enterprise by quote — `UNVERIFIED` [14]. Assets object allowance: Atlassian licensing page shows Standard 5,000 objects per organisation; Premium/Enterprise figures conflict across language versions (1,000 vs 50,000; Enterprise 500,000) — `UNVERIFIED` [12]. Extra objects via usage pack or object pack, not on Free [13].
- Identity: Atlassian Guard Standard $4.35 user/month adds SSO enforcement, SCIM provisioning, API token controls and organisation audit log; Premium $8.55 [10].
- Data residency `CONFIRMED` [11]: Australia (Sydney), EU (Frankfurt/Dublin), Germany, USA, Singapore for Standard/Premium/Enterprise; user account information is out of scope.
- Intune/Entra: no native connector found; several Marketplace apps (Assets Importer for Entra ID/Intune, Intune Connect for JSM Assets, OnLink) [16].
- Compliance: Atlassian compliance resource page lists programmes generically; specific certificates sit behind the resource library (not extracted) [46].
- Weakness: object caps and per-agent licensing; asset depth depends on schema design and add-ons.

### 3.4 Lansweeper
- Segment: discovery-first inventory for mixed estates; mid-market to enterprise.
- Pricing: the pricing page returned 403; the search index of lansweeper.com shows Starter "includes 2,000 assets" at "From 245 / 299 / 270 per month, billed annually" (three currency columns, labels not captured), Pro 2,000–9,000 assets "From 449 / 528 / 474", Enterprise 10,000+ by quote [17]. Free plan: 100 licensed assets [17b]. Treat exact figures as `UNVERIFIED` until the live page is read.
- Deployment: cloud site plus on-prem scanning server; product pages state a choice of US or EU hosting (search snippet, page not fetched) [18].
- SSO: Starter includes SSO per Software Advice listing — `UNVERIFIED` [17c].
- Intune: native cloud discovery action for Microsoft Intune (tenant ID, app ID, Key Vault URI) [19].
- Compliance (vendor trust page, via search index): SOC 2 Type 2, ISO/IEC 27001:2022, CSA STAR L1, TX-RAMP, GDPR, NIS2, VPAT [18].
- Reviews: G2 4.4/5 (67 reviews); hardware inventory 9.6 [21]. Price-rise sentiment: community thread "Unannounced Lansweeper price quadrupling" (content not retrievable) [20].
- Weakness: 2,000-asset minimum; discovery-centric, lighter on assignment/handover workflow.

### 3.5 ManageEngine AssetExplorer / ServiceDesk Plus
- Segment: SMB to mid-enterprise; strong in APAC; on-prem and cloud.
- AssetExplorer pricing `CONFIRMED` [22]: "You pay for the number of IT assets you manage." 250 assets $115/month, $1,245/year list, US$955 billed annually; 1,000 assets US$2,995/yr; 5,000 US$9,595/yr; 10,000 US$11,995/yr; add-on 1,000 assets US$1,195 (10k pack only).
- ServiceDesk Plus `CONFIRMED` [23]: on-prem from US$13 (Standard), US$27 (Professional), US$67 (Enterprise) per technician/month; "IT assets are only applicable to the Professional and Enterprise editions"; cloud Professional from $645/yr for 2 technicians and 250 assets; CMDB add-on US$1,195/yr on Professional.
- Deployment and residency `CONFIRMED` [24]: Sydney (primary) and Melbourne (secondary) data centres with SOC 1/2 Type II, ISO 27001, PCI DSS; which products run there is not stated on that page.
- Intune/Entra: ServiceDesk Plus pulls assets from Intune and runs actions (restart, sync, wipe, retire); periodic Entra user sync; Entra sign-in [25]. AssetExplorer-specific Intune docs not found.
- SSO/SCIM/API: `UNVERIFIED` from fetched pages.
- Weakness: asset tracking is an edition upgrade in ServiceDesk Plus; AssetExplorer feature-by-edition not published on the pricing page [22].

### 3.6 Snipe-IT (Grokability)
- Segment: SMB and budget-conscious IT; open source.
- Pricing `CONFIRMED` [26]: self-hosted free; Basic Hosting $39.99/month or $399.99/year; Small Business $99.99/$999.99; Dedicated $249.99/$2,499.99; Medium Dedicated $5k/yr; Large $7.5k/yr. API rate limits 120/240/unlimited per minute by tier. Support: Basic $449.99/yr, Enterprise $4,999.99/yr; both include "security questionnaires" help [27].
- Security `CONFIRMED` [28]: "Optional SSO/SAML login", TOTP 2FA, AES-256 encrypted fields, bcrypt, "No multi-tenancy. Each customer has their own database", "Customers are hosted in a data center in their own region"; no SOC 2/ISO claims.
- API: JSON REST API with Swagger/OpenAPI spec [29].
- Reviews: G2 4.6/5 (25 reviews), hardware inventory 9.9; cons "Inadequate Reporting" [9][21]. Community: sought "alternatives to Snipe-IT" for lack of automation [42].
- Weakness: manual/import-driven; reporting; integrations.

### 3.7 Asset Panda
- Segment: SMB/mid-market, cross-industry asset tracking, mobile-first.
- Pricing: quote-only on the vendor page ("custom quote based on exactly what you need"), 7-day trial after quote [30]. Third-party: Starter ~$3,000/yr, Business+ $7,200–$7,500/yr, Enterprise custom; Vendr median $3,347/yr — `UNVERIFIED` [32].
- Security `CONFIRMED` [31]: SOC 2 Type II (Feb 2023), HIPAA (May 2026), AWS KMS encryption; no ISO 27001, no SSO mention.
- Reviews: Capterra 4.6 (1,364 reviews); G2 4.2 (42); cons: convoluted interface, learning curve, limited integrations, custom-quote pricing [32].

### 3.8 Device42 (Freshworks)
- Now sold as "Freshservice ITAM On-premises"; quote-only; same ITAM capabilities as the cloud version, standalone or with Freshservice [8]. Historical per-device pricing on listing sites is `UNVERIFIED` [33]. Segment: data-centre/infra discovery and DCIM rather than end-user hardware.

### 3.9 Flexera One ITAM
- Segment: large enterprise SAM/HAM/FinOps. `CONFIRMED` [35]: "Discover all your hardware and software assets", "200+ third-party integrations", feeds ServiceNow; "SOC 2 Type 2, ISO 27001, and CSA STAR certifications"; "dedicated hosting regions across North America, Europe, and APAC"; on-premises option. Pricing not stated; Vendr-derived median ~$13k/yr for Flexera One bundles — `UNVERIFIED` [35b]. Gartner PI Flexera One ITAM 4.4 (73 ratings) [35c].

### 3.10 Ivanti Neurons for ITAM
- Segment: enterprise/public sector, sold with ITSM/ESM. `CONFIRMED` [36]: "Track every asset from acquisition to retirement", "Track cost, depreciation and spend trends", procurement/POs/contracts in the complete tier; pricing via "ITSM Pricing and Packaging" (no figures). Compliance `CONFIRMED` [36b]: ISO/IEC 27001:2013, SOC 2 Type II, HIPAA, FedRAMP; Neurons for MDM IRAP-assessed against PROTECTED controls (Dec 2025). A Neurons security whitepaper lists Australia East (Sydney) hosting — search snippet, `UNVERIFIED` [36c]. Microsoft Marketplace listing shows "$4.20/user/year" with unclear SKU — do not rely on it [36d]. Gartner PI 4.3 (171 ratings) [36e].

### 3.11 Microsoft Intune native inventory
- `CONFIRMED` [37]: device details are read-only inventory (serial, manufacturer, model, OS, storage, TPM, compliance, encrypted, last check-in, enrolled date); "Hardware and software inventory refreshes in the Intune service every seven days"; editable properties are device name, ownership, primary user, notes, scope tags. No purchase date, warranty, cost, location or custodian fields. Autopilot devices show registration time as enrolled date.
- Pricing `CONFIRMED` [37b]: Plan 1 $8/user/month standalone; Plan 2 $4 add-on; Suite $10; Plan 1 included in M365 E3/E5 and EMS E3/E5.
- Weakness: not an asset register (no finance, non-enrolled peripherals, assignments, history); a Microsoft representative said warranty expiration "will not be in our initial release" of device inventory (Oct 2024 Q&A) [37c]. This is the product's strongest integration wedge.

### 3.12 Regional challengers
- Hardcat (Australia, est. 1986): enterprise asset management (Lebosi) for government, defence, healthcare; IT equipment, barcode/RFID, mobility modules; no pricing or compliance statements on the site [38]; Software Advice AU lists "starting at A$5,000 per year" — `UNVERIFIED` [38b].
- Motadata ServiceOps (India; SAARC/SEA/ME focus): ITSM with asset management; subscription tiered by assets or users; on-prem, SaaS and MSP deployment; a buyer review notes asset-management depth "behind dedicated ITAM alternatives" [39]. Infraon Infinity lists ITAM at $49 for 250 assets/month on G2 — `UNVERIFIED` [39b].

## 4. Capability gap table

Top four comparators chosen by segment overlap with the target buyer (mid-market, Microsoft-centric, Australia/EU/US): Freshservice, Jira Service Management Assets, Lansweeper, ManageEngine (ServiceDesk Plus + AssetExplorer). Cells: `CONFIRMED` (cite), `PARTIAL`, `MISSING`, `UNVERIFIED`.

| Capability | This product | Freshservice | JSM Assets | Lansweeper | ManageEngine |
| --- | --- | --- | --- | --- | --- |
| Hardware register and lifecycle (create, assign, return, decommission, immutable history) | CONFIRMED `asset-management.ts`, decommission trigger | CONFIRMED lifecycle "procurement through retirement" [47] | CONFIRMED (schema-driven objects) [12] | PARTIAL (inventory-first) [17] | CONFIRMED [22][23] |
| Employee-confirmed handover with public link, manager/IT copies | CONFIRMED CODEMAP Handovers | UNVERIFIED | MISSING in sources | MISSING in sources | UNVERIFIED |
| Joiner/leaver workflows with mailbox intake and device recovery alerts | CONFIRMED CODEMAP Onboarding/Offboarding | PARTIAL (ITSM workflows) [3] | PARTIAL (workflows via JSM) | MISSING | PARTIAL (ITSM) |
| Stocktake with photo evidence and offline mode | CONFIRMED `stocktake-photos.ts`, `stocktake-offline.ts` | UNVERIFIED | MISSING in sources | MISSING (discovery replaces) | UNVERIFIED |
| Barcode/QR labels and scan | CONFIRMED (uppercase barcode; label smoke); native scan page deferred (CODEMAP Assets) | UNVERIFIED | UNVERIFIED | MISSING | UNVERIFIED |
| Repairs with cost/currency | CONFIRMED CODEMAP repairs | UNVERIFIED | UNVERIFIED | MISSING | UNVERIFIED |
| Budgets, TCO, vendor spend | CONFIRMED `src/lib/finance` | PARTIAL (contracts/POs in Pro) [3] | MISSING in sources | MISSING | PARTIAL (purchase/contract mgmt in Pro edition) [23] |
| Depreciation | MISSING (grep 0) | UNVERIFIED | MISSING in sources | MISSING | UNVERIFIED |
| Contracts / purchase orders / warranty renewals | MISSING (warranty dates only, optional) | CONFIRMED Pro+ [3] | PARTIAL (objects) | PARTIAL (lifecycle/EOL insights in Pro) [17c] | CONFIRMED Pro+ [23] |
| Software licence / SaaS management | MISSING | CONFIRMED Pro+ (SAM, SaaS discovery) [3] | PARTIAL | PARTIAL | CONFIRMED (Pro edition) [23] |
| Network/agent discovery | MISSING | CONFIRMED "Agentless and Agent-based Discovery" [2] | MISSING natively (apps) [16] | CONFIRMED core [17][19] | CONFIRMED (scan) [22] |
| Intune/Entra integration | CONFIRMED read-only reconciliation + directory sync (`microsoft-integration.ts`) | CONFIRMED marketplace app, weekly refresh [4] | PARTIAL via Marketplace apps [16] | CONFIRMED native discovery action [19] | CONFIRMED SDP Intune pull + actions [25] |
| Teams / email notifications | CONFIRMED Teams workflow URL, Graph/SMTP | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| ITSM ticketing / CMDB | MISSING (by design) | CONFIRMED | CONFIRMED | PARTIAL (ticket enrichment) [17c] | CONFIRMED |
| SSO: Microsoft Entra OIDC | CONFIRMED `microsoft-auth.ts` | CONFIRMED (SSO listed) [45] | CONFIRMED via Guard [10] | PARTIAL (Starter SSO per listing) [17c] | CONFIRMED Entra sign-in [25] |
| SSO: SAML / generic OIDC | MISSING | UNVERIFIED | CONFIRMED Guard [10] | UNVERIFIED | UNVERIFIED |
| SCIM provisioning | MISSING | UNVERIFIED (Pro per third party) [45] | CONFIRMED Guard Standard [10] | UNVERIFIED | UNVERIFIED |
| MFA for local accounts | MISSING (grep 0) | CONFIRMED 2FA [5] | CONFIRMED (Atlassian account) | UNVERIFIED | UNVERIFIED |
| RBAC | CONFIRMED 7 fixed roles | CONFIRMED | CONFIRMED | CONFIRMED | CONFIRMED |
| Audit trail | CONFIRMED `asset_audit_logs` + immutable events | PARTIAL (admin audit logs Enterprise only) [1] | CONFIRMED org audit log with Guard [10] | UNVERIFIED | UNVERIFIED |
| Public documented REST API / OpenAPI / webhooks | MISSING (Power BI token only) | CONFIRMED (API in all plans per vendor) UNVERIFIED detail | CONFIRMED (Jira/Assets REST API) | CONFIRMED (API in Pro per listing) [17c] | CONFIRMED (SDP cloud API docs) [25b] |
| Exports / BI | CONFIRMED xlsx, Power BI token | CONFIRMED | CONFIRMED | CONFIRMED | CONFIRMED |
| Private instance per customer / self-host | CONFIRMED Docker Compose, SQLite per instance | PARTIAL (on-prem ITAM quote-only) [8] | MISSING (cloud only; Data Center discontinued — ASSUMED) | PARTIAL (on-prem scanner + cloud) | CONFIRMED on-prem and cloud [23] |
| Data residency choice | PARTIAL (wherever the instance is hosted; Sydney/AUD defaults in code) | CONFIRMED US/EU/IN/AU [7] | CONFIRMED AU/EU/DE/US/SG [11] | PARTIAL US or EU [18] | CONFIRMED AU DCs [24] |
| SOC 2 / ISO 27001 attestations | MISSING | CONFIRMED [6] | CONFIRMED programme (certificates not extracted) [46] | CONFIRMED (trust page via index) [18] | CONFIRMED DC-level [24] |
| VPAT / accessibility conformance | MISSING (no document) | UNVERIFIED | UNVERIFIED | CONFIRMED VPAT listed [18] | UNVERIFIED |
| Encrypted backups | MISSING (sha256 only) | ASSUMED (platform) | ASSUMED (platform) | ASSUMED | ASSUMED |
| Employee help / knowledge module | CONFIRMED Help & resources | CONFIRMED (knowledge base) | CONFIRMED (Confluence) | MISSING | CONFIRMED |
| White-label branding | PARTIAL (name, logo, tokens; former-customer strings removed per AGENTS.md) | PARTIAL | PARTIAL | MISSING | PARTIAL |

Reading the table: the product leads on workflow depth (handover confirmation, leaver recovery, stocktake evidence, finance) and trails on platform hygiene (identity, API, attestations, residency flexibility) and on finance breadth (depreciation, contracts).

## 5. Market and compliance signals

- Market size: software-only estimates for 2025 range from USD 2.09B (Mordor; 6.28% CAGR to 3.01B by 2031; cloud 63.12% of 2025 revenue; Asia-Pacific fastest at 7.43% CAGR; North America 39.63%) [40] to USD 4.66B (TBRC, 7.7% CAGR) [40b] and USD 8.03B (MRFR, 8.22%) [40c]; Technavio projects +USD 731.6M at 8.3% CAGR 2025–2030 [40d]. Scopes differ (ITAM vs ITAM+CMDB); use the growth rate, not the base, for planning. Mordor notes Australian enterprises tying asset management to Safeguard Mechanism carbon reporting [40].
- Analyst framing: Gartner Market Guide for HAM Tools (16 Feb 2026) screens representative vendors on a published API, discovery capability, endpoint-management integration and flexible external reporting; HAM is an executive priority and tools are judged as a "trusted single source of truth" [41]. Full text is paywalled; summary is vendor-reported.
- Procurement requirements (enterprise, all regions): SOC 2 Type II or ISO 27001 certificate with scope; CAIQ/SIG questionnaires; DPA; pen-test summary; DR test results; audit-log samples [44f][44g][44h]. GDPR Art. 28(3) requires the processor contract to cover documented instructions, confidentiality, Art. 32 security, sub-processor conditions, data-subject assistance, deletion/return and audit rights [44a].
- Accessibility: ITI VPAT 2.5Rev (April 2025) with Section 508, EN 301 549 (WCAG 2.1), WCAG (2.2) and INT editions [44b]; WCAG 2.2 is a W3C Recommendation (12 Dec 2024) adding Focus Not Obscured, Dragging Movements, Target Size (Minimum), Consistent Help, Redundant Entry and Accessible Authentication [44c]. EU buyers reference EN 301 549 via the European Accessibility Act (in force 28 June 2025); a VPAT is not legally required but is commonly requested [44e].
- Australia: Commonwealth procurement anchors on PSPF Release 2024, the ISM, Essential Eight maturity and IRAP; cyber risk model clauses were published 17 March 2025 [44d]; the IRAP Common Assessment Framework v1.0 was released April 2025 [44i]; data residency is distinct from sovereignty (ownership, control, supply chain) and the Hosting Certification Framework covers the latter [44j]. OAIC pages for APP 8/APP 11 returned 403 at access time; the cross-border disclosure obligation is `ASSUMED` and should be verified by `security-compliance-engineer`.
- Competitor residency baseline the product will be compared with: Freshservice US/EU/India/Australia [7]; Atlassian Sydney/Frankfurt/Dublin/US/Singapore [11]; ManageEngine Sydney/Melbourne [24]; Flexera NA/Europe/APAC [35]; ServiceNow Protected Platform for AU government [34e].

## 6. Pricing and packaging observations

| Model | Who | Public anchors (list) | Implication |
| --- | --- | --- | --- |
| Per agent + asset packs | Freshservice | $19/$49/$99 agent/month; $125/month per 500 AU; audit logs Enterprise-only [1][2] | 10 agents + 2,000 end-user devices ≈ $5,880 + $6,000 = ~$11.9k/yr on Growth (my arithmetic from list prices) |
| Per agent + identity add-on + object caps | JSM + Guard | ~$21.50/$55.28 agent/month (third-party, unverified) + Guard $4.35 user/month; 5,000 objects on Standard [10][12][14] | SSO/SCIM are a paid add-on across the whole Atlassian org |
| Per asset bands | ManageEngine AssetExplorer | US$955/yr (250) … US$11,995/yr (10,000) ≈ US$3.80 down to US$1.20 per asset/yr [22] | Sets the floor buyers expect for a standalone register |
| Asset minimums | Lansweeper | Starter 2,000 assets from ~245–299/month (currency unlabelled) [17] | Minimums frustrate <2,000-device buyers |
| Flat hosting tiers | Snipe-IT | $399.99–$2,499.99/yr shared/dedicated; $5k/$7.5k dedicated; Enterprise support $4,999.99/yr [26][27] | Private database per customer at a flat fee is already a market norm |
| Quote-only enterprise | ServiceNow, Flexera, Ivanti, Asset Panda, Hardcat, Device42/Freshservice on-prem | none [8][30][34][35][36][38] | Enterprise buyers expect negotiated, multi-year, platform-bundled deals |

Observations (`PROPOSED`): (1) The product's natural metric is managed assets, not agents, because every IT team member and auditor needs a login; per-asset bands plus a flat private-instance fee mirrors ManageEngine and Snipe-IT and avoids the "SSO tax" of Guard-style add-ons. (2) Residency and compliance should be packaging tiers (Standard hosted region; Sovereign/self-host) rather than per-feature add-ons, matching Freshservice/Atlassian region choice. (3) Audit logs, SSO and API must be in the base tier; competitors gating them (Freshservice Enterprise-only audit logs) is a stated buyer pain point [1][9].

## 7. Ranked recommendations

Ranking = buyer demand × feasibility given current code. Routes follow `AGENTS.md`.

### Must-have-to-sell (blockers in procurement)
1. **SAML 2.0 and generic OIDC SSO plus SCIM provisioning** (FULL route, `src/lib/auth/`). Demand: standard questionnaire item; JSM charges $4.35/user for it [10]; Snipe-IT offers SAML free [28]. Feasibility: OIDC flow already exists for Entra (`microsoft-auth.ts`); SCIM maps onto `auth-store.ts` user records. Keep Entra OIDC as the default for Microsoft tenants.
2. **MFA (TOTP/passkey) for local accounts and break-glass admin** (FULL). Demand: present in free competitors [28] and Freshservice [5]. Feasibility: `auth-store.ts` login flow; no schema beyond a secret column.
3. **Compliance evidence pack**: SOC 2 Type II roadmap, ISO 27001 scope statement, pen-test summary, DPA aligned to GDPR Art. 28(3), sub-processor list, VPAT (WCAG 2.2 AA, INT edition) [44a][44b][44c]. Feasibility: documentation and process; the accessibility baseline exists in code (section 1) but needs an audit. Owner: `security-compliance-engineer`, `technical-writer`.
4. **Published REST API with per-company tokens, OpenAPI document and webhooks** (STANDARD/FULL for auth). Demand: Gartner inclusion criterion [41]; every top-four competitor has one. Feasibility: reuse the Power BI bearer-token pattern in `reporting-auth.ts` and existing `/api/assets` actions; Snipe-IT's Swagger spec is the reference shape [29].
5. **Encrypted, region-pinned backups and removal of Sydney/AUD defaults** (FULL for Docker/backup). Demand: residency and DR evidence [44f]; competitors offer AU/EU/US regions [7][11][24]. Feasibility: `scripts/backup.mjs` already checksums; add envelope encryption; make time zone and default currency instance settings (grep hits in 10 files).
6. **Depreciation, contract/warranty renewal and purchase-order fields** (STANDARD, `src/lib/finance`, additive migrations). Demand: finance persona; ServiceNow/Ivanti/Freshservice Pro all model it [3][34c][36]. Feasibility: optional procurement fields already exist on assets; add straight-line depreciation and renewal alerts via the notification worker.

### Differentiators (keep and sharpen)
7. **Employee-confirmed handover and leaver recovery as the headline workflow**: no top-four comparator shows a native employee confirmation link in the sources reviewed; pair it with offboarding alerts and Teams notices already built.
8. **Microsoft-native reconciliation that fills Intune's gaps** (purchase, warranty, custodian, location, history): Intune is read-only, refreshes weekly and lacks finance fields [37]; the product's Intune columns and M365 user pages are the wedge. Add drift reports (Intune device without register record, register record without Intune device) — feasible from `microsoft-integration.ts` reconciliation data.
9. **Finance intelligence for the CFO persona**: budgets, TCO, repair currency and vendor spend already exist; add depreciation (item 6) and export to the Power BI endpoint.
10. **Photo-evidenced offline stocktakes** as audit evidence for ISO/SOC controls and Essential Eight asset-inventory expectations [44d]; competitors rely on discovery, which cannot evidence physical custody.
11. **Private instance per customer at asset-band pricing** with Sovereign/self-host tier; Snipe-IT normalises "no multi-tenancy, own database" [28] but lacks workflow depth.

### Explicitly not recommended now
- Network/agent discovery or CMDB: high build cost, crowded (Lansweeper, Freshservice, ManageEngine); integrate instead (Intune today; Jamf/Google later).
- ITSM ticketing: compete by integrating with JSM/Freshservice tickets through the API (item 4), not by building a service desk.

## 8. Sources (all accessed 2026-11-17)

Primary (vendor/standards) sources are marked P; secondary (review sites, blogs, listings) S. Fetch failures are noted.

1. P Freshservice pricing — https://www.freshworks.com/freshservice/pricing/
2. P Freshservice ITAM pricing (asset units) — https://www.freshworks.com/freshservice/itam/pricing/
3. P Freshservice ITAM plans and AU pricing (updated 24 Apr 2026) — https://support.freshservice.com/support/solutions/articles/50000011902-freshservice-it-asset-management-plans-and-au-pricing
4. P MS Intune integration with Freshservice — https://support.freshservice.com/support/solutions/articles/50000001055-ms-intune-integration-with-freshservice
5. P Freshworks security — https://www.freshworks.com/security/
6. P Freshworks Trust Center — https://trust.freshworks.com/
7. P Freshworks data locations — https://support.freshdesk.com/support/solutions/articles/235810-where-is-your-data-servers-located- and sub-processor list https://www.freshworks.com/privacy/sub-processor/
8. P Freshservice ITAM On-premises pricing (301 target of device42.com/pricing) — https://www.freshworks.com/freshservice/itam/on-premises/pricing/
9. S G2 Freshservice vs Snipe-IT (search index; direct fetch 403) — https://www.g2.com/compare/freshservice-vs-snipe-it
10. P Atlassian Guard pricing — https://www.atlassian.com/software/guard/pricing
11. P Atlassian data residency — https://support.atlassian.com/security-and-access-policies/docs/understand-data-residency/
12. P Atlassian Assets licensing (figures conflict across locales) — https://www.atlassian.com/licensing/assets
13. P Manage Assets usage and limits — https://support.atlassian.com/assets/docs/increase-the-usage-limit-for-assets/
14. S JSM pricing guide citing Atlassian page as of 20 Oct 2026 — https://www.issuelinker.com/blog/jira-service-management-pricing ; corroborating https://journalarta.com/en/2026/11/16/tech-jira-service-management-pricing-2026/
15. P JSM pricing page (fetched; only navigation extracted, shows Service Collection composition) — https://www.atlassian.com/software/jira/service-management/pricing
16. S Atlassian Marketplace Intune/Entra importers — https://marketplace.atlassian.com/apps/1235149/assets-importer-for-microsoft-entra-id-intune ; https://marketplace.atlassian.com/apps/1231619/intune-connect-for-jsm-assets
17. P Lansweeper pricing (403 on fetch; search index of the page) — https://www.lansweeper.com/pricing/ ; 17b P Free plan https://docs.lansweeper.com/docs/whats-included-in-the-free-plan ; 17c S Software Advice Lansweeper profile https://www.softwareadvice.com/crm/lansweeper-profile/
18. P Lansweeper security and compliance (403 on fetch; search index) — https://www.lansweeper.com/about/trust/security-compliance/ ; https://www.lansweeper.com/product/our-data/
19. P Lansweeper Intune cloud action — https://docs.lansweeper.com/docs/create-a-cloud-action-microsoft-intune
20. S Lansweeper community thread "Unannounced Lansweeper price quadrupling" (redirected to support portal; content not retrievable) — https://communitybackup.lansweeper.com/t5/general-discussions/unannounced-lansweeper-price-quadrupling/td-p/44977
21. S G2 Lansweeper vs Snipe-IT (search index) — https://www.g2.com/compare/lansweeper-vs-snipe-it
22. P ManageEngine AssetExplorer pricing — https://www.manageengine.com/products/asset-explorer/pricing.html
23. P ManageEngine ServiceDesk Plus pricing — https://www.manageengine.com/products/service-desk/pricing.html
24. P ManageEngine Australian data centres — https://www.manageengine.com/au/know-your-datacenter.html
25. P ServiceDesk Plus Microsoft ecosystem — https://manageengine.com/products/service-desk/integrations/microsoft-ecosystem.html ; Intune FAQ https://pitstop.manageengine.com/portal/en/kb/articles/microsoft-intune-faq-s ; 25b P SDP cloud API data centres https://manageengine.com/products/service-desk/sdpod-v3-api/getting-started/data-centers.html
26. P Snipe-IT hosting — https://snipeitapp.com/hosting
27. P Snipe-IT support plans — https://snipeitapp.com/support
28. P Snipe-IT security — https://snipeitapp.com/security
29. P Snipe-IT API overview — https://snipe-it.readme.io/reference/api-overview
30. P Asset Panda pricing — https://www.assetpanda.com/pricing/
31. P Asset Panda public security information — https://www.assetpanda.com/security/
32. S Asset Panda third-party pricing/reviews — https://www.desk365.io/blog/asset-panda-pricing/ ; https://www.vendr.com/marketplace/asset-panda ; https://www.capterra.com/p/142562/Asset-Panda/reviews/ (search index)
33. S Device42 listing-site pricing — https://www.capterra.com/p/144214/Device42/
34. ServiceNow: 34a S https://quackback.io/blog/servicenow-pricing ; 34b S https://fourdragons.com/servicenow-itam-implementation-cost/ ; 34c P community article (2020) https://www.servicenow.com/community/sam-articles/hardware-asset-management/ta-p/2318864 ; 34d P Paris release notes https://docs.servicenow.com/bundle/paris-release-notes/page/release-notes/it-asset-management/hardware-asset-management-rn.html ; 34e P Protected Platform roadmap https://www.servicenow.com/community/architect-blog/the-roadmap-to-the-servicenow-protected-platform-spp/ba-p/3531327 ; 34f S IT Brief on 2017 ASD assessment https://itbrief.com.au/story/servicenow-passes-security-test-now-certified-hold-au-govt-info ; 34g S Gartner Peer Insights ServiceNow SAM https://www.gartner.com/reviews/product/softwareassetmanagement . Product page https://www.servicenow.com/products/hardware-asset-management.html and trust page returned 403.
35. P Flexera One ITAM — https://www.flexera.com/products/flexera-one/it-asset-management ; 35b S https://spendark.com/blog/flexera-one-alternative/ ; 35c S https://www.gartner.com/reviews/product/flexera-one-it-asset-management/alternatives
36. P Ivanti Neurons for ITAM — https://www.ivanti.com/products/ivanti-neurons-for-itam ; 36b P IRAP page https://www.ivanti.com/en-au/compliance/irap-mdm ; 36c P security whitepaper (search index) https://rs.ivanti.com/legal/ivanti-neurons-security-whitepaper.pdf ; 36d S Microsoft Marketplace listing https://marketplace.microsoft.com/en-us/marketplace/apps/ivanti16879408669.ivantineuronsforitam?tab=overview ; 36e S https://www.gartner.com/reviews/product/ivanti-neurons-for-itam/alternatives
37. P Intune device details — https://learn.microsoft.com/en-us/intune/device-management/inventory-and-status/device-details ; 37b P Intune pricing https://www.microsoft.com/en-us/security/business/microsoft-intune-pricing ; 37c S Microsoft Tech Community AMA comment https://techcommunity.microsoft.com/event/microsoftintuneevents/ama-intune-device-inventory-and-analytics/4243038/comments/4259751 ; InvGate Intune limitations (vendor blog) https://blog.invgate.com/intune-asset-management
38. P Hardcat — https://www.hardcat.com/ ; 38b S https://www.softwareadvice.com.au/software/264039/hardcat ; https://www.g2.com/products/hardcat/pricing
39. S Motadata ServiceOps — https://www.gartner.com/reviews/product/motadata-serviceops ; https://www.motadata.com/wp-content/uploads/2021/03/Motadata-ServiceOps-Brochure.pdf ; https://www.rfp.wiki/vendors/motadata-serviceops ; 39b S Infraon https://www.g2.com/products/infraon-infinity/software_advice_form_fill/new
40. S Mordor Intelligence ITAM market — https://www.mordorintelligence.com/industry-reports/it-asset-management-market ; 40b https://www.thebusinessresearchcompany.com/report/information-technology-it-asset-management-software-global-market-report ; 40c https://www.marketresearchfuture.com/reports/it-asset-management-software-market-920 ; 40d https://www.technavio.com/report/it-asset-management-software-market-share-industry-analysis
41. Gartner Market Guide for HAM Tools, 16 Feb 2026 (paywalled, 403) https://www.gartner.com/en/documents/7448626 ; vendor summary S https://blog.invgate.com/invgate-recognized-in-gartner-market-guide-for-hardware-asset-management-tools
42. S r/sysadmin threads (mirror; direct fetch blocked) — https://redlib.hbubli.cc/r/sysadmin/comments/1isewng/need_a_good_asset_management_software ; https://redlib.hbubli.cc/r/sysadmin/comments/1j1035e/looking_for_a_decent_asset_trackingmanagement/mffnrba
43. (reserved; Capterra/G2/TrustRadius direct fetches returned 403 — review figures above come from search-index snippets of the cited pages)
44. Compliance: 44a P GDPR Art. 28 https://gdpr-info.eu/art-28-gdpr/ ; 44b P ITI VPAT https://www.itic.org/policy/accessibility/vpat ; 44c P WCAG 2.2 https://www.w3.org/TR/WCAG22/ ; 44d P AGS Legal update no. 330 https://www.ags.gov.au/sites/default/files/2025-06/Legal%20update%20no330.pdf ; 44e S accessible.org EN 301 549 vs WCAG https://accessible.org/wcag-eu-vpat-difference/ ; 44f S Security Boulevard questionnaire items https://securityboulevard.com/2026/04/9-critical-security-questionnaire-items-that-stall-enterprise-saas-deals/ ; 44g S Drata standardized questionnaires https://drata.com/learn/assurance/standardized-security-questionnaires ; 44h S Bastion CAIQ guide https://bastion.tech/blog/what-is-caiq-consensus-assessments-initiative-questionnaire-saas ; 44i S 6clicks IRAP CAF https://www.6clicks.com/resources/blog/irap-ready-grc-platform-asd-common-assessment-framework ; 44j S Macquarie Cloud IRAP guide https://www.macquariecloudservices.com/blog/irap-and-cloud-security-in-australia-a-guide-for-government-and-regulated-organisations/ . OAIC APP pages and cyber.gov.au Essential Eight page could not be fetched (403/timeout).
45. S Freshservice SCIM gating (competing vendor claim) — https://www.idenhq.com/en/scim-tax/freshservice ; Capterra Freshservice pricing https://www.capterra.com/p/132997/Freshservice/pricing/
46. P Atlassian compliance resources — https://www.atlassian.com/trust/compliance/resources
47. P Freshservice ITAM overview — https://www.freshworks.com/freshservice/itam/

Repository evidence (CONFIRMED): `docs/CODEMAP.md`, `docs/codebase-guide.md`, `AGENTS.md`, `src/lib/auth/permissions.ts`, `src/lib/auth/microsoft-auth.ts`, `src/lib/auth/auth-store.ts`, `src/lib/assets/asset-management.ts`, `src/lib/microsoft/microsoft-integration.ts`, `src/lib/microsoft/m365-users.ts`, `src/lib/reporting/reporting-auth.ts`, `scripts/backup.mjs`, `docker-compose.yml`, `.env.docker.example`, `src/proxy.ts`, `src/components/shared/accessible-dialog.tsx`.

## Handoff to product-strategist

Three decisions are needed before design or architecture work starts. First, positioning: sell as a standalone Microsoft-native hardware asset system that integrates with the customer's existing service desk (Jira Service Management, Freshservice, ServiceDesk Plus) through the API, or compete head-on with ITSM asset modules; the evidence favours standalone-plus-integration because ticketing and discovery are crowded and bundled. Second, packaging and metric: adopt asset-band pricing with a flat private-instance fee and put SSO, SCIM, audit logs and API in the base tier, with residency/self-host as a Sovereign tier, and set the SOC 2 Type II timeline that gates enterprise deals. Third, release gate: confirm that the must-have-to-sell pack (SAML/OIDC + SCIM, MFA, published API, encrypted region-pinned backups, de-regionalised defaults, VPAT and DPA) is the first release scope ahead of depreciation/contracts and new differentiators, and name which regions (Australia, EU, US) the first hosted offer commits to.
