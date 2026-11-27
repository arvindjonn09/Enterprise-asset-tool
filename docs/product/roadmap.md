# Roadmap: Now / Next / Later

Author: `product-strategist`. Date: 2026-11-17. Inputs: `docs/research/2026-11-17-competitive-landscape.md` ("Research §n", sources "[n]"), `requirements.md` (PRD IDs), `pricing-packaging.md`, `positioning.md`. Labels: **must-have** = procurement blocker without which no enterprise deal closes; **table-stakes** = expected by every comparator, absence costs deals in evaluation; **differentiator** = wins deals, not required to be shortlisted. Routes and owners follow `AGENTS.md`; every item passes `code-reviewer`; STANDARD and FULL also pass `qa-engineer`; FULL passes `security-compliance-engineer` and ends with user acceptance of residual risk.

Principle (`PROPOSED`, from Research §7 recommendation 8): "Now" is strictly the must-have-to-sell pack. No new feature work starts until the Now gate is met, except small items that unblock a signed design partner.

## Now: the release gate for the first paying customers

Order is the suggested build sequence; items 1–3 can run in parallel with 5–7 because they touch different code. Target: one release, "Enterprise 1.0", with the gate below.

| # | Item | Label | PRD | Route | Owner (gate) | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | SAML 2.0 and generic OIDC SSO, keeping Entra OIDC as default; "require SSO" generalised | must-have | PRD-001, 002 | FULL | `backend-data-engineer`; ADR `saas-architect`; gate `security-compliance-engineer` | Research §7 item 1; §4 MISSING; [10][28] |
| 2 | SCIM 2.0 provisioning with group-to-role mapping | must-have | PRD-003 | FULL | `backend-data-engineer` | Research §7 item 1; [10][45] |
| 3 | TOTP MFA for local accounts with enforced policy; break-glass administrator | must-have | PRD-004, 005 | FULL | `backend-data-engineer`, `frontend-engineer`; criteria `ux-designer` | Research §7 item 2; [5][28]; WCAG 2.2 Accessible Authentication [44c] |
| 4 | Published REST API v1 with per-company tokens, OpenAPI served from the validator, minimum webhook events | table-stakes (Gartner inclusion criterion) | PRD-010, 011, 012 | FULL (tokens, permission mapping), STANDARD (endpoints, docs) | `backend-data-engineer`; ADR `saas-architect`; docs `technical-writer` | Research §7 item 4; [41][29]; §4 MISSING |
| 5 | Encrypted backups with per-instance keys (customer-held for Sovereign); region-pinned storage; restore-test evidence | must-have | PRD-020, 021 | FULL | `backend-data-engineer`, `saas-architect`; gate `security-compliance-engineer` | Research §7 item 5; §4 MISSING; [44f] |
| 6 | Instance locale settings (time zone, currency, date format) replacing Sydney/AUD defaults in 12 files | must-have (for any non-AU customer), table-stakes otherwise | PRD-030 | STANDARD | `backend-data-engineer`, `frontend-engineer` | Research §1 region assumptions; §7 item 5 |
| 7 | Instance branding and domain; configuration-only identifiers check; managed-asset count | table-stakes | PRD-031, 032, 033 | STANDARD (branding), FULL (domain/TLS), FAST (032, 033) | `frontend-engineer`, `saas-architect`, `backend-data-engineer` | AGENTS.md product direction; Research §4 white-label PARTIAL |
| 8 | Compliance evidence pack: DPA with sub-processor list, security overview and pen-test summary, WCAG 2.2 AA audit with fixes and VPAT/ACR, SOC 2 Type I readiness | must-have | PRD-040, 041, 042, 043 | STANDARD for accessibility fixes; otherwise documents/process | `security-compliance-engineer`, `technical-writer`, `ux-designer`, `frontend-engineer` | Research §7 item 3; [44a][44b][44c][44f][44g] |
| 9 | Hosted operations baseline: scripted provisioning per customer, monitoring and alerting, patch cadence, RPO/RTO statement, exit procedure | must-have (hosted tier cannot be sold without it) | PRD-050 | FULL | `saas-architect`; `backend-data-engineer`; gate `security-compliance-engineer`; SLA text `technical-writer` | Research §5 DR evidence [44f]; AGENTS.md "SLA-grade operability" |

