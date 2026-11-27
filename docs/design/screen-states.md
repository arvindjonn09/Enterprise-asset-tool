# Screen states and copy guidance

Author: `ux-designer`. Date: 2026-11-17. Inputs: bounded greps of `src/components/**` for `role="status"`, `role="alert"`, `aria-live`, `Empty`, `State`, `window.confirm`, `Loading`, `Unable to`, `offline`; `src/app/not-found.tsx`, `src/app/error.tsx`, `src/components/pwa/pwa-runtime.tsx`, `src/components/shared/accessible-dialog.tsx`, `src/components/auth/auth-form-shell.tsx`; `docs/product/requirements.md`.
Labels: `CONFIRMED`, `PROPOSED`, `ASSUMED`.

The first section defines one state contract and one copy voice for the whole product. Each screen section then lists only what differs. Engineers implement the contract once (shared components) and QA tests each screen against its row.

## 1. Shared state contract (`PROPOSED`, built on `CONFIRMED` patterns)

| State | Visual | Semantics | Copy pattern | Existing pattern to reuse |
| --- | --- | --- | --- | --- |
| First use | Content area shows a checklist or a single primary action card; no metrics | `h2` + list; links | "Set up {thing}" + one sentence on why | Home `home-tasks` cards (`workspace-design.css`) |
| Loading | Skeleton rows matching the final layout for lists; centred card with spinner for whole-page loads | Container `aria-busy="true"`; one `role="status"` sentence; spinner `route-state-spinner` is decorative | "Loading {thing}…" (one line; no "please wait") | `State` in `assets-page.tsx`; `Empty` with `RefreshCw` in `operations-page.tsx`; `route-state-spinner` |
| Empty (no data) | Icon, title, one sentence, primary action | `role="region"` not required; title is `h2` | "No {things} yet" + what creates one | `operations-page.tsx` `Empty` ("No stocktakes yet — Create a location campaign…") |
| Empty (filtered) | Same block without icon | — | "No {things} match these filters" + "Clear filters" | `executive-home.tsx` "No assets match these filters." |
| Empty (scope) | Inline muted paragraph inside a section | — | "No recorded activity in this scope." | `eo-empty` |
| Validation | Field-level message under the field; summary at top when ≥2 errors; first invalid field focused | `aria-invalid="true"`, `aria-describedby` → message id; summary `role="alert"` | "{Field}: {what is wrong and what to enter}" | `dialog .field` structure |
| Success | Dismissible notice at the top of the content area, or inline `role="status"` paragraph for settings forms | `role="status"` (polite) | Past tense + next step: "Asset assigned. Handover sent to {name}." | `notice` with Dismiss button (`assets-page.tsx`); `admin-notice` |
| Error (recoverable) | Notice in danger tone with Retry | `role="alert"` | What failed + what to do: "Unable to load assets. Check your connection and retry." | `State` with Retry button; `dashboard-error`; `public-error` |
| Error (fatal route) | Route-state card | `role="alert"` on the card | "Something went wrong. Your changes were not discarded. Try loading this page again." (`CONFIRMED` `error.tsx`) | `route-state-card` |
| Partial failure | Result table with per-row status pills (saved / skipped / failed) and counts | `role="status"` summary; table with `th scope` | "12 saved, 2 skipped, 1 failed. Fix the rows below and save again." | Import preview; bulk allocation preview |
| Destructive confirmation | Modal dialog: title names the action and the object; body states the consequence; the destructive button is labelled with the verb, never "OK"; secondary "Cancel" first in tab order; for irreversible actions on many records, type the count or the name | `AccessibleDialog` (`role="dialog"`, `aria-modal`, focus return) | "Delete {user}? They lose access immediately. This cannot be undone." | `AccessibleDialog`; replaces the 10 `window.confirm` calls (`CONFIRMED` in `user-administration.tsx`, `organisation-settings.tsx`, `stocktake-photo-batch.tsx`, `handover-workspace.tsx`) |
| Unsaved changes | On Escape/backdrop/navigation with dirty form: dialog "Discard changes?" with Keep editing (default) / Discard | same | — | New; today backdrop `mousedown` closes immediately (`accessible-dialog.tsx`), which can lose a half-filled form |
| Permission denied (page) | 404 route state | — | "Page not found. The page may have moved or you may not have access to it." (`CONFIRMED` `not-found.tsx`) | keep |
| Permission denied (action) | Control disabled with visible reason text next to it, or hidden if the whole section is out of role | `aria-disabled` + description | "You do not have permission to export reports." (`CONFIRMED` `report-builder.tsx`) | keep pattern, extend |
| Permission denied (API) | Error state titled "Access denied" | `role="alert"` | "Your role cannot {action}. Ask an administrator for {permission in words}." | `assets-page.tsx` maps errors containing "Permission" to "Access denied" (`CONFIRMED`) |
| Offline | Fixed banner | `role="status"` | "Offline · saved work will sync when connection returns" (`CONFIRMED` `pwa-runtime.tsx`) | keep; add per-screen behaviour below |
| Stale | Pill on data cards | — | "Last updated {time}" | `confidence-card` current/stale pills |

