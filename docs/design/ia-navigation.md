# Information architecture and navigation

Author: `ux-designer`. Date: 2026-11-17. Inputs: `src/components/navigation/app-navigation.ts`, `app-sidebar-nav.tsx`, `app-mobile-nav.tsx`, `src/app/(pages)/` listing, `src/components/assets/assets-page.tsx` (grepped, not read whole), `src/components/assets/asset-filters.tsx`, `src/app/globals.css`, `src/app/workspace-design.css`, `docs/CODEMAP.md`, `docs/product/requirements.md`.
Labels: `CONFIRMED`, `PROPOSED`, `ASSUMED`.

Goal: one navigation model that works for a 50-asset team and a 50,000-asset enterprise without a redesign in between. The difference between the two is not the menu; it is whether lists are queried on the server, whether the URL holds the state, and whether the keyboard reaches everything.

## 1. Today's routes and navigation (`CONFIRMED`)

### 1.1 Route inventory (`src/app/(pages)/`)

| Route | Nav group / label | Component | Access |
| --- | --- | --- | --- |
| `/` → `/overview` | Home | `assets/asset-module-page.tsx` → `assets-page.tsx` → `dashboard/executive-home.tsx` | authenticated |
| `/assets`, `/assets/[id]` | Inventory / Assets | `assets-page.tsx` (`view="assets"`), lifecycle detail when `assetId` | `view_asset_management` |
| `/employees` | Inventory / People | `assets-page.tsx` (`view="employees"`) | same |
| `/m365-users`, `/m365-users/[userId]` | Inventory / M365 users | `microsoft/m365-users-page.tsx`, `m365-user-details.tsx` | same |
| `/allocations` | Inventory / Allocations | `assets-page.tsx` (`view="allocations"`), `bulk-allocation-dialog.tsx` | `manage_asset_allocations` to act |
| `/onboarding` | Operations / Onboarding | `onboarding/onboarding-page.tsx` | — |
| `/offboarding` | Operations / Offboarding | `offboarding/offboarding-page.tsx` | — |
| `/handovers` | Operations / Handovers | `operations/operations-page.tsx` → `handover-workspace.tsx` | — |
| `/stocktakes`, `/stocktakes/[stocktakeId]` | Operations / Stocktakes | `operations-page.tsx`, `stocktake-photo-batch.tsx` | — |
| `/repairs` | Operations / Repairs | `operations-page.tsx` | cost needs `view_asset_financials` |
| `/dispatch`, `/dispatch/[id]/print` | Operations / Dispatch | `assets-page.tsx` (`view="dispatch"`), print page | — |
| `/activity` | Insights / Activity | `assets-page.tsx` (`view="activity"`) | audit rows need `view_asset_audit` |
| `/reports` | Insights / Reports | `assets-page.tsx` (`view="reports"`), `report-builder.tsx` | `export_asset_reports` |
| `/financials`, `/admin/financials` | Insights / Financials | `finance/financial-intelligence-page.tsx`, `financial-setup-page.tsx` | `view_asset_financials`; `financial` role is confined here |
| `/notifications` | Insights / Notifications | `operations-page.tsx` | — |
| `/admin`, `/admin/settings` | Administration | `administration/user-administration.tsx`, `organisation-settings.tsx`, `microsoft/integration-administration.tsx` | `company_admin`, `lead`; others get 404 |
| `/help-resources`, `/help-resources/pdf/[id]` | Help | `help-resources/help-resources-page.tsx` | all authenticated incl. finance |
| `/profile` | sidebar profile card | `profile/profile-page.tsx` | all |
| `/welcome` | post-login | `auth/first-login-welcome.tsx` | all |
| `/scan` | hidden | redirects to `/assets` (PRD-103 later) | — |
| `/login`, `/forgot-password`, `/reset-password`, `/change-password`, `/verify-email` | auth | `auth/*` | public / semi |
| `/handover?token=` | public | `public/public-handover.tsx` | token only |
| `/privacy`, `/support`, `/data-request` | public | `public/public-info-page.tsx` | public |

### 1.2 Navigation model

- Sidebar with six groups (Home, Inventory, Operations, Insights, Administration, Help) and 17 items; group labels render when the group changes (`app-sidebar-nav.tsx`); `aria-current="page"` on the active item.
- Tablet (600–1023px): sidebar collapses to icons; item names are visually hidden but kept for assistive technology (`brand-design.css` media block). Phone (≤599px): sidebar hidden; a fixed bottom bar with three primary items (Home, Work → `/repairs`, Assets) and a drawer with the rest (`app-mobile-nav.tsx`, `mobilePrimaryNavigation`).
- `financial` role sees only Financials and Help (`visibleNavigation(..., financialOnly)`).
- Within the asset module, a second level of tabs (`module-tabs`, `aria-label="Asset Management pages"`) switches between Assets, Employees, Allocations, Dispatch, Activity, Reports on the same component.
- Top bar: workspace name, search "Search current view…" with `Ctrl + K` to focus (`assets-page.tsx` `focusSearch`), role label, theme toggle. The search filters the rows of the current view on the client.

