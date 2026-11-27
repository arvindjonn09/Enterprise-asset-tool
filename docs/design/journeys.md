# User journeys: current and target

Author: `ux-designer`. Date: 2026-11-17. Inputs: `docs/product/positioning.md` (personas P1–P4, E), `docs/product/requirements.md` (PRD IDs), `docs/product/roadmap.md`, `docs/research/2026-11-17-competitive-landscape.md` (§2 buyer jobs, §4 differentiators), `docs/CODEMAP.md`, bounded reads of `src/components/`, `src/app/(pages)/`, `src/app/layout.tsx`, `src/app/manifest.ts`, `src/lib/auth/page-auth.ts`, `src/lib/auth/permissions.ts`.
Labels: `CONFIRMED` (file or source cited), `PROPOSED` (design recommendation), `ASSUMED` (unverified).

Companion documents: `ia-navigation.md` (where each step lives), `screen-states.md` (every state of each screen), `design-system.md` (tokens and the white-label mechanism), `accessibility-checklist.md` (WCAG 2.2 AA per screen).

## 0. How to read this document

Each journey is a table: step, what happens today (`CONFIRMED` from code), what should happen (`PROPOSED`), the PRD the step satisfies, and the owning agent. "Today" is the de-branded application as it is in this repository; nothing below describes a feature that exists unless a file is cited.

Personas (from `positioning.md` §3, `CONFIRMED`):
- **P1 IT Operations Manager**: daily owner of the fleet; uses Assets, Allocations, Handovers, Dispatch, Stocktakes, Repairs, Onboarding/Offboarding, M365 users, Reports.
- **P2 CISO / Security Lead**: approver; uses Administration, Activity/audit, SSO and MFA policy, backup/restore.
- **P3 Finance Controller**: uses Financials, Reports, the Power BI token; often has the `financial` role, which the app redirects to `/financials` (`CONFIRMED` `src/lib/auth/page-auth.ts` `requireAuthenticatedAppAccess`).
- **P4 Procurement / Legal / Privacy**: reads public pages and the evidence pack; rarely signs in.
- **E Employee**: confirms device receipt from an emailed link without a login (`CONFIRMED` `src/components/public/public-handover.tsx`, `src/app/(pages)/handover/page.tsx`).

Roles that shape every journey (`CONFIRMED` `src/lib/auth/permissions.ts` `permissionsByRole`): `company_admin`, `lead`, `engineer`, `read_only`, `auditor`, `it_team`, `financial`. Administration pages are reachable only by `company_admin` and `lead`; everyone else receives the 404 route state (`CONFIRMED` `src/app/(pages)/admin/page.tsx` calls `notFound()`).

## 1. First run and instance onboarding (P1 with P2)

Trigger: the vendor provisions a private instance (PRD-050) and hands the administrator a sign-in. Goal: a trusted, branded, locale-correct instance with the first users and the first real records, in under an hour, with no sample data (AGENTS.md first priority).