### 1.1 Copy rules

1. Sentence case; no exclamation marks; no "Oops"; no blame ("you entered an invalid…" → "Enter a serial number of 6–30 letters and digits").
2. Name the object and the next step. "Saved." is not enough; "Organisation settings saved." (`CONFIRMED` current) is the floor; "Saved. Users will see the new name at their next sign-in." is the target.
3. Never invent data to fill a state. Empty is empty. A metric with no data reads "Not available", not 0, unless 0 is the true count.
4. Dates and money use the instance locale (PRD-030); never hardcode "en-AU", "Australia/Sydney", "USD" or "AUD" in copy or formatting (`CONFIRMED` literals exist today in `executive-home.tsx` and `financial-intelligence-page.tsx`).
5. Security messages do not reveal which part failed: "Email or password is incorrect"; "This link has expired or was already used".
6. The organisation's name, never the product's default, in titles, emails and public pages (PRD-031).
7. Buttons are verbs: Assign, Return, Revoke, Delete, Send. Dialog primary button repeats the title's verb.

## 2. Login and sign-in (`/login`)

Current (`CONFIRMED` `login-form.tsx`, `auth-form-shell.tsx`): brand name literal "Asset Management"; title "Sign in"; subtitle "Access your organisation's asset workspace."; Microsoft button when enabled; divider "or use the emergency local account"; email, password, Forgot link; submit "Please wait..." while saving; status `<p class="auth-status">` without a live-region role.

| State | Specification |
| --- | --- |
| Default | Organisation name and logo (PRD-031). When "require SSO" is on: one button "Sign in with {provider}" and no password fields; break-glass form only at its explicit path (PRD-005) |
| Loading | Button disabled, label "Signing in…"; form fields stay enabled for correction after an error |
| Validation | Browser-native `required` plus server message; email `autocomplete="email"`, password `autocomplete="current-password"` (`CONFIRMED`) |
| Error | `auth-status` gains `role="alert"`; copy "Email or password is incorrect." / "Too many attempts. Try again in {n} minutes." / "Sign-in with {provider} failed. Try again or contact {support contact}." |
| MFA challenge | Second step on the same panel: "Enter the 6-digit code from your authenticator app"; `inputmode="numeric"`, `autocomplete="one-time-code"`, paste allowed; link "Use a recovery code"; after 5 failures the rate-limit message (PRD-004 AC3) |
| MFA enrolment (forced) | Replaces the destination after password when policy requires it (PRD-004 AC2): "Your organisation requires two-step verification. Set it up now." QR + manual key + code; then recovery codes shown once with Copy/Download and a required acknowledgement |
| Success | Redirect to `/welcome` (video) or role destination (`CONFIRMED` `page-auth.ts`); finance users to `/financials` |
| Permission denied | Inactive company or user → 404 route state (`CONFIRMED`) |
| Offline | Submit disabled with "You are offline. Sign-in needs a connection." |

## 3. Home (`/overview`)

Current (`CONFIRMED` `executive-home.tsx`): sections for priorities, activity, movement tabs (onboarding/offboarding/notifications), readiness, sites, locations; empties "Nothing overdue, pending or expiring in this scope.", "No recorded activity in this scope.", "No available stock in this scope.", "All sections are hidden. Use Customise layout to show them again."; snapshot stamp formatted with `en-AU` and `Australia/Sydney`; movement error shown as `role="status"`.

