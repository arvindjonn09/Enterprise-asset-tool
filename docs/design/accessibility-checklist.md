# WCAG 2.2 AA checklist per primary screen

Author: `ux-designer`. Date: 2026-11-17. Supports PRD-042 (audit, fixes, ACR using ITI VPAT 2.5Rev INT edition). Inputs: `docs/product/requirements.md` PRD-042 AC1 (screens in scope), W3C WCAG 2.2 Recommendation (https://www.w3.org/TR/WCAG22/, accessed 2026-11-17; new criteria 2.4.11, 2.5.7, 2.5.8, 3.2.6, 3.3.7, 3.3.8 at A/AA; 4.1.1 Parsing removed), the code evidence cited inline, `screen-states.md`, `design-system.md`.
Labels: `CONFIRMED` (code evidence), `PROPOSED` (requirement/fix), `ASSUMED` (needs testing to confirm).

## 1. Method and tools for `qa-engineer`

- Browsers: Chromium/Edge (`PLAYWRIGHT_CHANNEL=msedge` per AGENTS.md) and Firefox; mobile Safari on iOS or a simulator for the public handover page.
- Assistive technology: NVDA + Firefox, Narrator or JAWS + Edge, VoiceOver iOS. One pass each per screen.
- Automated: axe-core via Playwright on every state in `screen-states.md` (automated checks cover roughly a third of criteria; the rest are manual below).
- Contrast: a contrast analyser on the rendered page in both themes; record the ratios in the evidence file.
- Viewports: 320 px wide (reflow), 375×812, 768×1024, 1440×900; 200% browser zoom at 1280 px; text spacing bookmarklet (1.4.12); Windows High Contrast / forced-colors.
- Evidence: screenshots under `.agent-evidence/screenshots/<task>/`, a per-screen results table (criterion, pass/fail/not applicable, note), and the AT used. Test data lives only in a disposable database the test creates (`mkdtemp` + `ASSETS_DB_PATH`); never the running instance.
- Verdicts feed the ACR: Supports / Partially Supports / Does Not Support / Not Applicable, with remarks.

## 2. Global checklist (applies to every screen)

| SC | Level | Requirement | How QA verifies | Current evidence |
| --- | --- | --- | --- | --- |
| 1.1.1 Non-text content | A | Icons decorative (`aria-hidden`) or labelled; logo `alt` is the organisation name when it is the only brand text, else `alt=""` | Inspect `img`/`svg`; AT reads no "image" for decorative icons | `CONFIRMED` brand mark `aria-hidden="true"` and `alt=""` with the name in text (`product-brand.tsx`); lucide icons are inline SVG without titles (`ASSUMED` they are decorative beside text) |
| 1.3.1 Info and relationships | A | Headings in order; tables with `th scope`; form labels programmatic; groups with `fieldset`/`role="group"` | AT heading list; axe | `CONFIRMED` labels wrap inputs across forms; `role="group"` on camera preview |
| 1.3.2 Meaningful sequence | A | DOM order = visual order; mobile nav after content | Tab through; reading order in AT | — |
| 1.3.4 Orientation | AA | No orientation lock | Rotate tablet on stocktake | `CONFIRMED` manifest `orientation: "any"` |
| 1.3.5 Identify input purpose | AA | `autocomplete` on name/email/password/one-time-code | Inspect | `CONFIRMED` email and password on login; `PROPOSED` `one-time-code` for MFA |
| 1.4.1 Use of colour | A | Status never colour-only | Pills have text; charts labelled | `CONFIRMED` pills carry text; chart bars need labels check |
| 1.4.3 Contrast (minimum) | AA | 4.5:1 text, 3:1 large | Analyser, both themes | `ASSUMED` failures: light success/warning pill text ≈ 4.3–4.4:1 on tints (`design-system.md` §3); fix values proposed |
| 1.4.4 Resize text | AA | 200% zoom usable | Zoom | — |
| 1.4.10 Reflow | AA | 320 px no horizontal scroll except tables | 320 px pass | `CONFIRMED` breakpoints at 599/1023; tables need horizontal scroll container (`operations-page.tsx` uses `overflowX` inline — must become a class) |
| 1.4.11 Non-text contrast | AA | 3:1 for input borders, focus ring, icons that carry meaning | Analyser | `CONFIRMED` focus ring = accent (≥ 3:1 on surfaces, `ASSUMED`) |
| 1.4.12 Text spacing | AA | No clipping with spacing overrides | Bookmarklet | `ASSUMED` ok; check `brand-copy strong` with `overflow-wrap` |
| 1.4.13 Content on hover/focus | AA | Tooltips dismissible and hoverable | Only `title` attributes today (`user-administration.tsx` delete button) — `PROPOSED` replace with visible text or accessible tooltip |
| 2.1.1 Keyboard | A | Everything operable | Keyboard pass per state | `CONFIRMED` dialogs trap/return focus; `PROPOSED` list navigation |
| 2.1.2 No keyboard trap | A | Escape closes dialogs | `CONFIRMED` `accessible-dialog.tsx` |
| 2.1.4 Character key shortcuts | A | Single-key shortcuts can be turned off or are only active with focus on the component | `?` overlay toggle (`ia-navigation.md` §5) |
| 2.2.1 Timing adjustable | A | Session expiry warning with extend | `ASSUMED` none today; `PROPOSED` 2-minute warning dialog |
| 2.3.1 Three flashes | A | None | — | `CONFIRMED` no flashing animations |
| 2.3.3 Animation from interactions | AAA (adopted) | Reduced motion honoured | OS setting on | `CONFIRMED` global rule + `framer-motion` check + welcome video |
| 2.4.1 Bypass blocks | A | Skip link to main content | Tab first | `PROPOSED` add "Skip to content" before the sidebar (none found by grep) |
| 2.4.2 Page titled | A | "{Page} · {Organisation}" | Inspect `document.title` | `CONFIRMED` template exists; name literal to replace (PRD-031) |
| 2.4.3 Focus order | A | Logical; dialog initial focus on the dialog, then first field | Tab | `CONFIRMED` dialog focuses its container (`tabIndex=-1`) |
| 2.4.4 Link purpose | A | Row links named by tag; "Open" links include the object | AT links list | — |
| 2.4.6 Headings and labels | AA | One `h1` per page; descriptive labels | Heading list | `CONFIRMED` `module-head h1`; admin sections `h2` |
| 2.4.7 Focus visible | AA | 3 px outline, 2 px offset everywhere | Tab in both themes | `CONFIRMED` global `:focus-visible`; search box `focus-within` outline |
| 2.4.11 Focus not obscured (minimum) | AA (new) | Sticky headers, fixed banners (offline, update) and the mobile bottom bar never cover the focused element | Tab to last rows with banners visible | `PROPOSED` `scroll-padding-bottom` for the 76 px mobile bar (`CONFIRMED` `mobile-nav-spacer` exists) and `scroll-margin` under sticky table headers |
| 2.5.1 Pointer gestures | A | No path gestures; long-press has an alternative | Check selection UI | — |
| 2.5.2 Pointer cancellation | A | Actions on `click`/up, not `mousedown` | Inspect | `CONFIRMED` backdrop closes on `onMouseDown` (`accessible-dialog.tsx`) — `PROPOSED` move to `click` and add the unsaved guard |
| 2.5.3 Label in name | A | Visible label is in the accessible name | AT | `CONFIRMED` nav items; icon buttons have `aria-label` |
| 2.5.7 Dragging movements | AA (new) | No drag-only interactions | Check "Customise layout" on Home if it drags | `ASSUMED` buttons only; verify |
| 2.5.8 Target size (minimum) | AA (new) | 24×24 CSS px or sufficient spacing, except inline links | Measure dismiss `X`, pagination, theme toggle halves (28 px `CONFIRMED`), camera select | `PROPOSED` icon-only buttons padded to 40 px |
| 3.1.1 Language of page | A | `lang="en"` and per-instance language later | `CONFIRMED` `layout.tsx` |
| 3.2.1/3.2.2 On focus / on input | A | No context change on focus or on select change without a button | Check year selector on Financials (changes data on change: acceptable as it is the control's purpose and announced) | `CONFIRMED` `financial-intelligence-page.tsx` |
| 3.2.3/3.2.4 Consistent navigation / identification | AA | Same nav order and icons on every page | `CONFIRMED` `app-navigation.ts` single source |
| 3.2.6 Consistent help | A (new) | Help link in the same relative place on every page | `CONFIRMED` "Help & resources" in every navigation set; `PROPOSED` support contact in the footer of auth and public pages |
| 3.3.1/3.3.3 Error identification / suggestion | A/AA | Errors in text, with how to fix | `screen-states.md` §1 copy |
| 3.3.2 Labels or instructions | A | Required marked; formats stated (serial, IANA zone) | — |
| 3.3.4 Error prevention (legal, financial, data) | AA | Destructive actions confirmable and reversible where possible | `CONFIRMED` `window.confirm` today; `PROPOSED` dialog pattern |
| 3.3.7 Redundant entry | A (new) | Do not re-ask for data already entered in the same process (bulk preview keeps edits; dispatch uses the picked employee's details) | Walk the assign → handover flow | `CONFIRMED` preview rows editable; `PROPOSED` MFA enrolment does not re-ask the password |
| 3.3.8 Accessible authentication (minimum) | AA (new) | No cognitive function test; paste allowed; password managers work; public handover needs no login | Login, MFA challenge, recovery code, public page | `CONFIRMED` public page token-only; `PROPOSED` MFA fields allow paste and `one-time-code` |
| 4.1.2 Name, role, value | A | Custom controls expose state | AT | `CONFIRMED` gaps: theme toggle lacks `aria-pressed`; filter toggle has `aria-expanded` |
| 4.1.3 Status messages | AA | Status via `role="status"`/`alert` without focus move | AT announces | `CONFIRMED` most notices; gap: `auth-status` has no role (`auth-form-shell.tsx`) |

## 3. Per-screen specifics (PRD-042 AC1 scope plus MFA)

### 3.1 Login, MFA enrolment and challenge, break-glass
| Check | Criterion | Verification |
| --- | --- | --- |
| Error paragraph announced | 4.1.3 | Submit wrong password; NVDA announces the message without focus change; fix: `role="alert"` on `.auth-status` |
| Button state while submitting | 4.1.2 | "Signing in…" and `disabled`; focus stays on the button |
| MFA code field | 3.3.8, 1.3.5 | Paste a code; `inputmode="numeric"`; `autocomplete="one-time-code"`; no CAPTCHA |
| QR code alternative | 1.1.1, 3.3.8 | Manual key is selectable text with a Copy button; `alt` on the QR image describes it as "QR code for authenticator app; use the manual key below if you cannot scan" |
| Recovery codes | 1.3.1, 3.3.7 | Codes in an ordered list; Copy and Download; acknowledgement checkbox labelled |
| Rate limiting | 2.2.1, 3.3.1 | Message states the wait time |
| Login panel contrast | 1.4.3 | White panel with `#1f2933` text in both themes (`CONFIRMED` forced light) |
| Organisation name as `h1` context | 2.4.6 | Panel: logo, name, `h1` "Sign in" |

### 3.2 Home dashboard
| Check | Criterion | Verification |
| --- | --- | --- |
| Metric tiles are links with the number and label in one accessible name | 2.4.4 | AT reads "Assets 1,240" |
| Charts and bars | 1.4.1, 1.1.1 | Values shown as text; bars `aria-hidden` or labelled |
| Section empties announced once | 4.1.3 | `eo-empty` with `role="status"` only where the content changes after load |
| Customise layout | 2.5.7, 2.1.1 | Checkbox list, no drag |
| First-run checklist | 1.3.1 | List with done/not done in text ("Done", "Not started"), not icon-only |
| Snapshot time | 3.1.1 | Formatted in the instance locale (PRD-030) |

### 3.3 Assets list and detail
| Check | Criterion | Verification |
| --- | --- | --- |
| Search has a label | 1.3.1 | `aria-label="Search current view"` (`CONFIRMED`); placeholder is not the only label |
| Filter panel | 4.1.2, 1.3.1 | `aria-expanded`/`aria-controls` (`CONFIRMED`); each select labelled (`CONFIRMED`) |
| Table | 1.3.1, 2.4.4 | `th scope="col"`; sort buttons with `aria-sort`; row link name is the tag |
| Result count announced | 4.1.3 | Polite region "Showing 1–25 of 312 assets" after filter change |
| Pagination | 2.4.6, 2.5.8 | `nav aria-label="{title} pages"` (`CONFIRMED`); buttons ≥ 24 px |
| Selection | 4.1.2 | Checkbox per row labelled "Select {tag}"; header checkbox "Select all on page" with mixed state |
| Detail timeline | 1.3.1 | Ordered list; dates as text; repair cost section absent without permission (`CONFIRMED`) |
| Status pills | 1.4.3 | Use the corrected light-theme values (`design-system.md` §3) |

### 3.4 Allocation dialog (Assign / Return / Bulk)
| Check | Criterion | Verification |
| --- | --- | --- |
| Dialog semantics | 4.1.2, 2.4.3 | `role="dialog"`, `aria-modal`, `aria-labelledby` (`CONFIRMED`); initial focus then Tab to the first field |
| Close | 2.1.2, 2.5.2 | Escape closes with focus return (`CONFIRMED`); backdrop on `click`, with unsaved guard (`PROPOSED`) |
| Pickers | 1.3.1, 4.1.2 | Type-ahead inputs use `datalist` (`CONFIRMED` `reporting-manager-picker.tsx`) or combobox with `aria-expanded`/`aria-activedescendant`; results announced |
| Validation | 3.3.1, 3.3.3 | Field messages with `aria-describedby`; summary `role="alert"`; first invalid focused |
| Bulk preview table | 1.3.1, 3.3.7 | Per-row status text; edits retained between preview and save (`CONFIRMED`) |
| Focus not obscured | 2.4.11 | Long preview scrolls inside the dialog; sticky action bar does not cover the focused row |

### 3.5 Public handover page
| Check | Criterion | Verification |
| --- | --- | --- |
| No authentication | 3.3.8 | Token in URL only; `referrer: no-referrer` (`CONFIRMED`) |
| Headings | 2.4.6 | `h1` "Did you receive these devices?" (`CONFIRMED`) |
| Device list | 1.3.1 | List or table with tag, type, model, serial |
| Buttons | 2.5.8, 2.4.7 | ≥ 44 px; focus visible on the light panel |
| Error | 4.1.3 | `role="alert"` (`CONFIRMED`) |
| Reflow | 1.4.10 | 320 px with no horizontal scroll |
| Language and locale | 3.1.1 | `lang` set; dates in the instance locale |
| Help | 3.2.6 | Support contact line in the footer on every state |

### 3.6 Stocktake photo batch
| Check | Criterion | Verification |
| --- | --- | --- |
| Camera preview group | 1.3.1 | `role="group" aria-label="Camera preview"` (`CONFIRMED`) |
| Quality guidance | 4.1.3 | `aria-live="polite"` message (`CONFIRMED`); the guide box is `aria-hidden` (`CONFIRMED`) |
| Camera select | 1.3.1, 2.5.8 | Labelled (`CONFIRMED`); ≥ 24 px |
| Upload progress | 4.1.3 | "Uploading n of m…" in a status region |
| Denied camera | 3.3.3 | Platform-neutral instructions plus the upload alternative (`CONFIRMED` alternative exists) |
| Offline | 4.1.3 | Offline banner `role="status"` (`CONFIRMED`) and queued count |
| Target size on tablet | 2.5.8 | Capture, retake, delete buttons ≥ 44 px |

### 3.7 Administration (users, organisation, branding, security, integrations, API)
| Check | Criterion | Verification |
| --- | --- | --- |
| Long page structure | 1.3.1, 2.4.1 | Hub with sub-pages (`ia-navigation.md` §2.3) or at least an in-page table of contents with skip targets |
| Destructive actions | 3.3.4 | Dialog confirmation replaces `window.confirm`; delete reason text visible (self-delete reason is a `title` today — `CONFIRMED`) |
| Status messages | 4.1.3 | `role="status" aria-live="polite"` (`CONFIRMED` `admin-notice`) |
| Secrets | 1.3.5, 3.3.8 | Secret fields `type="password"` with a Show toggle; never pre-filled |
| Colour picker (branding) | 1.4.3, 3.3.3 | Hex input labelled; contrast result in text with the ratio; adjusted colour explained |
| Logo upload | 1.1.1 | Preview `alt` = organisation name |
| Time zone picker | 3.3.2, 4.1.2 | Combobox with list; invalid value message |
| Integration stage status | 1.4.1 | Status chips with text, not colour alone |
| Tokens shown once | 3.3.7, 4.1.3 | Token in a read-only field with Copy; confirmation announced |
| Lead (read-only) view | 4.1.2 | Disabled controls with a visible reason |

## 4. Known findings from code reading (to fix under PRD-042 and the Top 10)

| # | Finding | Evidence | Criterion | Fix | Owner |
| --- | --- | --- | --- | --- | --- |
| F1 | Auth status message has no live-region role | `auth-form-shell.tsx` `<p className="auth-status">` | 4.1.3 | `role="alert"` | `frontend-engineer` |
| F2 | Theme toggle exposes no state | `assets-page.tsx` `aria-label="Toggle theme"` single button | 4.1.2 | `aria-pressed` or a radio group in Profile | `frontend-engineer` |
| F3 | Backdrop closes on `mousedown`; no unsaved guard | `accessible-dialog.tsx` | 2.5.2, 3.3.4 | `click` + guard | `frontend-engineer` |
| F4 | Native `window.confirm` for destructive actions (10 calls, 4 files) | grep | 3.3.4 consistency, theming | Dialog confirmation pattern | `frontend-engineer` |
| F5 | Inline `style={{}}` (10 usages, 4 files) dropped under production CSP | grep; `src/proxy.ts` `style-src-attr 'none'` | 1.3.2/1.4.10 (layout collapses), AGENTS.md rule | Classes in the module CSS | `frontend-engineer` |
| F6 | Light-theme success/warning pill text below 4.5:1 on tinted backgrounds | `globals.css` values; hand-computed (`ASSUMED`) | 1.4.3 | Values in `design-system.md` §3; QA measures | `frontend-engineer` |
| F7 | 10 px uppercase group labels and 10 px brand small text | `globals.css` `.nav-group`, `.brand-copy small` | readability (not a WCAG failure) | 12 px minimum | `frontend-engineer` |
| F8 | Free-text time zone input | `organisation-settings.tsx` `placeholder="Australia/Canberra"` | 3.3.2, 3.3.3 | IANA picker (PRD-030) | `frontend-engineer` |
| F9 | Product default name on login and public handover instead of the organisation | `login-form.tsx`, `public-handover.tsx` | 2.4.2 context; PRD-031 | Branding settings | `frontend-engineer` |
| F10 | No skip link | grep for "Skip to" returns nothing (`ASSUMED` absent) | 2.4.1 | Add before the sidebar | `frontend-engineer` |
| F11 | Delete-button reason only in `title` | `user-administration.tsx` | 1.4.13, 2.5.3 | Visible helper text or accessible tooltip | `frontend-engineer` |
| F12 | Mobile bottom bar and fixed banners may obscure focus | `globals.css` fixed elements | 2.4.11 | `scroll-padding` and banner placement | `frontend-engineer` |
| F13 | Android-specific camera denial copy | `stocktake-photo-batch.tsx` | 3.3.3 clarity | Platform-neutral copy | `frontend-engineer` |

## 5. ACR notes for `technical-writer`

- Edition: ITI VPAT 2.5Rev INT (WCAG 2.2 A/AA plus EN 301 549 and Section 508 columns).
- Product scope: the web application (authenticated), the public handover page, the public information pages; the Windows client is "Not Evaluated" until it is tested separately; PDF viewer content is "Not Applicable" for customer-uploaded documents.
- Claim only after `qa-engineer` evidence exists for every row above; no "Supports" without a test record (AGENTS.md: never invent evidence).
- Re-run the checklist on every STANDARD/FULL change that touches a listed screen; the checklist is the regression suite for PRD-042 AC2.