| # | Step | Today (`CONFIRMED`) | Target (`PROPOSED`) | PRD | Owner |
| --- | --- | --- | --- | --- | --- |
| 1.1 | Receive instance | Fresh installs prompt for organisation, administrator email and port (`docs/CODEMAP.md` Docker row); production start creates the bootstrap admin (`src/instrumentation.ts`, AGENTS.md) | Provisioning takes organisation name, admin email, region, domain; the first sign-in email names the organisation and region, never the vendor | PRD-050, PRD-021 | `saas-architect`, `technical-writer` |
| 1.2 | First sign-in | Login shows "Sign in" with "Access your organisation's asset workspace."; brand name is the literal "Asset Management" (`src/components/auth/login-form.tsx` `brandName="Asset Management"`); forced password change (`page-auth.ts` `mustChangePassword`); welcome video plays after sign-in (CODEMAP "Sign-in welcome video") | Login shows the organisation name from settings and the configured logo; the bootstrap admin must enrol MFA before anything else (no grace: PRD-005 AC1); welcome video stays optional and skippable | PRD-031, PRD-004, PRD-005 | `frontend-engineer`, `backend-data-engineer` |
| 1.3 | Setup checklist | Home renders the executive overview immediately; empty sections read "No inventory recorded in this scope." (`src/components/dashboard/executive-home.tsx` `eo-empty`) | Until the instance has ≥1 asset and ≥1 non-bootstrap user, Home shows a **first-run checklist** instead of metrics: Organisation details → Locale → Branding → Sign-in (SSO/MFA) → Connect Microsoft 365 → Import assets → Invite people. Each item links to its screen and shows done/not done from real settings. No placeholder numbers, no sample rows | PRD-030, 031, 001/002, 004, 003 | `frontend-engineer` |
| 1.4 | Organisation details | `/admin/settings`: name, timezone (free-text input with placeholder), warranty reminder days, digest time, cadence, alert toggles, IT support email, welcome video (`src/components/administration/organisation-settings.tsx`) | Same screen; timezone becomes a searchable IANA picker; add `defaultCurrency` and `dateFormat`; preview line "Dates will show as 17 Nov 2026, 14:05 (Europe/Berlin)" rendered from the chosen values | PRD-030 | `frontend-engineer`, `backend-data-engineer` |
| 1.5 | Branding | Logo is `/logo.png` with fallback initials "AM" (`src/components/shared/product-brand.tsx`); manifest name "Asset Management", `theme_color` `#0055B9` (`src/app/manifest.ts`); page title template "%s · Asset Management" (`src/app/layout.tsx`) | New `/admin/branding`: name, logo upload (validated like help uploads), accent colour with live contrast check and safe fallback, support contact; applies to sidebar, login, public handover, emails, manifest, page titles, Windows client title. See `design-system.md` §6 | PRD-031 | `frontend-engineer`, `backend-data-engineer` |
| 1.6 | Sign-in policy | Entra SSO link appears when configured; divider copy "or use the emergency local account" (`login-form.tsx`) | `/admin/security`: choose providers (Entra default, SAML, generic OIDC), "Require SSO", MFA policy with grace period, designated break-glass account; the login divider copy stays, because it already frames local login as emergency use | PRD-001, 002, 004, 005 | `backend-data-engineer`, `frontend-engineer` |
| 1.7 | Connect Microsoft 365 | Journey 2 | Journey 2 | PRD-002, 003, 070 | — |
| 1.8 | Import assets and people | Excel import dialogs from the Assets page; asset and desktop-register imports cap at 1,000 rows, employees at 2,000 (CODEMAP "Shared asset screens"); preview shows per-row warnings | Keep the preview-then-commit pattern; add "Create register records from Intune devices" as the second import path (PRD-070 AC2, user-initiated only); state the caps in the dialog before upload | PRD-070, PRD-010 | `frontend-engineer` |
| 1.9 | Invite people | Administration → users: create user, setup link shown on screen (`user-administration.tsx` "Setup link for …") | Keep; add SCIM as the recommended path with a "Provisioned by your identity provider" badge on users that SCIM manages; such users have no Delete button (PRD-003 AC4) | PRD-003 | `frontend-engineer` |
| 1.10 | Verify | None | Checklist completes; Home switches to the executive overview; "Managed assets: N" appears in Administration (PRD-033) | PRD-033 | `frontend-engineer` |

Demo note (`PROPOSED`): the checklist is the first thing a buyer sees in a trial instance. It must never show invented counts; "0 assets" with an import button is the honest state and reads as intentional when the checklist frames it.

## 2. Connect Microsoft 365 (P1, approved by P2)

Goal: sign-in, directory, Intune reconciliation, Teams alerts and mailbox intake working with the customer's own tenant, with every credential entered by the customer and never shown again.