| State | Specification |
| --- | --- |
| First use | First-run checklist replaces the metrics until ≥1 asset and ≥1 invited user exist (`journeys.md` 1.3). Items reflect real settings; completed items stay visible with a tick until the user dismisses the checklist |
| Loading | Skeleton tiles; stamp reads "Loading snapshot…" (`CONFIRMED`) |
| Empty | Keep the per-section scope copy; tiles with no data show "Not available" with a one-line reason (for example "No warranty dates recorded") |
| Error | Section-level error with Retry; the rest of the page renders |
| Partial | Movement tabs may fail independently (`CONFIRMED` `movement.error`): keep, but use `role="alert"` and a Retry for that tab |
| Permission | Finance role never reaches Home (`CONFIRMED`); read-only roles see all sections without action buttons |
| Offline | Show the last snapshot with the stale pill; actions disabled |

## 4. Asset register (`/assets`) and People (`/employees`)

Current (`CONFIRMED`): `module-head` with role label, title, "Manage your organisation equipment and records.", Return/Assign actions disabled without `canAllocate`; `module-tabs`; search "Search current view…"; filters; client pagination "1–25 of N"; `State` for loading ("Loading Asset Management — Retrieving organisation records…") and errors with Retry.

| State | Specification |
| --- | --- |
| First use | Empty block: "No assets yet. Add one, import from Excel, or create records from Intune devices." with three buttons; the Intune button only when the integration is connected |
| Loading | Skeleton table (10 rows); toolbar enabled; `aria-busy` on the table region |
| Empty (filtered) | "No assets match these filters." + Clear filters; the chip row stays visible |
| Validation (Add/Edit) | Serial 6–30 characters uppercased on save (`CONFIRMED` casing rule); duplicate serial → "This serial already exists on {tag}. Open it instead?" with a link; concurrency conflict (`expectedVersion`) → "Someone else changed this record. Reload to see their changes." |
| Success | "Asset {tag} created." / "Asset {tag} updated." with a link to the detail |
| Error | `State` with Retry (`CONFIRMED`) |
| Partial (import) | Preview lists every row with warnings; after commit: "N created, M updated, K skipped" and a Download skipped rows link |
| Destructive | Decommission dialog: "Decommission {tag}? The asset leaves active inventory. Its history is kept and cannot be edited." Button "Decommission". Decommission records are immutable (`CONFIRMED` trigger, research §1) |
| Permission denied | Assign/Return disabled with the reason "Requires the allocations permission" shown on focus/hover and in a visually hidden description; Export hidden without `export_asset_reports` |
| Offline | List renders from cache if present with the stale pill; create/edit disabled: "Offline. You can view assets but not change them." |

## 5. Asset detail (`/assets/[id]`)

Current (`CONFIRMED`): `AssetLifecycleDetails` with lifecycle timeline (repairs, allocations, decommission), Assign preselects the asset; loading "Loading asset lifecycle — Retrieving the complete history…"; error with Retry.

| State | Specification |
| --- | --- |
| Loading | Header skeleton (tag, type, status pill) then timeline skeleton |
| Empty | "No history yet. This asset was created on {date} and has not been assigned." |
| Not found | 404 route state (keeps the URL in the address bar for support tickets) |
| Finance | Cost fields visible only to `view_asset_financials` (`CONFIRMED` repair cost gating); without it the section is absent, not blanked |
| Intune tab | "Not enrolled in Intune" / "Last synced {time}" / "Primary user differs from the current assignee" (PRD-070) |
| Custody | Handover status: Sent {date} · Awaiting confirmation / Confirmed by {name} {date} / Problem reported; Resend button for IT |

## 6. Allocation dialog (Assign / Return / Bulk assign)

Current (`CONFIRMED`): `AccessibleDialog` with searchable employee and asset pickers ("Search by name, ID, department or email", "Search by tag, type, brand, model or serial"); Bulk Assign dialog with template download, server preview, per-row edit/remove, save disabled until all rows are resolved.

