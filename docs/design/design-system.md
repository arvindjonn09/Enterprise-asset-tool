# Design system: neutral white-label foundation

Author: `ux-designer`. Date: 2026-11-17. Inputs: `src/app/globals.css`, `src/app/workspace-design.css`, `src/app/brand-design.css`, `src/app/layout.tsx`, `src/app/manifest.ts`, `src/proxy.ts` (CSP lines), `src/components/shared/product-brand.tsx`, `src/components/auth/login-form.tsx`, `src/components/dashboard/executive-home.css` (grepped), bounded greps of `src/components/**` for `style={{`, `data-theme`, `prefers-reduced-motion`; `docs/product/requirements.md` PRD-031, PRD-042; benchmark pages cited in §10.
Labels: `CONFIRMED`, `PROPOSED`, `ASSUMED`.

## 1. What exists today (`CONFIRMED`)

Three stylesheets load in order in `src/app/layout.tsx`: `globals.css` → `workspace-design.css` → `brand-design.css`. Later files override earlier ones, so the **effective** theme is `brand-design.css` for anything it defines and `workspace-design.css` for the rest (`globals.css` values such as the purple accent `#665cf6` are dead defaults).

Token inventory:

| Token | Defined in | Effective value (light / dark) | Used for |
| --- | --- | --- | --- |
| `--brand-blue`, `--brand-dark-blue`, `--brand-medium-blue`, `--brand-light-blue`, `--brand-yellow`, `--brand-orange`, `--brand-dark-gray`, `--brand-medium-gray`, `--brand-light-gray` | `brand-design.css` | `#0055b9`, `#013965`, `#019be0`, `#8dc7e8`, `#ffdd01`, `#ff9d1a`, `#334149`, `#5e6770`, `#c5c6c8` | raw palette; sidebar, accent, text in light |
| `--font-ui`, `--font-heading` | `brand-design.css` | Arial, Helvetica, sans-serif | body and headings (overrides the system stack in `globals.css`) |
| `--bg`, `--surface`, `--surface-soft`, `--text`, `--muted`, `--border` | all three; `brand-design.css` wins | `#f4f6f8` / `#111f2c`, `#fff` / `#182a3a`, `#f2f6fa` / `#203649`, `#334149` / `#f2f6fa`, `#5e6770` / `#b5c4d1`, `#c8d3df` / `#435a6c` | surfaces and text |
| `--accent`, `--accent-strong`, `--accent-soft` | all three; `brand-design.css` wins | `#0055b9` / `#8dc7e8`, `#0055b9` / `#0055b9`, `#eaf3fc` / `#203f58` | links, focus ring, primary button, active pills |
| `--sidebar`, `--sidebar-border` | all three; `brand-design.css` wins | `#013965` / same, `#42637e` | navigation |
| `--success`, `--warning`, `--danger`, `--info` and `-soft` pairs | `globals.css` only | light `#15803d`, `#a16207`, `#b91c1c`, `#1d4ed8`; dark `#4ade80`, `#fbbf24`, `#f87171`, `#60a5fa` | status pills, notices |
| `--shadow` | `globals.css`, `workspace-design.css` wins | `0 8px 28px rgba(…)` | cards, dialogs |
| `--radius-sm/md/lg` | `globals.css` (9/12/16) overridden by `workspace-design.css` (6/8/10) | 6 / 8 / 10 px | — |
| `--space-1…6` | `globals.css` | 4, 8, 12, 16, 20, 24 px | route state only; most CSS uses literal px |

Theme switching: `html[data-theme]` set by a nonce'd inline script from `localStorage['assets-theme']` or `prefers-color-scheme` (`layout.tsx`); toggled in `assets-page.tsx` `setTheme`. Focus: global `:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px }` (`globals.css`). Reduced motion: transitions and animations collapsed to 0.01 ms (`globals.css`), plus component checks (`executive-home.tsx` `reduce`, welcome video).

Hardcoded colours outside tokens (`CONFIRMED`, to migrate): sidebar hover `#164c76`, active border `#8dc7e8`, workspace card `#12456d`, nav group `#bed5e8`, nav item `#e4eff8` (`brand-design.css`); theme toggle gradient `#2563eb→#7c3aed`, Microsoft button `#2563eb`, brand mark `#9333c8`, online dot `#22c55e`, connectivity banner `#b45309`, login purples `#38115a`/`#d8b4fe` (`globals.css`, overridden back to light by `workspace-design.css`); status colours `--st-*` in `executive-home.css`; PWA `theme_color: "#0055B9"` and `background_color` in `manifest.ts`; viewport `themeColor` in `layout.tsx`.