| # | Step | Today (`CONFIRMED`) | Target (`PROPOSED`) | PRD | Owner |
| --- | --- | --- | --- | --- | --- |
| 2.1 | Entry | Integration administration lives inside `/admin` (`src/components/microsoft/integration-administration.tsx`); readiness badges exist (`integration-badges`, "Integration readiness"); mailbox rows carry tenant ID, client ID, secret-configured flag, last sync, last error | A dedicated `/admin/integrations/microsoft` page with a four-stage stepper: **Sign-in** (Entra OIDC), **Directory** (user sync), **Devices** (Intune reconciliation, stale threshold), **Notifications** (Teams workflow URL, mailboxes). Each stage has a status chip (Not configured / Configured, untested / Connected / Error) fed by the existing `lastSyncAt` and `lastError` | PRD-002 AC2 (Entra remains default), PRD-032 | `frontend-engineer` |
| 2.2 | Enter credentials | Fields for tenant ID and client ID; secrets are write-only (`secretConfigured`) | Keep write-only secrets; show "Secret saved on {date}. Replace" rather than a value; never echo tenant IDs in error text that could be copied into tickets | PRD-002 AC3 | `frontend-engineer` |
| 2.3 | Test | Status copy "Connection setup is incomplete." / "Not yet connected" | A **Test connection** action per stage that runs the existing worker check on demand and reports the Graph permission that failed by name | PRD-002 | `backend-data-engineer` |
| 2.4 | First sync | Sync runs through `scripts/microsoft-sync.mjs` on the worker loop (CODEMAP workers) | "Sync now" button with a progress line and a result summary: users matched / created / needing review; devices matched / Intune-only / register-only (the PRD-070 drift report, reused) | PRD-070 | `backend-data-engineer`, `frontend-engineer` |
| 2.5 | Review findings | Findings list with Resolve / Ignore / Reopen (`integration-administration.tsx`) | Keep; group by kind; add "Create register record" on Intune-only findings (PRD-070 AC2) | PRD-070 | `frontend-engineer` |
| 2.6 | Leaver trigger | Not present | Toggle "Open offboarding when an Entra account is disabled" with the explanation that nothing is deleted or reassigned automatically | PRD-071 | `backend-data-engineer` |
| 2.7 | Outbound | Teams workflow URL via environment (CODEMAP) | Webhooks page under Integrations: endpoint, secret, event catalogue, delivery log with redeliver | PRD-012 | `backend-data-engineer`, `frontend-engineer` |

Decision needed (see §9): whether Entra SSO configuration moves into `/admin/security` (with SAML/OIDC) or stays with the Microsoft integration page. Recommended default: **sign-in providers live under Security; directory/Intune/Teams/mail live under Integrations**, with cross-links, because P2 reviews sign-in policy and P1 runs integrations.

## 3. Daily asset work (P1, `it_team`, `engineer`)

All of these share `src/components/assets/assets-page.tsx` through the `view` prop (`overview | employees | assets | allocations | dispatch | activity | reports`, `CONFIRMED` `export type View`). The page loads the whole company dataset from `/api/assets` and filters, searches and paginates on the client (25 rows per page, `CONFIRMED` `pageSize = 25`; no `LIMIT`/cursor in `src/lib/assets/asset-management.ts` or `src/app/api/assets/route.ts` by grep). That is the ceiling `ia-navigation.md` §3 removes.

### 3.1 Register an asset

| # | Step | Today (`CONFIRMED`) | Target (`PROPOSED`) | PRD | Owner |
| --- | --- | --- | --- | --- | --- |
| 3.1.1 | Open | `/assets` → "Asset register" heading, search box "Search current view…" with Ctrl + K focus (`assets-page.tsx` `focusSearch`), filter panel with per-field selects and an active-filter count (`asset-filters.tsx`) | Same entry; search becomes server-side and typed (see `ia-navigation.md` §4) | PRD-010 (API parity) | `frontend-engineer` |
| 3.1.2 | Create | Add Asset dialog (`AccessibleDialog`); identity, procurement, warranty and hardware fields optional; a barcode becomes the tag, otherwise the system ID (CODEMAP "Initial asset rollout", "Serial and barcode casing") | Keep the lenient model; group optional fields behind "Add procurement details" and "Add warranty" disclosures so the minimum form is serial + type + location; currency defaults to the instance currency | PRD-030 | `frontend-engineer` |
| 3.1.3 | Import | Excel import with preview and per-row warnings; caps 1,000 (assets) | Keep; show the cap and the template link before file selection; after commit, show "N created, M updated, K skipped" with a link to the skipped rows | — | `frontend-engineer` |
| 3.1.4 | From Intune | Reconciliation columns exist (`intune_device_id` etc., `src/lib/microsoft/microsoft-integration.ts`) | Drift report row → "Create record" pre-fills serial, model, OS; never automatic | PRD-070 | `backend-data-engineer` |
| 3.1.5 | Scan | `/scan` redirects to `/assets` (CODEMAP Assets row) | Native scan page, Later | PRD-103 | `frontend-engineer` |

