# Current code map

This is the authoritative feature index for Claude and Codex. Find the relevant
row and read only its matching notes. For architecture, use [codebase-guide.md](codebase-guide.md).
Paths describe the current application, not a future folder layout.

## Conventions

Paths are relative to the application root. In the screen table, Page means a
directory under src/app/(pages) containing page.tsx; UI and CSS are under
src/components; API means a directory under src/app/api containing route.ts;
Logic is under src/lib. Shared CSS means src/app/globals.css and
src/app/brand-design.css. Directory entries mean search there, not read all files.
Run npm script names below with npm run <name>, using the Node setup in AGENTS.md.
Local development on Linux/macOS in one step: `npm run dev:local` (scripts/dev-local.sh: Node 24, dependencies, .env.local, LAN/Tailscale HTTPS certificate in tls/dev/, start on port 4310; `scripts/dev-local.sh stop` stops it).
These are starting checks; the mandatory route gates still apply. Before running
any write-capable check, follow the first-priority no-fake-data and data-preservation
rule in AGENTS.md: verify a disposable isolated target; never change real data.

## Screens

| Feature / Page | Main UI | API | Logic | CSS | Starting check |
| --- | --- | --- | --- | --- | --- |
| Help & resources: help-resources, help-resources/pdf/[id] | help-resources/help-resources-page.tsx, help-resources/pdf-viewer.tsx | help-resources, help-resources/upload, help-resources/files/[id], help-resources/feedback | help-resources/core.mjs, help-resources/files.mjs; schema in core/database/migrations/help-resources.ts | help-resources/help-resources.css | test:help-resources; HELP_UI_CHECK=1 for browser screenshots |
| Knowledge base: knowledge-base | knowledge-base/knowledge-base-page.tsx, entry-editor.tsx, excel-import.tsx | knowledge-base (list, detail and permission check; create, edit, pin, archive), knowledge-base/import (preview and commit) | knowledge-base/core.mjs; schema in core/database/migrations/knowledge-base.ts | knowledge-base/knowledge-base.css | test:knowledge-base; KB_UI_CHECK=1 for the browser flow and screenshots |
| Local auth: (auth)/login, (auth)/forgot-password, (auth)/reset-password, (auth)/change-password, (auth)/verify-email, welcome after every sign-in | auth/login-form.tsx, auth/forgot-password-form.tsx, auth/auth-form-shell.tsx, auth/first-login-welcome.tsx; sibling forms | auth/login, auth/reset-password, auth/change-password, auth/verify-email, auth/logout | auth/auth-store.ts, auth/page-auth.ts, auth/permissions.ts | auth/first-login-welcome.module.css; shared CSS | test:password-reset, test:authorization |
| Microsoft SSO: (auth)/login, welcome after every sign-in | auth/login-form.tsx, auth/first-login-welcome.tsx | auth/microsoft/start, auth/microsoft/callback | auth/microsoft-auth.ts, auth/auth-store.ts | auth/first-login-welcome.module.css; shared CSS | test:microsoft, test:security |
| Home dashboard: overview | assets/asset-module-page.tsx â†’ assets/assets-page.tsx â†’ dashboard/executive-home.tsx | assets, onboarding, offboarding | assets/asset-management.ts; src/lib/dashboard/location-summary.ts; calculations in src/components/dashboard/executive-overview.ts and src/components/dashboard/warranty-summary.ts | dashboard/executive-home.css, assets/assets-page.css | test:home-ui; node scripts/executive-overview-smoke.mjs |
| Assets: assets, assets/[id] (scan: deferred, /scan redirects to /assets; native handler parked in assets-page.tsx) | assets/asset-module-page.tsx, assets/assets-page.tsx, assets/asset-register-fields.tsx, assets/asset-filters.tsx | assets | assets/asset-management.ts, assets/asset-specs.ts, assets/laptop-register.ts | assets/assets-page.css, assets/asset-filters.css | test:lifecycle, test:desktop-register |
| Employees: employees | assets/asset-module-page.tsx â†’ assets/assets-page.tsx | assets | assets/asset-management.ts | assets/assets-page.css | test:lifecycle |
| Assignments / returns: allocations | assets/asset-module-page.tsx â†’ assets/assets-page.tsx, assets/bulk-allocation-dialog.tsx, assets/return-condition-fields.tsx | assets (`previewBulkAllocation`, `bulkAssign`) | assets/bulk-allocations.ts, assets/asset-management.ts, operations/handovers.ts | assets/assets-page.css | test:lifecycle |
| Dispatch: in-stock devices or existing assignments for the recipient at the source location. Removing a reused assignment preserves it. Existing handovers are retained. Routes: dispatch, dispatch/[id]/print | assets/assets-page.tsx; print UI in page | assets | assets/asset-management.ts | assets/assets-page.css; src/app/(pages)/dispatch/[id]/print/print.css | test:dispatch |
| Activity / decommission: activity, assets | assets/assets-page.tsx | assets | assets/asset-management.ts | assets/assets-page.css | test:lifecycle; Activity merges assignment/return/decommission records with audit events for users who have audit access, including asset create/update field summaries |
| Stocktakes / repairs: stocktakes, stocktakes/[stocktakeId], repairs | operations/operations-module-page.tsx â†’ operations/operations-page.tsx; operations/stocktake-photo-batch.tsx | operations, stocktake-photos | operations/asset-operations.ts, operations/stocktake-photos.ts, operations/stocktake-offline.ts | operations/operations-page.css | test:operations, test:camera-quality, test:device-label; the asset lifecycle timeline (AssetLifecycleDetails, ordered by compareLifecycleEvents in assets/lifecycle-order.mjs) shows repair events from repairHistory in the assets API, with repair cost sent only to view_asset_financials roles. Repair currency list: repairCurrencies in assets/asset-specs.ts; migration and fallback in core/database/migrations/repair-currency.ts (no stored currency reads as the asset's purchase currency, then AUD; asset_repairs is raw in the application export, so blank means that fallback). Financial reports: repair spend follows the repair's currency, repair counts include every repair, and per-asset TCO and vendor-spend repair totals add only the asset's own currency |
| Handovers: handovers, public handover | operations/operations-page.tsx â†’ operations/handover-workspace.tsx; public/public-handover.tsx | operations (`?view=handovers`, handover commands), handover (public token) | operations/handovers.ts (grouped handovers); legacy per-device rows in operations/asset-operations.ts | operations/handover-workspace.css, operations/operations-page.css; src/app/(pages)/handover/public-handover.css | test:operations, test:dispatch, test:m365-users |
| Notifications: notifications | operations/operations-module-page.tsx â†’ operations/operations-page.tsx | operations | operations/asset-operations.ts; delivery in scripts/notification-worker.mjs | operations/operations-page.css | test:operations, test:offboarding |
| Onboarding: onboarding | onboarding/onboarding-page.tsx | onboarding | onboarding/onboarding.ts, onboarding/onboarding-core.mjs | onboarding/onboarding-page.css | test:m365-users (includes lifecycle and manual transfer to Employees; no dedicated onboarding npm script) |
| Offboarding: offboarding | offboarding/offboarding-page.tsx | offboarding | offboarding/offboarding.ts, offboarding/offboarding-core.mjs, microsoft/microsoft-mail.mjs | offboarding/offboarding-page.css | test:offboarding |
| IT finance / budgets: financials, admin/financials | finance/financial-intelligence-page.tsx, finance/financial-setup-page.tsx | it-finance | finance/it-finance.ts, finance/it-finance-summary.ts, finance/it-finance-types.ts | finance/financial-budget.css | test:it-finance |
| Microsoft directory / Intune / Teams: admin | administration/user-administration.tsx, microsoft/integration-administration.tsx | microsoft | microsoft/microsoft-integration.ts, microsoft/microsoft-directory-core.mjs, microsoft/mailbox-settings.mjs | administration/user-administration.css | test:microsoft |
| Microsoft 365 users: m365-users, m365-users/[userId] | microsoft/m365-users-page.tsx, microsoft/m365-user-details.tsx | m365-users | microsoft/m365-users.ts | microsoft/m365-user-details.css, operations/operations-page.css, assets/assets-page.css | test:m365-users |
| Administration centre: admin?section=users, locations, lists, contacts, integrations, history | administration/admin-centre.tsx, administration/user-administration.tsx | users | auth/auth-store.ts, auth/permissions.ts | administration/admin-centre.css, administration/user-administration.css | test:user-administration, test:authorization |
| Organisation / locations / restore / welcome video: admin, admin/settings | administration/organisation-locations.tsx, administration/organisation-settings.tsx | assets (`saveReference`), offboarding (`location`), settings, settings/restore, settings/welcome-video | assets/location-address.ts, assets/return-locations.ts, database/database-restore.ts, auth/auth-store.ts | administration/user-administration.css | node scripts/location-address-smoke.mjs; PLAYWRIGHT_CHANNEL=msedge node scripts/location-address-ui-smoke.mjs; node scripts/location-hierarchy-api-smoke.mjs; test:backup |
| Profile: profile | profile/profile-page.tsx, profile/sidebar-profile.tsx | profile | profile API; auth/auth-store.ts, profile/profile-types.ts | profile/profile-page.css | test:profile |
| Reports / exports: reports | assets/assets-page.tsx, assets/report-builder.tsx, assets/summary-report-builder.tsx | reports/[report], assets | reporting/asset-report.ts, reporting/people-report.ts, reporting/summary-report.ts, reporting/application-export.ts, reporting/reporting-auth.ts | assets/assets-page.css | test:reports; Reports Centre (reporting/reports-centre.tsx and .css) links to reports/[section], with assets, people, summary, scheduled and operational pages. The dashboard and detail builders share filters and report-charts.tsx (assignment ring and selectable bars). Pivot charts use full row and column totals. Reports layout retains detail filter and column choices while navigating. Asset and People previews share export logic with /api/assets (state, brand, model, repeated column, devices=0 to omit Current devices). The assetReportSheet Excel layout starts with Asset Type, Brand, Model, Serial Number and Asset Tag. Asset options, detail downloads and pivots use assetReportGeography for the registered site label, country and state. Sites without a saved region (missingRegion) are Unclassified in asset reports. People reports normalise Chennai to Tamil Nadu and the Telangana spellings to Telangana in the derived State field. People reports reuse company-scoped employees, allocations, and location hierarchy through /api/assets?reportType=people with the optional employmentType filter (Full-time or Contractor) in Excel and PDF; the pivot follows the report type and supports Employment type as a people row, column, or filter. The preview uses buildSummaryReport or buildPeopleSummaryReport and exports the same table via /api/assets?format=summary-xlsx (summaryQuery/parseSummaryQuery) |
| Operational reports: reports | reporting/operational-reports.tsx | POST operational-reports (session-scoped preview, Excel with export permission) | reporting/operational-options.ts, reporting/operational-report.ts | reporting/operational-reports.css | node scripts/operational-reports-smoke.mjs. operationalReport returns breakdown counts after filtering and before pagination or column projection. Eight reports share the date, filter, ordered column and preview/export pipeline. Saved views are browser-local by company and user, excluding search and results. Stock estimates cover open starters through 30 days. |
| Scheduled inventory report: admin/settings, reports | reporting/scheduled-inventory-report.tsx | scheduled-inventory-report | reporting/scheduled-inventory-config.ts, scheduled-inventory-workbook.mjs, scheduled-inventory-delivery.mjs; database/migrations/scheduled-inventory-report.ts | reporting/scheduled-inventory-report.css | node scripts/scheduled-inventory-report-smoke.mjs |
| Public information: privacy, support, data-request | public/public-info-page.tsx | None | Content in each page | Shared CSS | No dedicated test; inspect rendered pages |

The Assets report includes an Assigned User Email column in Excel and PDF. `buildAssetReportRows` reads the employee's work email from the current company-scoped allocation. Returned allocations and assignments without a saved work email leave the column blank.

Build report narrows country and location choices by region for Assets and People / users. The Assets export accepts `region`, `country`, and `location` on `/api/assets`. `buildAssetReportRows` uses the company's location reference data for Excel, PDF, and CSV, including its region defaults. Assets without a matching reference location have blank region and country values.

The People / users Excel report keeps one row per employee with supervisor name, job title, corporate state and country, assigned laptop tags, and a numeric current device count. The Current devices sheet lists each current assignment for the same filtered employees with its asset tag, type, brand, model, and serial number. Returned devices are excluded. The location and country filters continue to use the people report's existing geography.

## Shared infrastructure and workers

User-facing navigation names are Overview, Assets, Employees, Microsoft 365 users, Assignments & returns, Onboarding, Offboarding, Handovers, Stocktakes, Repairs, Dispatch, Activity log, Reports, Financials, Notifications, Administration, and Help & resources. `app-navigation.ts` drives desktop and mobile labels; existing URLs and internal action IDs remain unchanged. Onboarding employee links use Employees consistently. Check: `node scripts/page-names-smoke.mjs` (isolated browser/navigation screenshots); Microsoft 365/onboarding selectors in `test:m365-users` follow these labels.

These have no standalone screen or feature CSS unless listed above. Paths here
are root-relative.

| Concern | Start here | Starting check |
| --- | --- | --- |
| Financial events / rules API (no dedicated screen) | src/app/api/financial/route.ts â†’ src/lib/finance/financial-intelligence.ts, src/lib/finance/financial-schema.ts | test:financial |
| Report links and full activity | assets/report-focus.ts, assets/activity-history.tsx | assets?format=activity or activity-xlsx (page, audit, X-Activity-Search, X-Activity-Filters) | assets/activity.ts, assets/activity-filters.ts, assets/activity-time.ts, reporting/activity-workbook.ts, database/migrations/assignment-locations.ts | assets/activity-history.css | node scripts/activity-history-smoke.mjs; node scripts/executive-overview-smoke.mjs. Assignment sites are captured only on new allocations. Overview previews the latest 200 events. Report cards and priorities pass focus and optional geography to the destination register. |
| Dashboard metrics API (separate from home loading) | src/app/api/dashboard/route.ts â†’ src/lib/dashboard/dashboard.ts, src/lib/dashboard/metric-dictionary.ts | No dedicated npm script; inspect API and metric definitions |
| SQLite / startup / migrations | src/lib/database/assets-db.ts, src/lib/database/db-path.ts, src/instrumentation.ts, src/lib/assets/asset-management.ts, src/core/database/migrations | test:backup, test:lifecycle |
| Backup / restore | scripts/backup.mjs, scripts/check-backup.mjs, scripts/restore.mjs, src/lib/database/database-restore.ts, src/lib/database/schema-v11-contract.json | test:backup |
| Backup encryption core (ADR-005) | src/lib/database/backup-encryption.mjs (AES-256-GCM envelope; per-instance DEK wrapped by `ASSETS_BACKUP_KEK`, rotation via `ASSETS_BACKUP_KEK_PREVIOUS`; `.enc` = 32B header `AMB1`+dekId+IV + ciphertext + 16B tag; streaming file + sidecar-buffer helpers; `encryptionEnabled` kill switch). NOT yet wired into backup.mjs/check-backup/restore — that is the remaining step to close security condition C1. | test:backup-encryption (disposable dir); FULL route for changes |
| Permission / HTTP security | src/lib/auth/page-auth.ts, src/lib/auth/permissions.ts, src/proxy.ts, src/lib/http | test:authorization, test:security |
| Sync / email / notification workers | scripts/microsoft-sync.mjs, scripts/notification-worker.mjs, scripts/worker-loop.mjs, src/lib/microsoft, src/lib/email/mailer.ts | test:microsoft, test:offboarding |
| Navigation / branding | src/components/navigation/app-navigation.ts, src/components/navigation/app-sidebar-nav.tsx, src/components/navigation/app-mobile-nav.tsx, src/components/shared/product-brand.tsx, design/brand-rules.md, src/app/brand-design.css | node scripts/native-navigation-smoke.mjs; visual check |
| Modal dialogs (focus trap, Escape, focus return) | src/components/shared/accessible-dialog.tsx (`AccessibleDialog`), used by assets/assets-page.tsx and onboarding/onboarding-page.tsx; styles `.backdrop`/`.dialog` in assets/assets-page.css | keyboard check on Add Asset and Onboarding Add request |
| Motion / micro-interactions | src/app/motion.css (page entrance, tile stagger, dialog/backdrop entrance, press and hover feedback, sidebar active marker), src/components/shared/motion-provider.tsx (`MotionConfig reducedMotion="user"` in src/app/layout.tsx); Framer Motion (`motion/react`) in navigation/app-mobile-nav.tsx (drawer exit) and auth/auth-form-shell.tsx | visual check with and without prefers-reduced-motion |
| HR intake email parsing | src/lib/operations/hr-email.mjs (shared label reader: text/HTML/tables, synonyms, person+email split), used by parseOnboarding in src/lib/onboarding/onboarding-core.mjs and parseOffboardingEmail in src/lib/offboarding/offboarding-core.mjs; dates via parseEndDate | node scripts/offboarding-smoke.mjs (parser asserts); node scripts/m365-users-smoke.mjs |
| App frame / top bar | src/components/navigation/app-shell.tsx (`AppShell`), src/components/navigation/workspace-topbar.tsx, src/components/shared/theme-toggle.tsx; rules in docs/design/consistency-pass.md | visual check |
| Forms: picker, validation, first run | src/components/shared/combobox.tsx (replaces datalist pickers), src/components/shared/form-validation.ts (`validateWholeForm`), src/components/dashboard/setup-checklist.tsx (Overview "Get set up") | node scripts/offboarding-smoke.mjs; visual check |
| PWA / releases | src/app/manifest.ts, src/components/pwa, public/sw.js, src/lib/releases/app-release.ts, src/app/api/app-release/windows/route.ts, src/app/api/app-release/android/route.ts | test:offline; node scripts/pwa-cache-smoke.mjs; node scripts/app-update-smoke.mjs |
| Windows client | windows-installer/package.json, windows-installer | desktop:test |
| Docker / production | Dockerfile, Dockerfile.tls, docker-compose.yml (existing deployment), docker-compose.fresh.yml, deploy, PRODUCTION.txt, scripts/install-docker.ps1, scripts/install-docker.sh, scripts/setup-production.mjs | test:production; fresh installs use the portable Compose file and prompt for organisation, administrator email and local port; FULL route for changes |
| Instance admin / control plane (ADR-002) | scripts/instance-admin.mjs (per-instance ops: `suspend`/`resume` flip `companies.status`, `usage` prints `{managedAssets,activeUsers,dbBytes}` for billing, `status` prints identity; `create-token`/`revoke-token` pending ADR-004, `export` pending ADR-005). Managed-asset exclusion `('Disposed','Decommissioned')` matches notification-worker.mjs. See docs/architecture/adr-001/002/008. | test:instance-admin (disposable DB); FULL route for changes |

The home-screen web app uses the standalone manifest in src/app/manifest.ts and square icons in public. The browser retrieves the manifest from the server so installation metadata can update. Home-screen shortcuts include Dispatch and Handovers. Phone navigation links directly to both and offers Add to Home Screen in More. Help & resources provides installation instructions. Tablets use the sidebar. Organisation Settings uses one column on phones and two on wider screens. The layout adapts to viewport width.

`public/sw.js` caches only explicitly public files and `/_next/static/` assets, fetched without credentials. Worker activation removes older app caches. Offline navigation shows the generic offline page. Captures queued in an open Stocktakes workspace remain in the separate user/company-scoped IndexedDB outbox and sync after reconnecting and reopening Stocktakes as needed.

`useAssetRegister` revalidates the mounted asset view in memory through `/api/assets` and drops its copy when authentication or access is denied. After authorising the caller, the API checks an ETag derived from the current permission-filtered JSON and viewer scope. Matching versions return a bodyless 304. Asset responses use `private, no-store`. Checks use `test:offline`, `node scripts/pwa-cache-smoke.mjs`, and `test:authorization`.

Docker build context is filtered by `.dockerignore`: generated `.agent-evidence` and `.codex-workflow-checks-*` trees, the separate root Windows installer source, and nested host dependencies/build caches/private environment or SQLite/TLS files stay out of Linux images. `public/downloads` and the Dockerfile's explicitly copied worker modules remain included. Build EOF plus an unavailable Docker engine indicates a Docker Desktop/engine connection failure; confirm engine recovery before retrying. Do not prune caches, reset Docker or remove volumes to recover a failed code build.

## Search anchors and confusing connections

### Asset models

In Administration → Asset configuration → Asset Models, `AssetModels` searches
and highlights matches across brands, opens matching brand groups, and filters
and sorts the catalogue table. Display names omit a redundant brand prefix.
The form uses `saveReference` to add a model or update its category. Dock,
Keyboard, Mouse, Headset, Printer, Charger and Other accessory can be selected
individually. Existing Peripheral entries can be refined through the category
dropdown. Model choices in import templates and upload validation use the
registered brand and model, with the model optional for Monitor, Keyboard and Mouse.
`migrateAssetModelCategory` adds a nullable category and backfills it from
consistent registered asset types or recognisable model families when there are
no references. Ambiguous entries remain uncategorised and are editable.
The optional `model_device_type` column stores specific peripheral categories
alongside the legacy category so existing catalogues and backups remain readable.
`/api/assets?modelCatalogue=1` returns `listAssetModelCatalogue` with counts
for reference managers. Counts and removal checks recognise brand prefixes
and spacing variants. The UI uses `useAdminConfirmation`.
`migrateAssetModelUniqueness` enforces normalized per-brand names within each
organisation. Assets and imports continue to use the stored model text.
In-app restore checks backups for model name collisions.
Run `node scripts/asset-models-ui-smoke.mjs` and
`node scripts/asset-model-migration-smoke.mjs` for the isolated regressions.

#### Catalogue cleanup

`node scripts/repair-concatenated-asset-models.mjs <database.sqlite>` opens the
chosen database read-only. It reports the five known strings and exact splits
into existing models for the same brand and organisation. It lists candidate IDs,
missing components, affected asset counts, unmatched brand references, and
conflicting catalogue row IDs. Assets store brand and model text. Allocation,
repair, and audit history are outside the repair.

Review the report against the asset register. Confirm missing intended names and
add them through Asset Models before repeating the dry run. Investigate unmatched
brands, including legacy unbranded entries, and resolve conflicting catalogue
identities before approving a repair. Exact splits can match legitimate names.
Approve each source row explicitly in a JSON object keyed by the bad catalogue
ID. For each value, map every listed asset ID to its verified replacement
catalogue ID. Use an empty object to approve removal of an unreferenced row.
Keep the report, decisions, and undo file in a private directory.

Take a verified backup and stop all application writers before the final dry run
and before applying or undoing the repair. Apply with
`node scripts/repair-concatenated-asset-models.mjs <database.sqlite> --apply <decisions.json> <new-undo.json>`.
The script checks the approved mappings in a write transaction, records the undo
file, updates asset references, and removes the approved source rows. Reapplying
those decisions skips already deleted rows. Undo with
`node scripts/repair-concatenated-asset-models.mjs <database.sqlite> --rollback <undo.json>`.
Undo restores the catalogue IDs and asset model values. It gives assets a fresh
version and refuses to overwrite assets edited since the repair.

Before upgrading an older live database or switching to an offline-restored
backup, check for legacy collisions with the following read-only query. If it
returns rows, reconcile them on a reviewed copy before the switch. The startup
migration rolls back the index upgrade and reports a collision if one remains.
Also run `pragma foreign_key_check;` on a reviewed copy of a legacy database.
Existing foreign-key violations can block the catalogue table rebuild.

```sql
select company_id, lower(trim(coalesce(parent_name, ''))) as brand_key,
       lower(trim(name)) as model_key, count(*) as row_count
from company_reference_items
where type = 'model'
group by company_id, brand_key, model_key
having count(*) > 1;
```

### Knowledge base

`requireAuthenticatedAppAccess` gates the page and `knowledgeContext` uses
`requirePermission` for both API routes. Desktop and mobile navigation ask the
Knowledge base API for view access. `listEntries` matches every search keyword,
irrespective of order, across titles, notes, tags and key details. Numeric terms
match complete digit sequences. Results and counts stay scoped to the signed-in
company, and pins stay scoped to the current user. `getEntry` retrieves
copyable details, related entries and history. `getSnapshot` loads a selected
revision. Edits and archives
require the current revision. Archived entries are available via Archived.

`ExcelImport` reads .xlsx worksheets in the browser. `planImport` groups mapped
rows by title, previews merged details and notes, and checks the matching entry
revision again on confirmation. Ambiguous titles and matches to archived entries
require correction in the workbook. The import commits in one transaction.
Knowledge base tables are additive. The v11 compatibility check accepts older
backups without any Knowledge base tables and validates the full set when present.

### Help & resources
Authenticated users including finance can browse published items, and submit/read
their own feedback. Company administrators manage drafts, nested folders, ordered
guides, announcements, issues and feedback responses. Uploads stream to UUID files
in the database directory's help-resources folder, outside public. The upload
endpoint alone permits 250 MiB through nginx. Uploads validate file contents,
including single X.509 `.crt`/`.cer` certificates capped at 1 MiB. File endpoints enforce organisation,
publication/ancestor visibility and range access. PDF iframe previews use the
authenticated PDF-only viewer with PDF.js canvas rendering, no document scripts,
forms or HTML annotations. `scripts/copy-pdf-assets.mjs` copies the pinned package's
worker, font maps and license to public/vendor/pdfjs before build/dev; these files
are third-party viewer assets, never uploaded documents.
Backups carry `<snapshot.sqlite>.help-resources` sidecars with checksums through
`src/lib/database/help-files-backup.mjs`. CLI restore copies missing blobs only;
online database restoration requires all referenced blobs already present.
Certificate files are downloadable resources only; this feature does not issue,
renew, or install certificates.

### Home dashboard
User priorities show due and overdue counts. Legacy blocked-filter links return 400 and stay fail-closed on the work list. The selected period displays its inclusive cutoff and the next scheduled onboarding or offboarding outside it. Open requests with blank or invalid dates are shown separately and closed requests are excluded. Column labels are grouped case-insensitively to agree with linked request filters. The panel refreshes on visible focus, visibility return, browser history/restoration, and every 30 seconds while visible, with abort/stale-response guards. Background refresh retains count links and keyboard focus for unchanged filters; changed filters hide stale figures. Onboarding/offboarding saves and the matrix share the same company-scoped request tables.
Executive Overview defaults to all regions when neither URL nor preference selects a scope. CountryOverview (dashboard/country-overview.tsx, world-map.json from Natural Earth, workforce-overview.css) uses overviewLocationSummary for the scoped map, status ring, sortable country comparison and sites. Asset priorities include overdue laptop counts and laptopGaps, an estimate for recognised sites based on open starters without a current laptop assignment through 30 days. LocationReport narrows the header scope and keeps the existing permission-checked overview-xlsx download.
 
User Section 2 uses dashboard/workforce-overview.tsx and lib/dashboard/workforce-summary.ts. Each active employee counts once by ID using employeeGeography. Stacked bars and the ring show Full-time, Contractor and Other (including unrecorded types) at region, country and state levels. Worldwide, Back and geography buttons update the shared header and URL. User layout remains independent of Asset layout. Checks: node scripts/workforce-summary-smoke.mjs (memory), node scripts/user-priorities-smoke.mjs (memory), node scripts/user-overview-ui-smoke.mjs (disposable copy and database, optional PLAYWRIGHT_CHANNEL=msedge).
`overviewRegions` in `src/lib/dashboard/location-summary.ts` supplies APAC, EMEA, N-America and L-America in that order to the header dropdown and the all-regions priorities matrix, including zero-count regions. All regions is the combined filter, not a stored region. Additional names entered in Administration's existing location Region field appear automatically; names are trimmed and deduplicated without case sensitivity. A selected region still shows its countries. No location/country assignments are changed by these defaults.
`src/app/(pages)/overview/page.tsx` reads `view=user` and passes the mode through the asset wrapper to the shared `ExecutiveHome` header. `region`, `country`, `area`, and `site` query parameters preserve header geography across modes and shared links; browser preferences supply defaults only when geography parameters are absent. Mode/filter changes use router.replace without scrolling. The asset body remains in `executive-home.tsx`; `src/components/dashboard/user-overview.tsx` renders user priorities, workforce charts, device coverage, and the explicitly unconnected accounts/access panel. `GET /api/overview/users/priorities` uses the existing view_asset_management permission and company-scoped data access in `src/lib/dashboard/user-priorities-data.ts`; no export permission is needed for dashboard counts. With a selected region, response `regions`/`byRegion` keys are country columns; without one they are region columns. All header geographic filters constrain counts. `src/lib/dashboard/user-priorities.ts` validates periods, builds counts, and sums columns in the client. Due covers today through today+1/7/14/30 inclusively, unfinished overdue work ignores that window; company timezone defines today. Completed/transferred onboarding and completed offboarding are excluded. Styling reuses the existing eo-tabs, panels, table and pills. Each due/overdue figure links to its work list with period, header scope and region/country column. `src/components/dashboard/use-priority-filter.tsx` resolves matching request IDs through the same company-scoped priorities API (`priority`, `work`, `column`); `priorityMatches` is shared by counts and drill-down. Filtered offboarding includes both received and holding requests; both lists provide Clear priority filter and loading/error/empty states. Checks: `node scripts/user-priorities-smoke.mjs`; `node scripts/user-overview-ui-smoke.mjs`.
Browser/API check: `node scripts/user-overview-ui-smoke.mjs` creates a fresh temporary database and isolated Next output, disables operational mail, and checks URL filters/history, keyboard mode switching, shared-header identity, cancellation/loading dimensions, returned allocations, permissions and responsive light/dark screenshots. Disposable output is retained for diagnosis.

Vendor employees (Administration → Contacts & couriers) are saved with a country, chosen from the countries on saved locations and validated in `saveReferenceItem`. `listTaxonomy` returns `vendorEmployees: {name, country}` to the Administration list, the employee form and onboarding transfer. Older records hold a site name and read as that site's country; they are not rewritten.

In Administration → Locations, pressing Enter in (or leaving) the postal address field fills recognised geography through `geographyFromAddress` and, when the link field is empty or was autofilled, a Google Maps search link. Shift+Enter adds a line. The existing place name stays attached to saved sites. `location-reference.json` uses [UN M49](https://unstats.un.org/unsd/methodology/m49/overview/) country and area codes. APAC covers Asia outside Western Asia, plus Oceania. EMEA covers Europe, Africa and Western Asia. NA follows Northern America and LATAM follows Latin America and the Caribbean. Taiwan is included in APAC and Kosovo in EMEA. Antarctica has no business region. NA and LATAM keep the stored `N-America` and `L-America` keys. First-level subdivision names and codes come from [Unicode CLDR 48](https://github.com/unicode-org/cldr/tree/release-48/common), with the [Unicode licence](../public/vendor/location-data-LICENSE.txt). Addresses are parsed locally. Incomplete or ambiguous geography can be supplied in the form.
The overview page selects view="overview". The asset wrapper supplies workspace
and permission props; assets-page.tsx loads /api/assets and passes data to
ExecutiveHome. The home component separately fetches /api/onboarding and
/api/offboarding. Its Notifications tab derives alerts from those records and
asset data; it is separate from the /notifications screen. Search ExecutiveHome,
overviewSnapshot, movement, alerts, assetTag, employeeName, and sydneyDate in the
listed files. /api/dashboard is a separate metrics endpoint.
The fourth default home section uses the Region, Country, State, Place, Type and Asset type filter order. The cascading geography selectors start at the page scope. Header choices remain fixed while the location panel narrows the selection. Reset filters clears the panel filters only. The table and `overview-xlsx` export both pass the selected region to `overviewLocationSummary` in `src/lib/dashboard/location-summary.ts`.
Asset geography uses the configured location hierarchy; employee geography
prefers imported Corp Country/Corp State and falls back to the location
hierarchy. User summaries count active employees and unreturned allocations
without showing names. Filtered Excel summaries use `/api/assets?format=overview-xlsx`
and require the existing canExport permission.
When Assets is selected, `overviewAssetTypes` supplies the asset-type selector from current register records (case/space variants deduplicated). `overviewLocationSummary` accepts an optional assetType filter for asset totals only. The same filter is sent to `overview-xlsx`; filtered Excel includes an Asset type column and rejects unknown types. Users ignores assetType; switching view or Reset filters clears the selector. Checks: `node scripts/location-asset-types-smoke.mjs`; isolated API/Excel/browser coverage: `node scripts/location-asset-types-ui-smoke.mjs`.

### Shared asset screens
Add Asset and the per-type import templates use `assetShowsComputerSpecs` and
`assetUsesAdapterSerial` for hardware fields. Adapter serials on new Laptop and
Dock records are stored in Notes. Through 30 December 2026 (Sydney time), users
with record and allocation permissions can change an unassigned Decommissioned
asset to Retired in Edit asset or bulk import's Update existing assets mode.
`canMoveDecommissionedToRetired` is checked by both save paths. The original
decommission record stays visible in the asset's lifecycle history.
The legacy static workbooks in `public/templates` follow the same hardware
field rules. Verify the register, workbooks, and cutoff with
`node scripts/laptop-dock-place-smoke.mjs` in an isolated workspace.

Employee bulk import uses `employeeImportColumns` in `assets/import-templates.ts` and `Import` in `assets-page.tsx`.
`GET /api/assets?format=import-template&kind=employees` generates the private Employees workbook with Instructions and Choices sheets. The dropdowns cover Employee Status, Employee Class, company Work Location, Corp Country and country-dependent Corp State. The workbook is covered by `node scripts/laptop-dock-place-smoke.mjs`.
`bulkImport` kind `employees` takes the HR export with Employee Name, Email,
Employee Status, Employee Class, Job Title, Company Code, Supervisor Name, Work
Location Code, Work Location, Corp State and Corp Country. Email matches existing
employees; rows without Email/Name are skipped ("Missing information"). A blank or
unknown Work Location adds the employee with a row warning (location unset/kept). hrEmployeeStatus /
hrEmploymentType map values; Inactive never bypasses offboarding. The preview
compares each row with the app (`employeeImportFields` â†’ result `changes`) and
lists active people at the file's locations who are missing (`notInFile`, review
only). Supervisor Name becomes the reporting manager: matched by unique employee
name with an email, upserted into asset_reporting_managers, set as
reporting_manager_id (Excel wins over a hand-set manager). Managers are no longer
restricted to the employee's department. The Edit form picker also lists active
employees with an email ("employee:<id>"); saveEmployee turns the pick into a
reporting manager (insertReportingManager, needs canAllocate). HR codes are stored in asset_employees
company_code, work_location_code, corp_state, corp_country. No onboarding
requests are created. Employee imports accept up to 2,000 rows; asset and desktop
register imports remain capped at 1,000. Covered by test:lifecycle.
Contractors can be added without a reporting manager through 10 January 2027
(Sydney time). From 11 January, `saveEmployee` requires a manager for contractors
and HR imports require a unique Supervisor Name match when no manager is saved.
Onboarding transfer also checks the organisation's reporting managers by email
when the contractor's manager has no matching employee record.
The picker and server share `contractorManagerOptional`. Check with
`MANAGER_UI_CHECK=1 npm run test:lifecycle` in an isolated copy.
Employee forms use `assets/reporting-manager-picker.tsx` (one type-ahead datalist over managers and
eligible employees; hidden `reportingManagerId`) to pick a manager or
enter a new manager name/email. `saveEmployee` reuses a matching company
email or calls `saveReportingManager` inside the employee transaction, so a failed
employee save does not leave a new manager behind. New managers inherit the
employee department/location and retain existing manager permissions and limits.

Allocations has a Bulk Assign dialog (`assets/bulk-allocation-dialog.tsx`) with a
downloadable Excel template containing Employee Email, Asset Type, and Serial Number.
The preview is server validated against company-scoped active employees and available
registered assets; users can edit or remove rows and must resolve every row before save.
Saving rechecks the rows in one transaction, creates assignments and the usual grouped
handover records per employee, then sends the existing handover notices. A blank serial
is editable in the preview but cannot identify an asset until filled. Existing assignments,
unknown records, type mismatches, and duplicate serials are not saved.

Assets, employees, allocations, dispatch, activity, reports, and overview
share assets-page.tsx. Inspect the page's view prop, then search "view ===",
initialView, or the matching action in src/app/api/assets/route.ts. For assignments
and returns, search allocation, assign, return, assetTag, and employeeName in
src/lib/assets/asset-management.ts. Trace the matched action to its imported
service. Decommission is an asset action, not a separate page.
The asset detail's Assign action preselects that asset; the shared assignment
dialog remains searchable when opened from other screens.

### Operations and notifications
operations-module-page.tsx is the access/context wrapper. Rendering and fetches
live in operations-page.tsx, which uses /api/operations for several kinds. Search
OperationKind, Notifications, Stocktakes, Repairs, or Handovers. Notification
data and read actions are in listOperations, markNotificationRead, and
generateWarrantyNotifications in src/lib/operations/asset-operations.ts. Start
at scripts/notification-worker.mjs for delivery problems.
Repair intake asset search is in RepairForm in operations-page.tsx; the repairs
list also uses the page-level Search repairs filter.

### Outlook review for Dispatch and Handovers

The employee confirmation draft in Handovers also offers **Send directly**. `sendPreparedHandoverLink` validates the reviewed recipient and current link, then uses the organisation's configured handover mail transport. History records the attempt and the transport result. Reopening a draft through Outlook remains a manual action, and the staff copy is separate.

Dispatch creation, editing and completion and grouped handover creation and reissue offer an authenticated copy-and-paste flow through OutlookEmailDialog. These screens opt into draftOnly on their existing write commands. That mode reuses the existing mail templates, skips server delivery and leaves automatic delivery status unchanged. Dispatch completion prepares shipment, employee confirmation and staff drafts where recipients exist. Only the employee draft includes the confirmation link. The reviewHandoverStaffEmail command can reopen the staff copy without changing the link. Reissuing a handover link invalidates the previous link. Draft responses are private and no-store. The OutlookEmailDialog send link attempts the Outlook app first. If the page stays active, it attempts to open Outlook on the web in a separate tab. The direct web link is always available if a browser prompt or pop-up setting interrupts the handoff. Both links omit email data. The test:dispatch suite covers manual and automatic paths.

### Handovers
Administration → Organisation Settings → Email notifications controls automatic
employee confirmation links for newly issued handovers. The company setting
`assignmentEmailsEnabled` defaults to On and is saved through PUT /api/settings.
`notifyIssuedHandover` records paused deliveries as link_not_sent and sends
staff copies. Skipped links are never queued. Manual sends and reissues stay
available. Covered by `npm run test:dispatch`.

One grouped handover per issue: asset_handover_requests + asset_handover_items
(allocations) + asset_handover_events (immutable history), schema in
src/core/database/migrations/handover-requests.ts. issueHandover groups
allocations and is called by createHandover (Handovers page), the assets route
`assign`/M365 assign (assignM365Assets) and `completeDispatch`. Temporary means
the allocation has expected_return_at; makeHandoverDevicePermanent clears it.
The confirmation link goes only to the employee and is never queued; IT support
(companies.it_support_email, Organisation settings) and the reporting manager
get sendNotice copies without it. Public /api/handover checks grouped tokens
first, then legacy asset_handovers, and is throttled by allowPublicRequest.
Those copies include asset tag, type, brand/model, serial, and return status;
the per-recipient outbox fallback is assembled in deliverNotice.
Worker alerts: unconfirmed handovers and overdue temporary devices.

### Microsoft SSO versus integrations

Security setup and production acceptance: `docs/microsoft-integration-security.md`.
`mailboxConfig` releases Graph mailbox credentials only to the company matching
`ONBOARDING_COMPANY_SLUG` / `OFFBOARDING_COMPANY_SLUG`, even when another company
has saved enabled mailbox settings. Missing ownership disables Graph sending and
intake. SMTP retains its separate `SMTP_COMPANY_SLUG` gate. Regression:
`node scripts/microsoft-mail-smoke.mjs` (in-memory DB, mocked network).
SSO starts in the login page/form, then
src/app/api/auth/microsoft/start/route.ts â†’
src/app/api/auth/microsoft/callback/route.ts â†’ src/lib/auth/microsoft-auth.ts.
Search microsoftSsoEnabled, beginMicrosoftLogin, and completeMicrosoftLogin.
Directory sync, Intune, Teams, mail, and M365 user management use the separate
Microsoft rows above. Auth/permission changes always require FULL.

### Sign-in welcome video
Every successful local sign-in and Microsoft SSO callback checks the user's
`user_profiles.welcome_video_enabled` preference. It defaults on for existing
and new users; users can turn it off or on from `/profile`. When enabled, users
who must set a permanent password first are sent to the protected `/welcome`
screen after completing that step. Verified invitations retain their
first-login welcome flow. The screen plays `/api/settings/welcome-video`, which
serves the authenticated user's organisation-specific MP4 from SQLite or the
built-in `public/first-login-welcome.mp4` when no custom video is configured.
Company administrators can upload an MP4 up to 10 MB or restore the built-in
clip from `/admin/settings`; uploads are validated and audited, and the endpoint
supports byte ranges for browser playback. The video plays muted across the full
browser viewport without native timeline controls;
playback completion and Skip continue to the user's normal role-based sign-in
destination. Reduced-motion preferences prevent autoplay and offer an explicit
Play button; playback errors show a message and keep the user on the welcome
screen.

## Bounded investigation

Run from the application root. Examples:

    rg -n 'ExecutiveHome|/api/assets' src/components/assets/assets-page.tsx
    rg -n 'Notifications|/api/operations' src/components/operations/operations-page.tsx
    rg -n 'allocation|assign|return' src/app/api/assets/route.ts
    rg -n 'beginMicrosoftLogin|completeMicrosoftLogin' src/lib/auth/microsoft-auth.ts
    Get-Content -LiteralPath 'src/components/assets/assets-page.tsx' | Select-Object -Skip 650 -First 50

Choose the bounded read from search results; the example offset is not a stable
reference. Follow imports/callers only as needed to trace the flow. For background
problems start with the worker, then its service and relevant health check.
Never inspect secrets or database contents to navigate the code. Skip generated,
dependency, and release folders as specified in AGENTS.md.

## Maintenance

Update this map in the same change when primary components, APIs, services, CSS,
test commands, or feature flows change. Verify paths and commands from disk; use
symbols/search anchors instead of stored line numbers. Keep feature locations
here and architecture explanations in codebase-guide.md.

Reporting manager manual entry: `ReportingManagerPicker` is shared by employee and dispatch create/edit forms. `resolveReportingManager` in `assets/asset-management.ts` validates and reuses company-scoped managers or creates one inside the enclosing transaction. Dispatch selections do not change the employee manager. Administration uses `administration/reporting-manager-details.tsx` and `saveReportingManager` to edit saved names/emails with version checks; historical dispatch snapshots remain unchanged. Regression: `test:dispatch`.

Asset procurement: the Approved vendor selector is optional for create/edit (including when Administration has no vendors). All procurement, warranty and lifecycle finance fields are optional for new and existing assets; supplied values retain their existing validation. `saveAsset` validates an approved vendor only when supplied.

Asset review: `getAssetManagement` uses `registeredAssetModelCheck` in `assets/desktop-register.ts` to match imported models against the current company catalog. It accepts an optional matching brand prefix, case and spacing differences, and legacy unbranded entries. `assetWarnings` hides resolved model warnings without changing import history. The asset detail warranty card uses `getWarrantyStatus` in `dashboard/warranty-summary.ts`: under 60 days (including expired) red, 60 days through one calendar year orange, over one year green, missing/invalid neutral. Dates use the Sydney calendar. Regression: `node scripts/asset-review-warranty-smoke.mjs`; isolated API/browser coverage and screenshots: `node scripts/asset-model-warranty-ui-smoke.mjs`.

Serial and barcode casing: manufacturer serial numbers, barcodes and stocktake scan codes are saved uppercase (`saveAsset`, import, `recordStocktakeObservation`, observation edits). Reads and the application export uppercase them too, so older stored values display uppercase without rewriting data; the `uppercase` class handles form inputs. When an asset has a barcode, `saveManagedAsset` uses it as the asset tag on create and edit; otherwise it preserves or generates the existing tag.

Initial asset rollout: `saveAsset` and the asset form permit missing identity, procurement, warranty and hardware details; provided reference IDs/dates/numbers remain validated. Incomplete new records without a barcode use their unique system asset ID as the tag. Edit asset/employee submissions include expectedVersion; tags follow a supplied barcode and otherwise remain preserved, with concurrency protection unchanged. Tighten requirements only on a later explicit change, with no automatic date cutoff.

Manual retirement: The Status dropdown in `assets-page.tsx` offers Retired when registering a device or editing an unassigned Instock device with allocation permission. `saveManagedAsset` enforces the transition and records the change in the asset audit log. Retired devices remain in the register at their recorded location and are unavailable for assignment. Check: `npm run test:lifecycle`.

Asset model dropdown: `modelsForBrand` in `assets/asset-specs.ts` merges all case/whitespace variants of the selected brand plus legacy unbranded models, deduplicated and sorted. Add/edit uses the full company-scoped Administration catalog, without a result limit or asset-type guesses. Regression: `node scripts/asset-model-options-smoke.mjs`.

Monitor, Keyboard and Mouse model numbers are optional in Assets, bulk-import templates and validation, and Stocktake photo entry. Bulk import validates a supplied model against the selected brand. New monitors require a manufacturer serial number, while existing monitors can be matched by serial or barcode. Existing monitors without a serial number can still be edited.

Stocktake photo review uses StocktakeModelField to search models by brand from the organisation catalogue. StocktakePhotoText lets users select and copy OCR text from processed photos. The private stocktake photo response includes the stored OCR text, which is preserved when a result is saved or manually matched. Save errors appear beside Update stock and keep the submitted fields available for correction. The operations smoke test checks catalogue selection, OCR copying and a successful retry after an unlisted model is rejected.

Stocktake photo classification uses lenovoBoxSerials in operations/device-label.ts for ThinkVision monitors, keyboard combos and ThinkPad docks. It reads split S/N lines and combined part and serial codes. Conflicts require confirmation and near matches preserve the scanned value. Check with test:device-label.

Asset register Employee column replaces the former Asset Owner column in `assets-page.tsx`. `currentEmployees` uses the full company-scoped allocations data keyed by asset ID, excluding returned allocations, so filtered asset rows still show the current employee. Assets without an active allocation display Unassigned. Stored asset ownership, edit/import fields, exports and assignment history are unchanged. Regression and responsive screenshots: `node scripts/asset-register-employee-smoke.mjs` (fresh disposable database).

Asset Place: The Assets register table in `assets-page.tsx` omits the Place column for every device type. `assets/place-policy.mjs` excludes Laptop and Dock from the Instock/Office/Home field. Forms/details hide it, asset reads and mixed exports leave it blank, and type-only reports omit its column. Saved legacy values and audit/import history remain intact; exempt inputs are ignored. Place warnings are suppressed only for those types. Financial views do not use asset Place; geographic Place/site filters are separate.

Asset detail: `AssetLifecycleDetails` shows Adapter serial number in the summary. `adapterSerialFromNotes` reads the labels used by current and historical imports, including the historical CLI's middle-dot-delimited Notes. Missing values show Not recorded. `node scripts/laptop-dock-place-smoke.mjs` verifies the card using a disposable database.

Asset Bulk Import: `Import` in `assets-page.tsx` reads Excel and CSV against `assetImportColumns` in `assets/import-templates.ts`. `GET /api/assets?format=import-template&assetType=…` requires asset management permission and generates a private workbook using `assetImportWorkbook` and the current company catalogue. `columnsForAssetType` supplies the download layout and the matching Choices field guide. Desktop and Laptop include storage and computer specifications. Dock and Laptop include Adapter Serial Number. The workbook uses light-blue Assets headings and places the field guide alongside the named dropdown lists on Choices. Status and Condition are selectable in every template. Retired is offered in every asset template. In the app, the manual Decommission action records Decommissioned status. The separate offline historical CLI is outside this upload workflow. `importAssetTypes` supplies the Desktop, Laptop, Monitor, Keyboard, Dock, Headset and Mouse templates. Headers include Model Number, Adapter Serial Number (stored in asset Notes), optional Employee Email, and optional S.NO (ignored on upload). Older Model and Place columns remain readable. `validateAssetImportChoices` checks the catalogue, device type and currencies for newly registered devices. `asset-import-assignment.ts` resolves Employee Email against active employees in the signed-in company and checks device availability. An importer with allocation permission can assign an existing unallocated Instock or Reserved device by serial or barcode, or register and assign a new Instock device in one transaction. Bulk import releases a reservation and records the new allocation atomically. Existing assignments to another employee surface the current name when available. Rows already assigned to the intended employee are skipped. Preview rolls back writes, and a commit with errors rolls back the batch. This workflow records the allocation without issuing a handover. Update existing assets mode uses `planAssetImportUpdate` to preview and apply changes to Processor, RAM, Description, Condition, Location and storage, plus a reviewed transition from unassigned Instock to Retired. Retirement requires allocation permission and a blank Employee Email. A new Location must be registered for the signed-in organisation. Use one row per asset. Both identifiers must resolve to the same asset if supplied. An Employee Email assigns an unallocated Instock or Reserved device to an active employee when the importer has allocation permission. For a device with a current assignment, a supplied email must match its assignee. Blank cells keep existing values. Confirmation checks the reviewed asset revision and proposed recipient, and commits audited edits and assignments atomically. The separate legacy `desktopImport` recognises original desktop-register files. Legacy retirement and decommission labels are imported as Retired with the original source status preserved. Checks: `node scripts/place-policy-smoke.mjs`, `node scripts/laptop-dock-place-smoke.mjs`, `node scripts/laptop-import-smoke.mjs`.

### Scheduled inventory report

Organisation Settings saves a company-scoped delivery schedule and Reports saves the inventory scope. Delivery starts disabled. The scheduled delivery switch on Reports saves immediately for an existing valid recipient list or opens the email editor for setup. Send now posts format=email to /api/scheduled-inventory-report with a single eligible address, revision and request ID. It sends the saved workbook through the existing company transport and records an audit claim and outcome independently of scheduled deliveries. Schedules support daily, weekly and monthly recurrence in the selected timezone and use the last day for short months. The Reports picker reads the configured regions, countries and brands. `ReportEditor` shows an expanded, collapsible model list under Models for each selected brand. Models come from the company's asset register and brand-linked catalogue. A selected brand includes all its models unless the user narrows it under Models. Saved reports without model filters continue to include all models. Workbook preview, download and the notification worker share the same filters and use real completed stocktake dates, with mixed or incomplete currency totals left blank.

Organisation admins manage the report. Recipients must be verified active company users with report access and financial access when Cost or Value is included. The worker rechecks access and the saved revision when it claims each recipient. An already-started transport request can complete after a later change. Each recipient is claimed once per local occurrence, with same-day catch-up and a bounded number of attempts per worker cycle. Ambiguous transport failures are recorded for the administrator and are not automatically re-sent. SMTP mode uses the scoped company relay and optional `SMTP_INVENTORY_FROM` sender, falling back to `SMTP_FROM`. Graph mode uses the company's enabled onboarding sending mailbox and accepts attachments up to 2.5 MiB. Both reuse the existing transport configuration.

Isolated smoke check: run `node scripts/scheduled-inventory-report-smoke.mjs` with `SCHEDULED_INVENTORY_ISOLATED_TEST=1` from a disposable application copy without environment files. Set `PLAYWRIGHT_CHANNEL` to capture the browser checks and screenshots. Email is mocked.

### SMTP workflow delivery

Shared SMTP configuration and sending: smtpSettings / sendSmtpEmail in src/lib/microsoft/microsoft-mail.mjs, also used by src/lib/email/mailer.ts and scripts/notification-worker.mjs. WORKFLOW_MAIL_TRANSPORT=smtp opts workflow delivery into SMTP; otherwise existing Graph delivery remains. SMTP_COMPANY_SLUG must match the active organisation slug. SMTP_ONBOARDING_ENABLED / SMTP_OFFBOARDING_ENABLED explicitly control sending for that organisation (override Administration send flags in SMTP mode; mailbox sync is unchanged). Dispatch and handovers use the onboarding sending gate, with SMTP_DISPATCH_FROM and SMTP_HANDOVER_FROM overrides. Other senders: SMTP_ONBOARDING_FROM, SMTP_OFFBOARDING_FROM, falling back to SMTP_FROM. Account invitation/password-reset emails use SMTP_FROM and recipient user addresses. SMTP_AUTH=false allows a trusted relay without credentials. SMTP_REQUIRE_TLS defaults true; false explicitly permits plaintext internal relay delivery only without authentication. No certificate verification bypass. Check: node scripts/smtp-workflow-smoke.mjs (mock transport, in-memory database, no external delivery).