| State | Specification |
| --- | --- |
| Default | Two-column on ≥768px, stacked on phone; preselected asset shown as a removable chip |
| Validation | Employee inactive → "{name} is inactive. Assign to an active employee or reactivate them first."; asset not available → "{tag} is {status}. Return it before assigning."; temporary loan needs a return date → "Enter the expected return date." |
| Success | Dialog closes; notice "Assigned {tag} to {name}. Handover sent for confirmation." with a link |
| Error | Inline `role="alert"` above the actions; dialog stays open with values intact |
| Partial (bulk) | Preview table with per-row status; Save remains disabled while any row is unresolved (`CONFIRMED`); after save, a result dialog lists failures per row |
| Destructive | None; Return is not destructive but asks for the return location and condition |
| Unsaved | Escape/backdrop with edits → "Discard this assignment?" |
| Permission | Dialog cannot be opened; the button is disabled with a reason |

## 7. Stocktakes (`/stocktakes`, `/stocktakes/[id]`) and the photo batch

Current (`CONFIRMED` `operations-page.tsx`, `stocktake-photo-batch.tsx`): empty "No stocktakes yet"; offline queue message; camera quality messages via `aria-live` ("Photo is blurry — hold still"); upload progress "Uploading n of m…"; blocked camera copy names Android settings; fallback "Use Upload photos instead."

| State | Specification |
| --- | --- |
| First use | Empty block (keep copy) + "Create stocktake" |
| Loading | Keep the `Empty`-style loading block; add `aria-busy` |
| Validation | Scan code uppercased; unknown code → message with "Add this device's details" link (`CONFIRMED`); duplicate observation → "Already recorded at {time}" |
| Success | "Recorded {tag}" announced politely; running count "212 of 240 expected" |
| Error (upload) | "Photo not uploaded. It is saved on this device and will retry." (queued) |
| Partial | Queue sync stops at the first failure (`CONFIRMED` `break`); show "3 captures synced, 1 failed: {reason}. Retry" |
| Camera denied | Platform-neutral: "Camera access is blocked. Allow camera access for this app in your device settings, then try again. You can also upload photos." |
| Destructive | Close stocktake: "Close this stocktake? Unobserved assets will be listed as missing in the report." Button "Close stocktake" |
| Offline | Banner + per-page chip "N captures waiting to sync"; capture continues |

## 8. Repairs (`/repairs`), Dispatch (`/dispatch`), Handovers (`/handovers`)

| Screen | Empty | Validation | Success | Destructive | Notes |
| --- | --- | --- | --- | --- | --- |
| Repairs | "No repairs yet. Log a repair from an asset or here." | Cost needs a currency when entered: "Choose the currency for this cost." | "Repair logged for {tag}." | Cancel repair: "Cancel this repair? The record is kept with status Cancelled." | Cost hidden without `view_asset_financials` (`CONFIRMED`) |
| Dispatch | "No dispatches yet." | Employee required ("Search by employee name or ID" `CONFIRMED`); courier optional | "Dispatch {id} created. Print the packing slip." | Delete courier (admin): dialog with count of dispatches using it | Print page carries branding (PRD-031) |
| Handovers | "No handovers yet. A handover acknowledgement is created automatically with each assignment." (`CONFIRMED`) | Resend limited by throttle: "Sent. You can resend again in {n} minutes." | "Confirmation link resent to {email}." | Mark permanent: "Make these devices permanent? The expected return date is removed." | Status pills: Awaiting / Confirmed / Problem / Expired |

## 9. Public handover (`/handover?token=`)

Current (`CONFIRMED` `public-handover.tsx`): loading "Loading handover… Checking the secure confirmation link."; heading "Did you receive these devices?"; greeting "Hello {name}. IT issued the devices below to you."; accept or report a problem; complete states "Thank you. Your receipt of these devices has been recorded." / "Thank you. IT has been told about the problem and will follow up."; errors `role="alert"`; brand is the default product name.

| State | Specification |
| --- | --- |
| Default | Organisation logo and name (PRD-031); eyebrow "Secure confirmation"; device list with tag, type, model, serial; two buttons: "Yes, I received these" (primary) and "Something is wrong"; note "This link is only for {first name} and expires on {date}." |
| Loading | Keep |
| Invalid/expired token | "This link has expired or was already used. Contact {support contact} if you still need to confirm." No details about the handover |
| Problem report | Textarea "Tell IT what is wrong" (optional), then submit |
| Success | Keep both messages; add "You can close this page." |
| Error (network) | "Unable to record your response. Check your connection and try again." (`CONFIRMED`) |
| Throttled | "Too many requests from this device. Try again in a few minutes." (`CONFIRMED` `allowPublicRequest` throttle exists) |
| Accessibility | No login, no CAPTCHA, no cognitive test (WCAG 3.3.8); 44px buttons; works at 320px |