### 3.2 Assign and return

| # | Step | Today (`CONFIRMED`) | Target (`PROPOSED`) | PRD | Owner |
| --- | --- | --- | --- | --- | --- |
| 3.2.1 | Assign one | "Assign Asset" primary action on every asset view; asset detail preselects the asset (CODEMAP "Shared asset screens"); creates a grouped handover and emails the employee the confirmation link (CODEMAP Handovers) | Keep; after save, the success notice names the next step: "Handover sent to {employee}. Waiting for confirmation." with a link to the handover | — | `frontend-engineer` |
| 3.2.2 | Assign many | Bulk Assign dialog with Excel template, server-validated preview, every row must be resolved (`bulk-allocation-dialog.tsx`) | Keep as the model for all bulk actions; add selection-based bulk assign from the list (select rows → Assign) that opens the same preview | — | `frontend-engineer` |
| 3.2.3 | Temporary loan | Expected return date marks a temporary allocation; worker alerts when overdue (CODEMAP Handovers) | Keep; show "Due back {date}" pill on the asset and employee | PRD-030 (time zone) | `frontend-engineer` |
| 3.2.4 | Return | "Return Asset" action; return locations from Organisation settings (CODEMAP `return-locations.ts`) | Keep; returns from the offboarding screen pre-fill the leaver's devices | PRD-071 | `frontend-engineer` |
| 3.2.5 | API parity | None | Every assign/return is also `/api/v1/allocations` so service-desk tickets can do the same; the UI shows "via API token {name}" in Activity for those events | PRD-010, PRD-012 | `backend-data-engineer` |

### 3.3 Stocktake

| # | Step | Today (`CONFIRMED`) | Target (`PROPOSED`) | PRD | Owner |
| --- | --- | --- | --- | --- | --- |
| 3.3.1 | Create campaign | `/stocktakes`: empty state "No stocktakes yet — Create a location campaign to establish what is present and what is missing." (`operations-page.tsx` `Empty`) | Keep the copy; add expected-count and progress bar per location on the list | — | `frontend-engineer` |
| 3.3.2 | Scan on site | Observation entry with uppercase scan codes; offline queue with "Offline: captures are saved on this tablet and will sync when reconnected." and queued counts (`operations-page.tsx` `queuedStocktakeItems`) | Keep; show a persistent "N captures waiting to sync" chip in the page header, not only in the transient message | — | `frontend-engineer` |
| 3.3.3 | Photo evidence | Camera capture with frame-quality guidance (`stocktake-photo-batch.tsx` `qualityMessages`, `aria-live`), upload progress "Uploading n of m…", fallback to file upload when the camera is blocked | Keep; the blocked-camera copy currently names Android settings; make it platform-neutral with a platform-specific hint line | PRD-042 | `frontend-engineer` |
| 3.3.4 | Unregistered device | Message links to "Add this device's details" (opens the asset dialog with the barcode and location) | Keep | — | — |
| 3.3.5 | Close and evidence | Stocktake detail at `/stocktakes/[stocktakeId]` | Add "Export evidence" (xlsx + photo manifest) using `export_asset_reports` so auditors get one file | PRD-042 (auditor), research §7 item 10 | `backend-data-engineer` |

### 3.4 Repair