### 1.3 Scaling ceilings in the current model (`CONFIRMED`)

1. `/api/assets` returns the whole company dataset; filtering, searching and 25-row pagination run in the browser (`assets-page.tsx` `pageSize = 25`; no `LIMIT`/cursor in `asset-management.ts` by grep). Fine at 50 assets; at 50,000 assets the first paint waits for the full payload.
2. Search is per-view and client-side; there is no cross-entity search and no deep link to a search result.
3. Filters are in component state, not the URL (`asset-filters.tsx` keeps `filters` in props/state); a filtered list cannot be bookmarked or shared.
4. No row selection model; bulk work exists only through the Excel-driven Bulk Assign dialog.
5. Keyboard: Ctrl + K focuses search; dialogs trap focus (`shared/accessible-dialog.tsx`); no list navigation, no shortcut help.

## 2. Target information architecture (`PROPOSED`)

### 2.1 Principles

1. **Keep the six groups**; they match how P1 thinks (what we have → what we do → what we learn → how it is set up). Do not add a seventh.
2. **Objects have one home each**: Asset → `/assets/[id]`; Person → `/employees/[id]` (new detail route; today the employee is a dialog); Stocktake, Handover, Repair, Dispatch, Onboarding, Offboarding each get a stable URL. Everything with an ID is linkable from a ticket.
3. **Administration becomes a hub** with sub-pages, because the Now roadmap adds six settings areas (security, API, webhooks, branding, locale, instance) to a page that already holds users, lists and integrations.
4. **Lists are server queries**: search, filter, sort, cursor pagination, with the query in the URL. The UI is the same at 50 and 50,000 rows; only the server does more.
5. **Mobile keeps three primary tabs**; the drawer lists the rest. Field work (stocktake, scan, handover) stays reachable in two taps.

### 2.2 Sitemap

```
Home                       /overview  (first-run checklist until the instance has real data)
Inventory
  Assets                   /assets, /assets/[id]          tabs on detail: Overview · History · Custody · Finance · Intune
  People                   /employees, /employees/[id]    tabs: Employees · Directory (today's /m365-users, kept as route)
  Allocations              /allocations
Operations
  Onboarding               /onboarding, /onboarding/[id]
  Offboarding              /offboarding, /offboarding/[id]
  Handovers                /handovers, /handovers/[id]
  Stocktakes               /stocktakes, /stocktakes/[id]
  Repairs                  /repairs, /repairs/[id]
  Dispatch                 /dispatch, /dispatch/[id], /dispatch/[id]/print
Insights
  Activity                 /activity
  Reports                  /reports
  Financials               /financials
  Notifications            /notifications
Administration             /admin (hub with cards and status)
  Users and roles          /admin/users                 (today's user section)
  Organisation             /admin/settings              (name, support contact, alerts, welcome video, return locations)
  Locale                   /admin/settings#locale       (time zone, currency, date format)       PRD-030
  Branding                 /admin/branding              (name, logo, accent, preview)            PRD-031
  Security                 /admin/security              (providers, require SSO, MFA policy, break-glass, sessions) PRD-001/002/004/005
  Integrations             /admin/integrations          (Microsoft 365 stepper, webhooks)        PRD-002/012/070/071
  API tokens               /admin/api                   (tokens incl. reporting token, OpenAPI link) PRD-010/011/062
  Lists                    /admin/lists                 (vendor employees, couriers, reporting managers, reference data)
  Backup and restore       /admin/backup                (status, encryption, restore test evidence) PRD-020/021
  Instance                 /admin/instance              (region read-only, managed assets, version) PRD-021/033
Help & resources           /help-resources
Profile                    /profile  (theme, welcome video preference, MFA self-service)
```

Route mapping from today: every existing route keeps working. `/m365-users` remains the Directory tab's URL; `/admin` becomes the hub and `/admin/settings` keeps its path (locale is a section on it, not a new page, to keep the diff small — ponytail). New routes are listed with their PRD. `/scan` stays a redirect until PRD-103.

### 2.3 Administration hub

A grid of cards, each with a status line from real data: "Users · 14 active · 2 awaiting setup", "Security · SSO required · MFA policy on (grace ends 24 Nov)", "Integrations · Microsoft 365 connected · last sync 09:12", "API tokens · 3 active · 1 expiring", "Backup · last 08:00 · encrypted · restore tested 2026-10-02", "Instance · Sydney · 1,240 managed assets". Cards without data say "Not configured" with the action, never a placeholder number.