## 10. Onboarding (`/onboarding`) and Offboarding (`/offboarding`)

Current (`CONFIRMED`): list with show-completed toggle; detail dialog with "No People record linked yet" and "Linked People record"; notices via `role="status"`; offboarding actions "Review / edit details", "Send return instructions" / "Return instructions queued".

| State | Specification |
| --- | --- |
| First use | "No onboarding requests yet. Requests arrive from the HR mailbox when connected, or add one here." (mailbox status line: Connected / Not connected) |
| Loading | Skeleton list |
| Validation | Start date in the past → warning not error; email already an employee → "{email} is already in People. Link this request to them?" |
| Success | "Request saved." / "Transferred to People. {name} now has an employee record." |
| Partial | Mailbox intake failures show in the page header: "Mailbox intake failed at {time}: {reason}. Administrators can check Integrations." |
| Destructive | Close request: "Close this request without transferring? It is kept as Closed." |
| Offboarding specific | Unreturned devices listed with Return per row and "Return all"; Entra-disabled trigger badge "Opened automatically from the directory" (PRD-071) |

## 11. Reports (`/reports`), Financials (`/financials`), Activity (`/activity`), Notifications (`/notifications`)

| Screen | Empty | Loading | Error | Permission | Notes |
| --- | --- | --- | --- | --- | --- |
| Reports | "No saved reports. Build one from the register, or export a view." | Progress for large exports: "Preparing 12,384 rows…" | "Export failed. Try a smaller range." | "You do not have permission to export reports." (`CONFIRMED`) | Export runs as a download; never emails data |
| Financials | "No budgets for {year}. Set one up in Financial setup." | "Loading financial report…" `aria-live` (`CONFIRMED`) | `role="alert"` (`CONFIRMED`) | Finance role confined here (`CONFIRMED`) | Currency and basis from settings (PRD-030): "All amounts in {currency} · invoice-date basis" |
| Activity | "No activity in this period." | Skeleton | Retry | Audit rows only with `view_asset_audit` (`CONFIRMED`) | API-token actors shown as "API token {name}" (PRD-010) |
| Notifications | "Nothing needs follow-up." (`CONFIRMED` copy on Home) | Skeleton | Retry | — | Mark read per row and all; worker delivery failures listed with the reason |

## 12. Administration

### 12.1 Users (`/admin/users`)

Current (`CONFIRMED` `user-administration.tsx`): Deactivate/Reactivate; Delete uses `window.confirm` with "Permanently delete {name} ({email})? They will lose access immediately. This cannot be undone."; self-delete blocked with title text; status `role="status" aria-live="polite"`.

| State | Specification |
| --- | --- |
| Empty | Impossible (the administrator exists); invited-but-not-set-up users show "Awaiting setup" with Copy setup link |
| Validation | Email in use → "An account with this email already exists."; role change on self → blocked with reason |
| Destructive | Move the existing copy into the dialog pattern; button "Delete user"; SCIM-managed users have no Delete (PRD-003 AC4), deactivate only, with "Managed by your identity provider" |
| MFA | Column "Two-step": Enrolled / Not enrolled / Grace ends {date}; action Reset MFA (dialog) |
| Break-glass | Badge on the designated account; cannot be deactivated while "require SSO" is on |

### 12.2 Organisation and locale (`/admin/settings`)

| State | Specification |
| --- | --- |
| Validation | Time zone must be a valid IANA name (picker, not free text — `CONFIRMED` free-text today); currency ISO 4217 picker; date format from a short list with a live example |
| Success | "Organisation settings saved." (`CONFIRMED`) + "Dates and currency change for everyone immediately; stored amounts are not converted." (PRD-030 AC3) |
| Welcome video | Keep the states (`CONFIRMED`: choose MP4 ≤ 10 MB, uploading, updated, restore built-in); restore moves from `window.confirm` to the dialog pattern |
| Region | Read-only line "Hosted in {region}. Backups and logs stay in this region." (PRD-021) |