Release gate "Enterprise 1.0" (`PROPOSED`; resolves research handoff decision 3, part one):
- All nine items APPROVED or CONDITIONALLY_APPROVED with named residual-risk owners (AGENTS.md verdicts).
- `npm run lint`, `npx tsc --noEmit`, `npm run build`, `npm test` pass on the release build; known pre-existing failures listed in `AGENTS.md` are either fixed or explicitly carried with a ticket.
- A timed restore from an encrypted backup into a fresh instance succeeds in the committed regions.
- The sales pack exists: positioning one-pager, price list, DPA, security overview, ACR, API reference.
- No customer instance contains vendor-supplied sample data (AGENTS.md first priority).

Deliberately excluded from Now (`PROPOSED`): depreciation and contracts (finance persona is a secondary buyer; no comparator in the top four blocks a deal on it — Research §4 shows `MISSING`/`UNVERIFIED` across the board), Intune drift reports, passkeys, US region, Jamf/Google, scan page. They are first in Next.

## Next: first two quarters after Enterprise 1.0

| # | Item | Label | PRD | Route | Owner |
| --- | --- | --- | --- | --- | --- |
| 10 | Straight-line depreciation; contracts/PO/warranty renewal records with alerts | table-stakes for P3 (ServiceNow/Ivanti/Freshservice Pro model it [3][34c][36]) | PRD-060, 061 | STANDARD | `backend-data-engineer`, `frontend-engineer`; criteria `ux-designer` |
| 11 | Intune drift report (Intune-only, register-only, primary-user mismatch, stale sync) with one-click record creation | differentiator | PRD-070 | STANDARD | `backend-data-engineer`, `frontend-engineer` |
| 12 | Entra leaver trigger opening offboarding with unreturned devices | differentiator | PRD-071 | STANDARD | `backend-data-engineer` |
| 13 | Service desk integration recipes (JSM, Freshservice, ServiceDesk Plus) and full webhook catalogue | table-stakes (positioning promise) | PRD-080, 012 | STANDARD | `technical-writer`, `backend-data-engineer` |
| 14 | Audit event API and SIEM push | table-stakes for P2 | PRD-081 | STANDARD | `backend-data-engineer` |
| 15 | Finance dataset for Power BI with data-free template | differentiator | PRD-062 | STANDARD | `backend-data-engineer`, `technical-writer` |
| 16 | SOC 2 Type II observation and report | must-have for larger enterprise deals (not for design partners) | PRD-090 | process | `security-compliance-engineer` |
| 17 | US hosted region | table-stakes for US buyers | PRD-091 | FULL | `saas-architect` |
| 18 | Sandbox instance provisioning; passkeys for local accounts | table-stakes (sandbox) / differentiator (passkeys) | PRD-092, 006 | FULL | `saas-architect`, `backend-data-engineer` |

## Later: beyond two quarters, revisit with customer evidence

| # | Item | Label | PRD | Route | Owner |
| --- | --- | --- | --- | --- | --- |
| 19 | ISO/IEC 27001 certification | table-stakes for EU/AU enterprise and government | PRD-100 | process | `security-compliance-engineer` |
| 20 | IRAP assessment and Australian sovereign hosting partner | must-have for AU federal government only | PRD-101 | FULL | `saas-architect`, `security-compliance-engineer` |
| 21 | Jamf and Google Workspace reconciliation | differentiator (mixed estates) | PRD-102 | STANDARD | `backend-data-engineer` |
| 22 | Native barcode/QR scan page | differentiator (field use) | PRD-103 | STANDARD | `frontend-engineer` |
| 23 | Group reporting across a customer's instances | Enterprise tier enabler | PRD-104 | FULL | `saas-architect` |
| 24 | Declining-balance depreciation and disposal accounting | table-stakes for P3 in larger finance teams | PRD-105 | STANDARD | `backend-data-engineer` |

Non-goals are listed in `requirements.md` §K and are not on any horizon.

## Sequencing notes for `saas-architect` and engineers (`PROPOSED`)

- Items 1–3 and 4 share `src/lib/auth/`; one ADR should cover the provider abstraction, token storage (reuse the hashed `reporting_tokens` pattern in `src/lib/reporting/reporting-auth.ts` — `CONFIRMED`) and session lifecycle, so that SAML, OIDC, SCIM, API tokens and MFA do not each invent a store.
- Item 5 changes `scripts/backup.mjs`, `scripts/restore.mjs`, `src/lib/database/database-restore.ts` and the `assets-backup` service; it is the only Now item touching Docker besides item 9 and the domain part of item 7. Bundle those into one FULL review.
- Item 6 is wide (12 files) but mechanical; do it before item 8's accessibility audit so the audit sees final date/currency rendering.
- Keep hotspot files from growing (`AGENTS.md`): API v1 should be new route modules calling existing `src/lib/` services, not additions to `src/app/api/assets/route.ts`.