### 2.4 Two options where the choice changes the experience

**A. List architecture (decision for `saas-architect`/`backend-data-engineer`; UX recommendation stated).**
- Option 1, keep client-side lists with a cap: cheap; the UI warns above N rows and asks the user to filter. Rejected: the warning is the experience at 50,000 assets.
- Option 2 (**recommended**), server-side query with cursor pagination for Assets, People, Allocations, Activity, Handovers, Repairs; the small lists (stocktakes, dispatch, onboarding/offboarding) can stay client-side until they grow. Same `/api/assets` actions, new `list` parameters; `/api/v1` (PRD-010) shares the query code.

**B. Navigation width.**
- Option 1, keep 17 flat items under six headings (today). Works at 1440px, cramped on tablet icons (two items use the same Users icon: People and M365 users, `app-navigation.ts`).
- Option 2 (**recommended**), 15 items: fold M365 users into People as a tab (route kept), and move Notifications from Insights into the top bar as a bell with a count plus the `/notifications` page reachable from it. Headings unchanged.

## 3. Lists that scale (`PROPOSED`)

Applies to every list page. Engineers implement once as a shared list shell (ponytail: one component, used by all views; this is also the extraction that stops `assets-page.tsx` growing).

| Capability | Specification | Scales because |
| --- | --- | --- |
| Query in URL | `?q=&status=&type=&location=&assignee=&sort=&cursor=`; back button restores the list; share link reproduces it | Bookmarkable and ticket-pasteable; no client state to rebuild |
| Server search | Debounced 250 ms; searches tag, serial, barcode, model, assignee name/email; result count shown "1–50 of 12,384" | Database does the work; the UI never holds the whole set |
| Sort | Click a header to sort; `aria-sort` on the header; default newest first | Same cost at any size |
| Pagination | Cursor-based "Load more" plus page-size selector (25/50/100); keep the existing visible range text "1–25 of N" (`assets-page.tsx` `pagination` nav) | No offset scans |
| Column density | Comfortable / compact toggle stored per user; compact uses the existing 11px/13px table typography (`workspace-design.css` `.data-table`) | More rows per screen on large fleets |
| Sticky header and first column | Table header sticks; the tag column sticks on horizontal scroll | Orientation on wide tables |
| Row link | Whole row is a link to the detail (`row-link` pattern exists) with the tag as the accessible name | — |

### 3.1 Filters

- Keep the existing facets (`assetFilterFields` in `asset-filters.tsx`: per-field selects with "All statuses" defaults, toggle with active count and `aria-expanded`/`aria-controls`).
- Add: active filters rendered as removable chips under the toolbar, "Clear all", and a count in the toggle (exists).
- Facet counts come from the server with the page (status: Available 312 · Assigned 9,870 · In repair 41); no count is invented when the server omits it.
- Location filter uses the location hierarchy (country → state → place) as a tree picker (the hierarchy exists: `src/lib/dashboard/location-summary.ts`).

### 3.2 Saved views

- "Save view" stores name + query string per user; "Share" copies the URL. Storage is a small per-user table or JSON column (`backend-data-engineer` decides; `user_profiles` already holds per-user preferences — `CONFIRMED` `welcome_video_enabled` in CODEMAP).
- Views appear as a row of pills above the table: All · Available · Assigned · In repair · Due back · plus the user's saved views. The first five are built-in queries, not stored data.
- A saved view can be exported ("Export this view") with the existing `export_asset_reports` permission, reusing `/api/assets?format=overview-xlsx`-style endpoints.

### 3.3 Bulk actions

- Selection model: checkbox per row, header checkbox for the page, "Select all 12,384 matching" link when the page is fully selected (server-side selection by query, not by ID list).
- Action bar appears above the table when ≥1 row is selected: "3 selected · Assign · Return · Export · Print labels · Clear". Assign and Return open the existing preview-then-commit pattern from `bulk-allocation-dialog.tsx`; the preview lists every row with its validation, and Save is disabled until every row is resolved (`CONFIRMED` behaviour to keep).
- Server limits: a bulk action over more than 1,000 rows runs as a job with progress and a result summary (created/updated/skipped). The cap is shown in the dialog, matching the import caps already in place.
- Partial failure shows per-row results; nothing is rolled back silently and nothing is retried automatically.

## 4. Global search and command palette

Today `Ctrl + K` focuses the current view's search (`CONFIRMED`). Target:

- `Ctrl + K` (and `/` when focus is not in a field) opens a palette over any page. Typing searches assets (tag, serial, barcode), people (name, email), stocktakes, handovers and repairs server-side, grouped by type, 5 per group, with "See all N assets" links to the filtered list.
- Commands are listed when the query starts with `>` or is empty: "Assign asset", "Return asset", "New stocktake", "Go to Administration", "Switch theme". Each command names its shortcut.
- Results are an `role="listbox"` with `aria-activedescendant`; Enter opens, Shift+Enter opens in a new tab; Escape closes and returns focus to the trigger (reuse `AccessibleDialog`).
- Recent items (last 10, per user, stored locally) show when the query is empty; no results state: "No assets, people or records match 'xyz'". Never "Did you mean" with invented suggestions.
- Pattern reference: Stripe's dashboard uses a `?` overlay to list shortcuts and a global search page (https://docs.stripe.com/dashboard/basics, accessed 2026-11-17). We adopt `?` for the help overlay.

## 5. Keyboard paths (`PROPOSED`)

| Context | Keys | Behaviour |
| --- | --- | --- |
| Anywhere | `Ctrl + K`, `/` | Open palette / focus search |
| Anywhere | `?` | Shortcut help overlay (dialog, lists all shortcuts) |
| Anywhere | `g` then `a` / `p` / `s` / `h` / `o` | Go to Assets / People / Stocktakes / Handovers / Overview (two-key sequences, 1 s window, announced in the `?` overlay) |
| List | `↑`/`↓` or `j`/`k` | Move the focused row; `Enter` opens; `Space` toggles selection; `Shift + ↓` extends selection |
| List | `a` | Assign selected (if permitted); `r` return selected |
| List | `f` | Focus the filter toggle; `Esc` closes the panel |
| Dialog | `Tab` cycle, `Esc` close with focus return (`CONFIRMED` `accessible-dialog.tsx`) | Unsaved changes prompt before closing, see `screen-states.md` §1 |
| Table header | `Enter`/`Space` | Toggle sort |
| Pagination | `Alt + →` / `Alt + ←` | Next / previous page |

Rules: single-letter shortcuts never fire while focus is in an input, textarea, select or contenteditable; every shortcut has a visible equivalent; WCAG 2.1.4 Character Key Shortcuts is satisfied because the `?` overlay lets the user turn single-key shortcuts off (stored per user).

## 6. Navigation chrome

- **Page title**: "{Page} · {Organisation name}" from branding settings, replacing the literal in `layout.tsx` (`CONFIRMED` `template: '%s · Asset Management'`). PRD-031.
- **Breadcrumbs** on detail pages: "Assets › LT-00231"; the last crumb is the `h1`.
- **Workspace name** stays in the top bar (`workspace-switcher`); when the Enterprise tier adds group reporting (PRD-104) it becomes a switcher; until then it is a label, not a button.
- **Role indicator** stays; add the sign-in method on hover ("Signed in with SSO").
- **Notifications bell** in the top bar with an unread count (`aria-label="Notifications, 3 unread"`), opening `/notifications`.
- **Theme toggle** stays; it needs `aria-pressed` or a two-option radio semantics (today it is a single button labelled "Toggle theme" with no state — `CONFIRMED` `assets-page.tsx`).
- **Help** is in the same position in every screen (nav item "Help & resources" is in every navigation list, including the finance-only one — `CONFIRMED`), which satisfies WCAG 2.2 3.2.6 Consistent Help.

## 7. Mobile and tablet

- Keep the three bottom tabs; make the middle one context-aware: "Work" opens a sheet with Stocktakes, Handovers, Repairs, Scan (when PRD-103 ships) instead of jumping straight to Repairs (`CONFIRMED` current `mobilePrimaryNavigation` points "Work" at `/repairs`).
- Lists on phones render as cards with the same query parameters; filters open as a bottom sheet; bulk selection is a long-press.
- Tablet icon rail keeps visually hidden names (`CONFIRMED`) and adds `title`-free tooltips on focus/hover using a visible label (never `title` alone).
- Target size: every tappable control ≥ 24×24 CSS px with spacing (WCAG 2.5.8); mobile tabs are already 52px high (`globals.css`).

## 8. Acceptance criteria for `frontend-engineer` and `qa-engineer`

1. Every list page restores its state from the URL after refresh and after back navigation.
2. A filtered Assets URL pasted into a new session (after login) shows the same rows and the same chips.
3. With 50,000 assets in a disposable test database (created by the test, `mkdtemp` + `ASSETS_DB_PATH`), the Assets list first renders within 2 s on a mid-range laptop and search returns within 500 ms (`ASSUMED` targets; `qa-engineer` to calibrate).
4. Keyboard-only: a user can open the palette, find an asset by serial, open it, assign it and return to the list without a pointer.
5. Screen reader: list row count and current filters are announced on change (`aria-live="polite"` region, one sentence).
6. No navigation item appears for a role that cannot use its page; no page shows a control the role cannot use without a visible reason.
7. `assets-page.tsx` does not grow: the list shell, selection model and palette are new modules under `src/components/shared/` or `src/components/lists/`.