CSP (`CONFIRMED` `src/proxy.ts`): production `style-src 'self' 'nonce-…'`, `style-src-attr 'none'`, `script-src 'self' 'nonce-…' 'strict-dynamic'`. Consequence: `style=""` attributes are blocked; nonce'd `<style>` elements and same-origin stylesheets are allowed. Ten `style={{…}}` usages exist in four components (`executive-home.tsx` line 53, `m365-user-details.tsx`, `m365-users-page.tsx`, `operations-page.tsx` line 321) and must move to classes (AGENTS.md UI rule).

## 2. Principles (`PROPOSED`)

1. **Two layers, not three.** Raw palette (`--brand-*`) → semantic roles (`--color-*`, plus the existing `--bg`/`--accent` names kept as aliases). No component defines its own colour. This follows the global-token/alias-token split in Fluent 2 ("Global tokens are context-agnostic and store raw values"; alias tokens carry semantic meaning — https://fluent2.microsoft.design/design-tokens, accessed 2026-11-17) and Atlassian's "Design tokens are the single source of truth to name and store design decisions" (https://atlassian.design/foundations/tokens/, accessed 2026-11-17).
2. **Neutral by default.** The default theme is a blue-grey that no customer will mistake for a vendor's brand; the customer's accent is the only brand colour on screen.
3. **Customer overrides are data, not code.** Name, logo, accent, support contact live in settings and are injected as custom properties under the CSP (§6).
4. **Contrast is computed, not promised.** Every text/background pair in the semantic layer is ≥ 4.5:1; the accent override is checked at save time (§7).
5. **Quiet motion.** 150 ms for state changes, 250 ms for surfaces, none under `prefers-reduced-motion`.
6. **Existing names survive.** Components keep using `--bg`, `--surface`, `--accent` etc.; the new names are added beside them so the migration is incremental and the diff small (ponytail).

## 3. Token mapping: old → new (`PROPOSED`)

Layer 0 (raw, customer-replaceable): keep `--brand-*` as the palette but rename semantically neutral entries so a customer with a green brand is not editing "blue":

| Old | New (Layer 0) | Default | Note |
| --- | --- | --- | --- |
| `--brand-blue` | `--brand-primary` | `#1f5fa8` | neutral enterprise blue; the only colour a customer must set |
| `--brand-dark-blue` | `--brand-primary-deep` | `#133f73` | derived if not supplied (−20 L*) |
| `--brand-medium-blue` | `--brand-primary-bright` | `#3b82d4` | derived (+15 L*) |
| `--brand-light-blue` | `--brand-primary-tint` | `#a9c9ec` | derived (+45 L*); dark-theme accent |
| `--brand-yellow` | `--brand-highlight` | `#e3b505` | optional; charts and highlights only, never text |
| `--brand-orange` | removed | — | unused by semantic roles; status uses `--warning` |
| `--brand-dark-gray`, `--brand-medium-gray`, `--brand-light-gray` | `--neutral-900`, `--neutral-600`, `--neutral-300` | `#1f2933`, `#5b6672`, `#c4cbd3` | neutral ramp; add `--neutral-50…950` as needed |
| `--font-ui`, `--font-heading` | `--font-ui`, `--font-heading` (kept) | `ui-sans-serif, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif` | drop the Arial-first stack; the system stack renders better and loads nothing |

Layer 1 (semantic roles; aliases keep old names working):

| Old (kept as alias) | New semantic token | Light | Dark | Ratio vs its surface (ASSUMED, hand-computed; QA verifies) |
| --- | --- | --- | --- | --- |
| `--bg` | `--color-bg` | `#f4f6f8` | `#111a26` | — |
| `--surface` | `--color-surface` | `#ffffff` | `#18232f` | — |
| `--surface-soft` | `--color-surface-soft` | `#f2f5f8` | `#1f2c3a` | — |
| `--text` | `--color-text` | `#1f2933` | `#f1f5f9` | ≈ 15:1 both |
| `--muted` | `--color-text-muted` | `#5b6672` | `#b3c0cd` | ≈ 5.6:1 / 9:1 |
| `--border` | `--color-border` | `#c9d3de` | `#3f5366` | non-text 3:1 on surface |
| `--accent` | `--color-accent` (links, focus, active) | `var(--brand-primary)` | `var(--brand-primary-tint)` | ≈ 7:1 / 9:1 on bg |
| `--accent-strong` | `--color-accent-strong` (primary button bg, white text) | `var(--brand-primary)` | `var(--brand-primary)` | ≈ 7:1 with white |
| `--accent-soft` | `--color-accent-soft` (selected rows, info chips) | `#e9f1fb` | `#223a55` | text on it uses `--color-accent-text` |
| new | `--color-accent-text` (accent-coloured text on soft/surface) | `var(--brand-primary-deep)` | `var(--brand-primary-tint)` | ≥ 7:1 |
| `--sidebar`, `--sidebar-border` | `--color-nav-bg`, `--color-nav-border` | `#13202e` (neutral) | same | nav text `#e6edf5` ≈ 13:1 |
| new | `--color-nav-text`, `--color-nav-text-muted`, `--color-nav-hover`, `--color-nav-active` | `#e6edf5`, `#aab9ca`, `#1f2f42`, `var(--brand-primary)` | same | replaces hardcoded `#e4eff8`, `#bed5e8`, `#164c76`, active blue |
| `--success`/`-soft` | `--color-success-text`, `--color-success-bg` | `#166534` on `#e4f3ea` | `#4ade80` on `#163524` | ≈ 6.3:1 (today's `#15803d` is ≈ 4.4:1 on the soft tint — fails for 11px pill text) |
| `--warning`/`-soft` | `--color-warning-text`, `--color-warning-bg` | `#854d0e` on `#fbefe0` | `#fbbf24` on `#3a2d12` | ≈ 6:1 (today's `#a16207` ≈ 4.3:1 on the tint — fails) |
| `--danger`/`-soft` | `--color-danger-text`, `--color-danger-bg` | `#b91c1c` on `#fbe9e9` | `#f87171` on `#3d1d1d` | ≈ 5.6:1 |
| `--info`/`-soft` | `--color-info-text`, `--color-info-bg` | `#1d4ed8` on `#e8eefb` | `#60a5fa` on `#1b2d4d` | ≈ 5.8:1 |
| new | `--color-focus` | `var(--color-accent)` | same | 3:1 against adjacent colours (2.4.11/1.4.11); outline 3px + 2px offset (`CONFIRMED` current) |
| new | `--color-on-accent` | `#ffffff` | `#ffffff` | — |

Status colours in `executive-home.css` (`--st-*`) map to the four status roles plus `--neutral-600` for retired; the chart-only `--st-assigned`/`--st-other` map to `--brand-primary` and `--brand-primary-bright`.

Layer 2 (component tokens) is not introduced; components read Layer 1 directly (ponytail: no speculative abstraction).

## 4. Type, spacing, radius, elevation, motion (`PROPOSED`, anchored on `CONFIRMED` values)

**Type scale** (base 14 px, line-height 1.5 — `CONFIRMED` `workspace-design.css`):

| Token | Size / line | Weight | Use | Today |
| --- | --- | --- | --- | --- |
| `--text-xs` | 12 / 16 | 500–600 | captions, table headers (uppercase, +.045em), pills, kbd | 10–11 px in `nav-group`, `brand-copy small`, `kbd`, `pill` → raise to 12 (readability; not a WCAG failure but a demo-quality issue) |
| `--text-sm` | 13 / 18 | 400 | table cells, secondary copy, nav items | 13 (`CONFIRMED`) |
| `--text-md` | 14 / 21 | 400 | body, inputs | 14 |
| `--text-lg` | 16 / 24 | 600 | card titles `h3`, dialog section heads | 15 |
| `--text-xl` | 20 / 26 | 600 | `h2`, home welcome | 21 |
| `--text-2xl` | 25 / 30 | 650, −.025em | page `h1` | 25 (`CONFIRMED`) |
| `--text-metric` | 28 / 32, tabular-nums | 650 | KPI numbers | 28 (`CONFIRMED` `home-totals strong`) |

**Spacing**: keep `--space-1…6` (4–24) and add `--space-7: 32px`, `--space-8: 40px`. Page gutter `clamp(20px, 3vw, 40px)` (`CONFIRMED`), 16 px on phones.

**Radius**: `--radius-sm: 6px` (inputs, buttons, pills 4px), `--radius-md: 8px` (cards, table), `--radius-lg: 10px` (dialogs), `--radius-full: 999px` (avatars, toggles). These are the effective values today (`workspace-design.css`); `globals.css` 9/12/16 are dead and should be deleted.

**Elevation**: `--shadow-1: 0 1px 2px rgba(16,24,40,.06)` (cards), `--shadow-2: 0 8px 28px rgba(16,24,40,.10)` (popovers; today's `--shadow`), `--shadow-3: 0 24px 64px rgba(16,24,40,.18)` (dialogs). Dark theme raises alpha by .08. Borders carry structure; shadows are secondary.

**Motion**: `--duration-fast: 150ms` (hover, focus, toggles — `CONFIRMED` .15s), `--duration-base: 250ms` (sheets, dialogs, chips), `--ease: cubic-bezier(.2,.8,.2,1)`. Under `prefers-reduced-motion: reduce` all durations become 0 (keep the existing global rule) and `framer-motion` entrances are disabled (`CONFIRMED` `executive-home.tsx` already checks `reduce`). No parallax, no autoplay (welcome video already respects this).

**Density**: `comfortable` (defaults above) and `compact` (table rows 36 px, 12/13 px text) via `html[data-density="compact"]`, stored per user.

## 5. Light and dark themes

- Theme is `html[data-theme="light|dark"]` (`CONFIRMED`); add `system` as the stored preference that resolves at load in the existing nonce'd script. The toggle becomes a three-option control in Profile and a quick toggle in the top bar with `aria-pressed`.
- Both themes share Layer 0; Layer 1 flips. The customer's accent is used as-is on light surfaces (after the contrast guard) and as its tint on dark surfaces for text/links, while buttons keep the accent with white text in both.
- `color-scheme` is declared per theme (`CONFIRMED` in `workspace-design.css`) so native controls match.
- Login panel: light surface in both themes (`CONFIRMED` `workspace-design.css` forces light on `.login-background`); remove the purple gradient leftovers in `globals.css` and `brand-design.css` once the neutral theme lands.
- Manifest `theme_color`/`background_color` and viewport `themeColor` are generated from the saved branding (both are server-rendered: `manifest.ts` is a route; `layout.tsx` metadata) — no client script needed.

## 6. Per-customer override mechanism under the CSP (`PROPOSED`)

What is overridden: organisation name, logo (light and optional dark variant), `--brand-primary` (one hex), optional `--brand-highlight`, support contact. Everything else derives.

Two viable mechanisms; both satisfy `style-src 'self' 'nonce-…'` and `style-src-attr 'none'`:

**Option A (recommended): nonce'd `<style>` in `layout.tsx`.**
- `layout.tsx` already reads the nonce from `x-nonce` and emits a nonce'd `<script>`; add a nonce'd `<style>` that sets `html[data-brand] { --brand-primary: #…; --brand-primary-deep: #…; --brand-primary-bright: #…; --brand-primary-tint: #…; --brand-highlight: #…; }` from the saved settings (server component, one DB read, cached in memory keyed by settings version).
- Selector `html[data-brand]` (specificity 0,1,1) beats `:root` (0,1,0) in `brand-design.css` regardless of stylesheet order, so the layout need not care about CSS load order.
- Derived shades are computed server-side once at save time and stored with the setting, so the style block is five lines of literal hex (no client-side colour maths, nothing inline per component).
- Logo: `/api/branding/logo?v={version}` served from the database directory like help uploads (same validation path, PNG/SVG, size cap; SVG sanitised; served with `Content-Type` fixed and `Content-Disposition: inline`), referenced by `<img src>` in `product-brand.tsx`. `img-src 'self'` is already allowed.
- Fallback mark: initials of the organisation name (first letters of the first two words) instead of the literal "AM" (`CONFIRMED` `product-brand.tsx`).
- Trade-off: the style block is per request (tiny) and cannot be cached separately; fine.

**Option B: same-origin stylesheet `/api/branding/theme.css`.**
- `<link rel="stylesheet">` with `ETag` from the settings version; `style-src 'self'` allows it. Cacheable, shareable with the public handover page and the Windows client, but one more route, cache invalidation on save, and a flash of default theme if the stylesheet loads after paint.
- Choose B only if a customer needs more than a handful of tokens (full theme JSON) — the upgrade path from A, not the start.

Rejected: client-side `element.style.setProperty` from a script (works under CSP because the CSSOM is not an attribute, but flashes on load and breaks when JavaScript is late); fixed preset palettes (customers expect their own hex).

Where the name and logo must appear (`CONFIRMED` literals to replace): `login-form.tsx` `brandName="Asset Management"`; `product-brand.tsx` default `name`; `layout.tsx` metadata title template and `applicationName`; `manifest.ts` `name`/`short_name`/`description`/`theme_color`; `public-handover.tsx` `<ProductBrand />` without a name; email templates (handover, invitation, reset — `src/lib/email/mailer.ts`, worker notices); dispatch print page; Windows client title (`windows-installer/`). PRD-031 AC1.

## 7. Contrast guard for the accent (`PROPOSED`, PRD-031 AC2)

At save time (server, pure function, unit-tested in a smoke script):
1. Parse hex; compute relative luminance (WCAG 2.x formula).
2. Check `--brand-primary` vs `#ffffff` (button text) ≥ 4.5:1. If it fails, derive `--brand-primary-deep` by reducing L* in OKLCH/HSL steps until ≥ 4.5:1 and use it for `--color-accent-strong` and `--color-accent-text`; keep the original for non-text accents (icons, chart fills, active borders ≥ 3:1).
3. Check `--brand-primary-tint` vs the dark `--color-bg` ≥ 4.5:1; derive lighter if needed.
4. Return `{ ok, adjusted: { … }, ratios }`; the settings page shows the ratios and the adjusted swatches with the copy in `screen-states.md` §12.3.
5. Never save a combination that fails; the fallback is stored explicitly, not computed at render.

## 8. Components and patterns (`PROPOSED` on `CONFIRMED` classes)

| Component | Existing class(es) | Rules |
| --- | --- | --- |
| Buttons | `.primary`, `.actions button`, `.dialog-actions button`, `.auth-form button` | min-height 38 px (44 on auth and mobile); primary = `--color-accent-strong` + white; secondary = surface + border; danger = `--color-danger-text` border/text, filled on hover; icon-only buttons need `aria-label` and 40 px hit area |
| Inputs | `.field input/select/textarea`, `.auth-form input` | 1 px `--color-border`, 2 px accent on focus (outline, not border change), `aria-describedby` for help and errors, `uppercase` class for serials (`CONFIRMED`) |
| Pills | `.pill.{available,assigned,in-repair,…}` | map to the four status roles + neutral; 12 px; never colour-only: text always present |
| Tables | `.data-table` | header `--text-xs` uppercase on `--color-surface-soft`; row hover `--color-surface-soft`; selected row `--color-accent-soft`; sticky header; `aria-sort`; row link via the tag cell, whole row clickable |
| Cards | `.card`, `.metric`, `.decision-metrics article` | radius-md, border, `--shadow-1` |
| Notices | `.notice`, `.admin-notice`, `.operations-notice`, `.dashboard-error`, `.public-error` | one `Notice` component with `tone` (info/success/warning/danger), `role="status"` or `"alert"`, optional Dismiss and action |
| Empty state | `.operations-empty`, `.eo-empty`, `State` | one `EmptyState` component (icon, title, body, actions) |
| Dialog | `.backdrop`, `.dialog`, `AccessibleDialog` | radius-lg, `--shadow-3`, max-width 560 (forms) / 960 (previews); add `unsavedGuard` prop; confirmation variant with `tone="danger"` |
| Skeleton | new `.skeleton` | surface-soft blocks with no animation under reduced motion |
| Toast | none today; not introduced | page-level notices are enough (ponytail); revisit if background jobs need it |
| Charts | `executive-home.css` bars, `progress` | fills from the status roles; never the only carrier of meaning; values labelled |

## 9. Accessibility floor (summary; full checklist in `accessibility-checklist.md`)

Contrast ≥ 4.5:1 text, ≥ 3:1 UI and focus; focus visible everywhere (`CONFIRMED` global rule; no component may set `outline: 0` without a replacement); targets ≥ 24×24 (WCAG 2.5.8) with 44 px on touch-first screens; reduced motion honoured globally (`CONFIRMED`); no information by colour alone; no inline styles (CSP and maintainability); every icon-only control labelled; every list and form state announced once.

## 10. Benchmarks (patterns only; accessed 2026-11-17)

- Fluent 2 design tokens — global vs alias token layers; theme support for light, dark and high contrast with contrast maintained across the system. https://fluent2.microsoft.design/design-tokens
- Atlassian Design System tokens — tokens as the single source of truth; token picker and searchable library (we mirror this with the mapping table in §3). https://atlassian.design/foundations/tokens/
- Stripe Dashboard — `?` keyboard-shortcut overlay; pinned "Shortcuts" for recent pages; Branding settings for logo and colours applied to customer-facing surfaces; Sandboxes separate from live data. https://docs.stripe.com/dashboard/basics
- Linear keyboard shortcuts documentation (https://linear.app/docs/keyboard-shortcuts) returned 404 and the ServiceNow Horizon design system site (https://horizon.servicenow.com/) returned 403 at access time; no claims are made from them.

## 11. Top 10 UX changes with the highest impact on a buyer's first demo (`PROPOSED`)

Effort: S ≤ 1 day, M ≤ 1 week, L > 1 week. Routes per AGENTS.md.

| # | Change | Why it matters in a demo | Effort | Owner | PRD |
| --- | --- | --- | --- | --- | --- |
| 1 | **Organisation name and logo everywhere**: login, sidebar, page titles, manifest, public handover page, emails, packing slip (replace the literals listed in §6) | The buyer sees their own name on the first screen and in the employee's email | M | `frontend-engineer` (+ `backend-data-engineer` for settings and logo storage) | PRD-031 |
| 2 | **Accent override with contrast guard** (§6 Option A, §7) and the neutral default theme (§3) | "Make it look like ours" answered live in Administration | M | `frontend-engineer`, `backend-data-engineer` | PRD-031 |
| 3 | **Locale-correct dates and currency**: remove `en-AU`/`Australia/Sydney`/`USD`/`AUD` literals on Home and Financials; IANA and ISO pickers in settings | A Frankfurt or Austin prospect stops reading the moment they see Sydney time | M | `backend-data-engineer`, `frontend-engineer` | PRD-030 |
| 4 | **First-run checklist and honest empty states** with import / Intune actions (`journeys.md` 1.3, `screen-states.md` §3–4) | A trial instance with zero data looks intentional, not broken; no sample data needed | M | `frontend-engineer` | PRD-070 (link), AGENTS.md data rule |
| 5 | **Employee confirmation as the centrepiece**: branded public page, custody timeline on the asset, Resend, Home priority for unconfirmed | The differentiator no comparator shows natively (research §4) becomes visible in two clicks | S | `frontend-engineer` | PRD-031, PRD-012 |
| 6 | **Command palette and typed global search** (`ia-navigation.md` §4) | "Find serial X" in any screen; reads as a modern enterprise tool | L | `frontend-engineer`, `backend-data-engineer` | PRD-010 (shared query) |
| 7 | **Server-side lists with URL state, saved views, selection and bulk actions** (`ia-navigation.md` §3) | "Filter by site, save the view, assign 40 laptops" is the P1 proof; also the scale story for 50,000 assets | L | `backend-data-engineer`, `frontend-engineer` | PRD-010 |
| 8 | **Consistent confirmation and status components**: replace `window.confirm` (10 calls), add unsaved-changes guard, one `Notice`/`EmptyState`, remove the 10 inline `style={{}}` usages | Native browser dialogs and CSP-dropped styles look unfinished on a projector | S | `frontend-engineer` | PRD-042 |
| 9 | **Connect Microsoft 365 stepper with Test connection and Sync now** (`journeys.md` §2) | The Microsoft-native wedge demonstrated end-to-end in five minutes | M (UI); backend STANDARD | `frontend-engineer`, `backend-data-engineer` | PRD-002, PRD-070 |
| 10 | **Security and API administration pages**: providers, MFA policy, break-glass badge, tokens shown once, webhook delivery log | The CISO's questions ("SSO? MFA? API?") answered by showing screens, not slides | M (UI); backend FULL | `frontend-engineer` with `backend-data-engineer`; gate `security-compliance-engineer` | PRD-001/002/004/005/010/012 |