### 12.3 Branding (`/admin/branding`) — new (PRD-031)

| State | Specification |
| --- | --- |
| First use | Preview shows the neutral default theme with the organisation name and the initials fallback |
| Validation | Logo: PNG/SVG, ≤ 512 KB, ≤ 1024×1024, SVG sanitised like help uploads; accent colour: hex; contrast check against light and dark surfaces and against white; if < 4.5:1, show "This colour is too light for text. We will use {adjusted hex} for text and buttons and keep your colour for accents." with both swatches |
| Success | "Branding saved. Sign-in, emails and the handover page now use it." |
| Destructive | "Reset to default theme?" dialog |
| Preview | Sidebar, login panel, handover header, email header in light and dark side by side; no inline `style=` — the preview renders through a scoped stylesheet (see `design-system.md` §6) |

### 12.4 Security (`/admin/security`) — new (PRD-001/002/004/005)

| State | Specification |
| --- | --- |
| First use | "Sign-in: local passwords only. Add a provider to enable single sign-on." and "Two-step verification: not required." |
| Validation | SAML metadata parse errors name the missing element ("Metadata has no signing certificate."); OIDC discovery failure names the URL fetched |
| Test | "Test sign-in" result: "Signed in as {email}; matched role {role}" or the failure reason |
| Destructive | "Require SSO" on: dialog lists the break-glass account and requires that its MFA is enrolled; "Remove provider": dialog states how many users signed in with it in 30 days |
| Error | Provider errors recorded with time and shown in the list ("Last failure 14:02: signature invalid") |

### 12.5 API tokens (`/admin/api`) and webhooks (`/admin/integrations/webhooks`) — new (PRD-010/012)

| State | Specification |
| --- | --- |
| First use | "No API tokens. Create one to connect your service desk or scripts." + "Open API reference" |
| Create | Dialog: name, role, expiry; result shows the token once with Copy and "I have copied the token" to close; closing early asks "Close without copying? The token cannot be shown again." |
| List | Last used "Never" / relative time; expiring within 14 days gets a warning pill |
| Destructive | Revoke: "Revoke {name}? Integrations using it stop immediately." Button "Revoke token" |
| Webhook log | Per delivery: event, time, status, response code; "Redeliver" button; failed deliveries after 24 h marked "Gave up" |

### 12.6 Integrations: Microsoft 365 (`/admin/integrations`)

Current (`CONFIRMED` `integration-administration.tsx`): readiness badges; mailbox rows with tenant/client IDs and secret flag; "Connection setup is incomplete." / "Not yet connected"; findings Resolve/Ignore/Reopen; loading "Loading integration administration..."; status `role="status"`.

| State | Specification |
| --- | --- |
| First use | Four stage cards all "Not configured" with one "Start" each |
| Loading | Keep, with `aria-busy` |
| Validation | Tenant ID must be a GUID; client ID GUID; secret non-empty when first saved |
| Test | Per stage: "Testing…" → "Connected" / "Failed: {Graph permission or HTTP status}. Grant the permission in Entra and retry." |
| Partial | Sync result: matched / created / review needed with links; a failed stage does not hide the others |
| Destructive | Disconnect: "Disconnect Microsoft 365 sign-in? Users will need local passwords or another provider." |
| Permission | `lead` sees status, cannot edit (controls disabled with reason) |

## 13. Profile (`/profile`), Welcome (`/welcome`), Help (`/help-resources`)

| Screen | Key states |
| --- | --- |
| Profile | Theme preference (system/light/dark) replacing the stateless toggle; welcome video on/off (`CONFIRMED`); "Two-step verification: Enrolled {date} · Regenerate recovery codes" (dialog shows new codes once; old codes stop working — stated) |
| Welcome | Reduced motion: no autoplay, Play button; playback error keeps the user on the screen with a message (`CONFIRMED` CODEMAP) |
| Help | Empty for non-admins: "No published guides yet. Your administrator can add them."; admins see Create |

## 14. QA matrix

For each screen above, `qa-engineer` records: state reached (how), screenshot at 375×812 / 768×1024 / 1440×900 under `.agent-evidence/screenshots/<task>/`, announcement heard (NVDA or VoiceOver), and whether the copy matches this document. Any state that cannot be reached in a disposable test database (created by the test) is reported as not verified, never assumed.