| # | Step | Today (`CONFIRMED`) | Target (`PROPOSED`) | PRD | Owner |
| --- | --- | --- | --- | --- | --- |
| 3.4.1 | Intake | `RepairForm` with asset search; per-repair currency from `repairCurrencies`; cost visible only with `view_asset_financials` (CODEMAP Stocktakes/repairs) | Keep; currency defaults to the asset's purchase currency, then the instance default (PRD-030 AC2) | PRD-030 | `backend-data-engineer` |
| 3.4.2 | Track | Repair events on the asset lifecycle timeline | Keep; add vendor and expected return fields to the list filters | PRD-061 (vendor) | `frontend-engineer` |

### 3.5 Dispatch

| # | Step | Today (`CONFIRMED`) | Target (`PROPOSED`) | PRD | Owner |
| --- | --- | --- | --- | --- | --- |
| 3.5.1 | Create | Dispatch view; employee lookup "Search by employee name or ID"; couriers from Administration | Keep | — | — |
| 3.5.2 | Pack and print | `/dispatch/[id]/print` packing slip (`print.css`) | Packing slip carries the organisation logo and name from branding settings | PRD-031 | `frontend-engineer` |
| 3.5.3 | Complete | "Mark Dispatch Complete" dialog → `completeDispatch` issues the handover (CODEMAP Handovers) | Keep | — | — |

## 4. People onboarding and offboarding with employee-confirmed handover (P1, E)

This is the differentiator the research could not find natively in any top-four comparator (`CONFIRMED` research §4 row "Employee-confirmed handover"). The demo should make the employee's side visible.

| # | Step | Today (`CONFIRMED`) | Target (`PROPOSED`) | PRD | Owner |
| --- | --- | --- | --- | --- | --- |
| 4.1 | Joiner intake | Mailbox intake or manual "Add request" (`onboarding-page.tsx`, `AccessibleDialog`); "No People record linked yet" until transfer; transfer creates the People record | Keep; the detail dialog gains a step indicator: Requested → Reviewed → Transferred → Devices issued → Confirmed | — | `frontend-engineer` |
| 4.2 | Issue devices | Assign from People or M365 users ("Assign assets to {user}", `m365-users-page.tsx`); grouped handover created; confirmation link emailed to the employee only; IT support and manager get copies without the link (CODEMAP Handovers) | Keep the security property (link only to the employee). Email template uses organisation name, logo and support contact | PRD-031 | `frontend-engineer`, `backend-data-engineer` |
| 4.3 | Employee confirms | Public page: "Secure confirmation — Did you receive these devices?"; accept or report a problem; result "Response recorded"; `referrer: no-referrer` on the route (`handover/page.tsx`); brand shows the literal default name (`<ProductBrand />` without `name`) | Same flow with the organisation's name and logo, a device list with photos where available, and an explicit "This link is only for {first name}" line. Meets WCAG 2.2 Accessible Authentication: no login, no cognitive test | PRD-031, PRD-042 AC1 | `frontend-engineer` |
| 4.4 | IT sees status | Handover workspace with resend and events (`handover-workspace.tsx`); worker alerts on unconfirmed handovers | Status timeline on the asset and on the employee; unconfirmed > 3 days surfaces on Home priorities (already derived there) | PRD-012 (`handover.confirmed` event) | `frontend-engineer` |
| 4.5 | Leaver intake | Offboarding records with "Send return instructions" (queued) and review/edit (`offboarding-page.tsx`) | Add Entra-disabled trigger that opens the record automatically with unreturned devices listed | PRD-071 | `backend-data-engineer` |
| 4.6 | Recover devices | Unreturned-device alerts and Teams notice (CODEMAP) | Return action from the offboarding record returns several devices in one dialog; `offboarding.unreturned_devices` webhook to the service desk | PRD-012 | `frontend-engineer`, `backend-data-engineer` |
| 4.7 | Close | Status becomes completed; history immutable | Keep; show "Recovered N of M devices in D days" on the record as the audit figure P1 measures (positioning §3 P1 metric) | — | `frontend-engineer` |