## Open decisions for the user

Each has a recommended default; say "accept" or change it. Evidence labels as elsewhere.

### Decision 1: positioning — standalone Microsoft-native HAM versus head-on with ITSM asset modules
- Recommended default: **standalone Microsoft-native hardware asset system of record that integrates with the customer's existing service desk via API and webhooks** (`positioning.md` §1, §4).
- Evidence: ticketing and discovery are crowded and bundled [1][14][17][22]; the product's lead is workflow depth and its gap is platform hygiene, not ticketing (`CONFIRMED` Research §4 reading); Intune's read-only, weekly-refresh inventory without finance or custody fields is the wedge [37][37c]; buyers resent agent-seat and identity add-on pricing [1][10][23] (`CONFIRMED` Research §2, §6).
- Consequence if changed: head-on competition requires ticketing and discovery (non-goals), a different pricing metric (agents), and moves items 10–15 behind a multi-year build.

### Decision 2: packaging metric and SOC 2 timeline
- Recommended default, metric: **managed assets per instance in bands, unlimited users, private instance included, SSO/SCIM/MFA/audit/API in every tier; Professional (hosted), Sovereign (self-host or dedicated sovereign hosting, +$7,200/yr), Enterprise (quote)**; price list in `pricing-packaging.md` §3 (`PROPOSED`, anchored on ManageEngine per-asset bands [22], Snipe-IT flat private hosting [26][27], Freshservice packs and gating [1][2]).
- Recommended default, SOC 2: **start readiness now (PRD-043) and schedule a Type I examination to land with Enterprise 1.0; begin the Type II observation period immediately after and target a six-month window, so the Type II report arrives roughly nine to twelve months from today. Sell to design partners on Type I plus pen-test summary, DPA and a bridge-letter commitment; do not pursue deals that contractually require Type II before it exists.**
- Evidence: SOC 2 Type II is the standard questionnaire item [44f][44g] and every top-four comparator holds it [6][18][24] (`CONFIRMED`). Timeline: vendor and consultant guidance (no AICPA primary source found) puts Type I at 3–6 months of preparation and a first Type II observation window typically at 6 months, with 3 months the shortest seen in practice and 12 months standard thereafter — `ASSUMED` until the chosen auditor confirms. Sources accessed 2026-11-17: https://www.scrut.io/hub/soc-2/soc-2-compliance-timeline ; https://bastion.tech/learn/soc2/how-long-does-soc2-take ; https://drata.com/grc-central/soc-2/type-1-vs-type-2 ; https://www.tcsa.in/learn/soc-2-observation-period (all secondary).
- Needs from the user: auditor budget and selection; agreement that design-partner discounts (30% year one) trade for Type I acceptance.

### Decision 3: first-release gate and hosted regions
- Recommended default, gate: **Enterprise 1.0 = the nine Now items and the gate checklist above; depreciation/contracts and new differentiators start only after the gate** (`PROPOSED`, Research §7 recommendation 8 and handoff).
- Recommended default, regions: **commit to Australia (Sydney) and the EU (Frankfurt or Dublin) for the first hosted offer; add the US in Next (PRD-091) when a US prospect is in pipeline; offer Sovereign self-host anywhere from day one.**
- Evidence: the code and the existing deployment assume Sydney/AUD (`CONFIRMED` Research §1); APAC is the fastest-growing region [40]; comparators publish AU and EU residency [7][11][24], so a hosted offer without both loses evaluations; each region adds sub-processor, DPA and DR-test obligations (PRD-021, 050), which argues for two at launch rather than three (`PROPOSED`). US demand is `ASSUMED` until a prospect exists; the Sovereign tier covers any region immediately.
- Needs from the user: hosting provider(s) per region (affects sub-processor list and the IRAP path in Later), and confirmation that the first design partners are Australian.

### Decision 4 (new, smaller): design-partner programme
- Recommended default: **five design partners at 30% off year one, in exchange for reference rights, a case study and acceptance of Type I plus bridge letter** (`pricing-packaging.md` §4; `PROPOSED`).
- Needs from the user: confirm the discount and the count.