## 5. Reporting and finance (P3, auditor)

| # | Step | Today (`CONFIRMED`) | Target (`PROPOSED`) | PRD | Owner |
| --- | --- | --- | --- | --- | --- |
| 5.1 | Reports | `/reports`: report builder and xlsx exports; permission message "You do not have permission to export reports." (`report-builder.tsx`); people reports | Keep; add "Saved views → Export this view" so any filtered list is one click from Excel | — | `frontend-engineer` |
| 5.2 | Financials | `/financials` with year selector; toolbar states "All amounts in USD · invoice-date basis" (literal, `financial-intelligence-page.tsx`); loading `aria-live`, error `role="alert"` | Currency and date format from instance settings; budgets, TCO, vendor spend unchanged; depreciation and contracts added in Next | PRD-030, PRD-060, PRD-061 | `frontend-engineer`, `backend-data-engineer` |
| 5.3 | Power BI | Per-company bearer token (`src/lib/reporting/reporting-auth.ts`) | Token management UI shared with API tokens (Journey 7.3); finance dataset documented | PRD-062, PRD-010 | `backend-data-engineer`, `technical-writer` |
| 5.4 | Finance-only user | `financial` role is redirected to `/financials`; navigation shows only Financials and Help (`app-navigation.ts` `financialOnly`) | Keep; add Reports (finance subset) to that navigation when PRD-062 ships | PRD-062 | `frontend-engineer` |

## 6. Administration (P2, `company_admin`; `lead` read-mostly)

| # | Step | Today (`CONFIRMED`) | Target (`PROPOSED`) | PRD | Owner |
| --- | --- | --- | --- | --- | --- |
| 6.1 | Users | One long page: users (deactivate/reactivate/delete with `window.confirm`), setup links, organisation lists (vendor employees, couriers, reporting managers), integration administration (`user-administration.tsx` ~1.2k lines) | Split into an Administration hub with sections (see `ia-navigation.md` §2.3); destructive actions use the dialog confirmation pattern (`screen-states.md` §1) | — | `frontend-engineer` |
| 6.2 | Organisation | `/admin/settings` (Journey 1.4) | Adds locale and shows read-only region and "Managed assets: N (excludes decommissioned)" | PRD-021, PRD-030, PRD-033 | `frontend-engineer` |
| 6.3 | Backup/restore | Restore flow in Organisation settings (`src/lib/database/database-restore.ts`) | Shows encryption status, last successful backup, last restore test date (evidence P2 asks for) | PRD-020, PRD-021 | `frontend-engineer`, `saas-architect` |
| 6.4 | Audit | Activity merges allocation history with audit events for `view_asset_audit` (CODEMAP Activity row) | Filters by actor, entity, action, date; export; SIEM push later | PRD-081 | `backend-data-engineer` |

## 7. Now-roadmap flows (new)

### 7.1 SSO enrolment (P2 configures; everyone signs in)

| # | Step | Target (`PROPOSED`) | PRD |
| --- | --- | --- | --- |
| 7.1.1 | Add provider | `/admin/security` → "Add sign-in provider": Entra (pre-filled when the integration is configured), SAML (upload metadata XML or paste entity ID, SSO URL, certificate), OIDC (issuer, client ID, secret). Secrets write-only | PRD-001 AC1, PRD-002 AC1 |
| 7.1.2 | Test | "Test sign-in" opens the IdP in a new window with the administrator's own account; result shows the asserted email and the matched role | PRD-001 AC3 |
| 7.1.3 | Map users | Choose: reject unmatched users (default), or just-in-time create as `read_only`; show the example "jane@example.org must already exist in this instance" | PRD-001 AC3 |
| 7.1.4 | Require SSO | Toggle with a blocking confirmation that names the break-glass account and requires its MFA to be enrolled first | PRD-001 AC4, PRD-005 |
| 7.1.5 | User signs in | Login shows one "Sign in with your organisation" button (label configurable, defaults to the provider name); password form hidden; break-glass path is an explicit URL, not a link on the page | PRD-001 AC1, PRD-005 AC1 |

### 7.2 MFA enrolment, challenge, recovery (local accounts)

| # | Step | Target (`PROPOSED`) | PRD |
| --- | --- | --- | --- |
| 7.2.1 | Policy | `/admin/security` → "Require MFA for local accounts" with grace period (default 7 days); the page states the date on which un-enrolled users will be forced | PRD-004 AC2 |
| 7.2.2 | Enrol | After password, a single page: QR code, "Can't scan? Enter this key" (copyable, grouped in fours), code field (`inputmode="numeric"`, `autocomplete="one-time-code"`, paste allowed), Verify | PRD-004 AC1, AC4 |
| 7.2.3 | Recovery codes | Shown once in a list with Copy and Download (.txt); checkbox "I have saved these codes" enables Continue; never shown again | PRD-004 AC1 |
| 7.2.4 | Challenge | Code field only, with "Use a recovery code" link; rate-limit message states when to retry; failed codes audited | PRD-004 AC3 |
| 7.2.5 | Reset | Administrator can reset a user's MFA from the user row (audited); user re-enrols at next login | PRD-004 |
| 7.2.6 | Break-glass | Designated account shows a "Break-glass" badge in Users; every login notifies the IT support address and writes an audit entry | PRD-005 AC1 |

### 7.3 API tokens and webhooks (P1 creates; P2 reviews)

| # | Step | Target (`PROPOSED`) | PRD |
| --- | --- | --- | --- |
| 7.3.1 | Create token | `/admin/api` → "New token": name, role (same seven roles; the page explains the permission set in plain words), optional expiry. Token shown once with Copy; "I have copied it" closes the dialog | PRD-010 AC2 |
| 7.3.2 | List | Name, role, created, expires, last used, prefix (first 8 chars); Revoke with confirmation; revoked tokens stay listed as revoked for the audit trail | PRD-010 AC2 |
| 7.3.3 | Documentation | "Open API reference" links to `/api/v1/openapi.json` rendered by the customer docs; three recipes listed | PRD-011 |
| 7.3.4 | Webhooks | `/admin/integrations/webhooks`: endpoint URL, secret (shown once), event checkboxes (the five P0 events), delivery log with status, response code, Redeliver | PRD-012 AC1 |
| 7.3.5 | Power BI | The existing reporting token appears in the same list, typed "Reporting (read-only)" | PRD-062 |

### 7.4 Branding and locale (P1)

See Journey 1.4–1.5 and `design-system.md` §6 (mechanism) and §7 (contrast guard). The settings page previews the sidebar, the login panel and the public handover header in both themes before Save.

## 8. Cross-journey rules (`PROPOSED`)

1. Every success notice names the next action (assign → handover sent; import → review skipped rows). Copy guidance in `screen-states.md` §1.
2. Every empty state is honest and specific to the scope ("No assets at {location} match these filters"), never a sample.
3. Permission-denied is a 404 for whole pages (keeps the current behaviour, avoids route enumeration) and a disabled control with a visible reason inside pages.
4. Everything with a tag (asset, employee, stocktake, handover, token) has a URL that survives refresh and can be pasted into a ticket.
5. Dates render in the instance time zone and the user's locale format; currency uses the stored currency of the record, never a converted figure (PRD-030 AC3).

## 9. Decisions for the user (recommended default first)

1. **Where Entra sign-in configuration lives.** Default: providers under Security, directory/Intune/Teams/mail under Integrations, cross-linked. Alternative: one Microsoft page for all of it (fewer screens, but mixes P2's policy with P1's operations).
2. **First-run checklist versus guided wizard.** Default: a checklist on Home that can be done in any order and dismissed per user once complete. Alternative: a blocking wizard (faster for demos, but blocks administrators who want to skip steps; and a blocked instance is a support call).
3. **Bulk actions scope.** Default: ship selection-based bulk assign and bulk return first (both reuse the existing preview dialog); defer bulk location/status change until a customer asks. Alternative: a generic bulk-edit dialog now (larger, speculative).
