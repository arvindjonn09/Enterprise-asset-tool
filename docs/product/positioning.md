# Positioning: Asset Management — Enterprise Edition

Author: `product-strategist`. Date: 2026-11-17. Input: `docs/research/2026-11-17-competitive-landscape.md` (cited below as "Research §n" and by its numbered sources "[n]"), `docs/CODEMAP.md`, `AGENTS.md`, bounded greps of `src/`.
Evidence labels: `CONFIRMED` (file or source), `PROPOSED` (my recommendation), `ASSUMED` (unverified; to be validated with the first customers).

"The product" below means the de-branded application in this repository; the customer-facing name is configurable per instance (`CONFIRMED`: `ASSETS_ORGANISATION_NAME`, `src/components/shared/product-brand.tsx`, Research §1).

## 1. Category and positioning decision

`PROPOSED` (resolves research handoff decision 1): sell as a **standalone, Microsoft-native hardware asset management (HAM) system of record** that integrates with the customer's existing service desk through a published API and webhooks. Do not compete head-on with ITSM asset modules or discovery tools.

Evidence:
- Ticketing and discovery are crowded and bundled: Freshservice, JSM, ServiceDesk Plus sell assets as an add-on to agent seats; Lansweeper and ManageEngine own discovery (`CONFIRMED` Research §2, §3, §7 "Explicitly not recommended now").
- The product's measured lead is workflow depth (employee-confirmed handovers, leaver recovery, photo-evidenced stocktakes, finance) and its measured gap is platform hygiene (identity, API, attestations) — not ticketing (`CONFIRMED` Research §4 gap table reading).
- Intune is the wedge: read-only inventory, 7-day refresh, no purchase/warranty/cost/custodian fields, warranty not planned [37][37c] (`CONFIRMED` Research §3.11). Every target buyer already pays for Intune through M365 E3/E5 [37b].
- Buyers resent paying for agents to get asset tracking and for identity add-ons to get SSO (switching triggers (d), JSM Guard $4.35/user [10], Freshservice audit logs Enterprise-only [1]) (`CONFIRMED` Research §2, §6).

## 2. Ideal customer profile (ICP)

| Dimension | ICP | Evidence |
| --- | --- | --- |
| Organisation size | 250–10,000 managed hardware assets (roughly 200–7,000 employees); sweet spot 500–5,000 | `CONFIRMED` price anchors cluster here: ManageEngine bands 250–10,000 [22]; Lansweeper's 2,000 minimum frustrates smaller buyers [17][20]; Freshservice 500-AU packs [2] (Research §6). `PROPOSED` bounds. |
| Microsoft 365 dependency | Entra ID is the identity source; Intune (Plan 1 via E3/E5) manages Windows/macOS/mobile; Teams and Exchange Online in use | `CONFIRMED` product has Entra OIDC SSO, Intune reconciliation, Teams webhook, Graph mail (Research §1); Intune Plan 1 bundled with E3/E5 [37b] |
| IT maturity | Has an MDM but no asset system of record, or an outgrown spreadsheet/Snipe-IT; 2–20 IT staff touching assets; auditors and finance need read access | `CONFIRMED` r/sysadmin threads seek automated alternatives to Snipe-IT [42]; `ASSUMED` staff counts |
| Industry | Regulated or audited mid-market: professional services, healthcare, education, local/state government, financial services, not-for-profit with grant audits | `CONFIRMED` Gartner frames HAM as an executive priority and "single source of truth" [41]; AU government anchors on PSPF/ISM/Essential Eight [44d]. `ASSUMED` vertical list. |
| Region | Australia first, then EU, then US | `CONFIRMED` code assumptions are Sydney/AUD (Research §1); APAC is the fastest-growing region [40]; competitors publish AU/EU/US residency [7][11][24]. `PROPOSED` order (see `roadmap.md` open decision 3). |
| Buying trigger | Audit finding or leaver device loss; Intune/MDM rollout exposes missing finance/custody data; ITSM renewal price shock; Lansweeper/Freshservice repricing | `CONFIRMED` switching triggers (a)–(d), Research §2 |
| Deployment preference | Hosted private instance in their region by default; self-host/sovereign for government and defence-adjacent buyers | `CONFIRMED` private DB per customer is a market norm (Snipe-IT [28]); AU government expects onshore data and IRAP [44d][44j] |
| Disqualifiers | Needs network discovery or CMDB as the primary job; needs a service desk; <100 assets; Google Workspace-only shops (until a later integration) | `PROPOSED` from Research §7 "not recommended now" |

## 3. Personas and jobs-to-be-done

Four buying/using personas plus the employee as a secondary user. Role labels, not invented names.

### P1. IT Operations Manager (economic user, day-to-day owner)
- Organisation role: runs the IT service team; owns the device fleet; 50–2,000+ devices per site.
- Jobs-to-be-done: know who has what without manual entry; reconcile the register with Intune automatically; issue and return devices with proof; stop chasing leavers; run stocktakes that auditors accept; export to Excel/Power BI (`CONFIRMED` Research §2 row 1 [42][4][37]).
- Success metrics (`PROPOSED`, validate with first customers): register-vs-Intune match rate ≥ 98%; leaver devices recovered within 10 working days ≥ 95%; stocktake completed per site in ≤ 1 day with photo evidence; zero spreadsheet side-registers.
- Objections: "Intune already has inventory" (answer: read-only, 7-day refresh, no custody/finance [37]); "we'd rather use the asset module in our service desk" (answer: per-agent pricing and feature gating [1][23]; integrate via API instead); "migration effort" (answer: xlsx import caps of 1,000 assets/2,000 employees per file exist — `CONFIRMED` CODEMAP "Shared asset screens").
- Product features used: Assets, Allocations (bulk assign), Handovers, Dispatch, Stocktakes, Repairs, Onboarding/Offboarding, M365 users, Reports (`CONFIRMED` CODEMAP Screens).

### P2. CISO / IT Security Lead (approver, risk owner)
- Jobs-to-be-done: reduce risk from untracked hardware; enforce SSO and MFA; evidence for ISO 27001 / SOC 2 / Essential Eight asset-inventory controls; residency; vendor attestations (`CONFIRMED` Research §2 row 2 [41][44f][44g]).
- Success metrics (`PROPOSED`): 100% of logins via Entra SSO or MFA; immutable audit trail exported to SIEM; backup encryption and DR test evidence on file; vendor questionnaire answered from a standing evidence pack.
- Objections: no SOC 2/ISO certificate (`CONFIRMED` gap, Research §4); local accounts without MFA; unencrypted backups; single-developer-style vendor risk (`ASSUMED`).
- Features used: Admin (users, roles), Activity/audit, Microsoft SSO, backup/restore settings (`CONFIRMED` CODEMAP).

### P3. Finance Controller / Asset Accountant (secondary buyer)
- Jobs-to-be-done: budget vs actual, TCO per device, repair spend by currency, vendor spend, warranty renewals; later depreciation and contract renewals (`CONFIRMED` Research §2 row 3 [34c][36]).
- Success metrics (`PROPOSED`): month-end asset finance report produced from the system without re-keying; repair spend variance explained; warranty expiries forecast ≥ 90 days ahead.
- Objections: no depreciation schedule or PO/contract objects today (`CONFIRMED` Research §1, §4); wants Power BI access without an IT login (answer: per-company Power BI bearer token exists — `CONFIRMED` `src/lib/reporting/reporting-auth.ts`).
- Features used: Financials, admin/financials, Reports, Power BI endpoint, `financial` role (`CONFIRMED` `src/lib/auth/permissions.ts` role `financial`).

### P4. Procurement / Legal / Privacy Officer (gatekeeper)
- Jobs-to-be-done: sign a standard DPA with GDPR Art. 28(3) terms; see the sub-processor list; confirm onshore hosting; get an accessibility conformance report (VPAT/ACR); confirm exit and data-return terms; AU government: PSPF/ISM/IRAP alignment (`CONFIRMED` Research §2 row 4 [44a][44b][44d]).
- Success metrics (`PROPOSED`): contract signed on the standard paper without redlines to security clauses; questionnaire turnaround ≤ 5 working days.
- Objections: no VPAT, no DPA template, no published hosting regions, no certificate (`CONFIRMED` gaps, Research §4).
- Features used: public privacy/support/data-request pages (`CONFIRMED` CODEMAP "Public information"); the evidence pack (to be produced).

### Secondary: Employee (end user)
- Jobs: confirm receipt of devices from a link without a login; return devices at exit; self-serve help content (`CONFIRMED` Research §2 row 5; CODEMAP Handovers, Help & resources).
- This persona is why the handover workflow is a differentiator: no top-four comparator shows a native employee confirmation link in the sources reviewed (`CONFIRMED` Research §4 row "Employee-confirmed handover"; `UNVERIFIED` for ServiceNow mobile).

## 4. Positioning statement

> For IT teams in Microsoft 365 organisations with 250 to 10,000 devices, Asset Management — Enterprise Edition is the hardware asset system of record that fills the gaps Intune leaves: who holds each device, what it cost, and proof that it came back. It runs as the customer's own private instance in their region, with SSO, MFA, audit trail and API included in every tier. Unlike ITSM asset modules that charge per agent and gate security features, and unlike discovery tools that cannot evidence physical custody, it is bought on managed assets alone and integrates with the service desk the customer already owns.

Components:
- Category: hardware asset management (HAM) system of record. `PROPOSED`.
- For whom: ICP above. `PROPOSED`.
- Key benefit: custody, cost and recovery evidence that Intune and discovery tools do not hold. `CONFIRMED` capability baseline (Research §1) and Intune gap [37].
- Proof points available today (`CONFIRMED` Research §1): employee-confirmed grouped handovers with immutable events; leaver device recovery alerts; photo-evidenced offline stocktakes; repairs with per-repair currency; budgets, TCO, vendor spend; Intune/Entra reconciliation; seven-role RBAC enforced at API boundaries; company-scoped audit log; private SQLite instance per customer; nonce CSP and same-origin protection.
- Proof points required before the claim is honest (`CONFIRMED` gaps, Research §4; see `roadmap.md` Now): SAML/OIDC + SCIM, MFA, published API, encrypted region-pinned backups, de-regionalised defaults, DPA/VPAT/security pack.

## 5. One-line difference versus the top alternatives

Top three by segment overlap (Research §4): Freshservice, Jira Service Management Assets, ManageEngine (ServiceDesk Plus / AssetExplorer). Lansweeper and Snipe-IT are listed as frequent secondary comparators.

| Alternative | Their strength | Our one-line difference | Evidence |
| --- | --- | --- | --- |
| Freshservice ITAM | Full ITSM with discovery, SOC 2/ISO attestations, four hosting regions | Asset-only pricing with no agent seats, no 500-unit packs, audit logs and sandbox in every tier; Intune sync is reconciliation with custody and finance, not a weekly refresh that never deletes | `CONFIRMED` [1][2][4][6][7][9] |
| Jira Service Management Assets | Atlassian ecosystem, data residency in five regions, schema-driven objects | No per-agent licence, no Guard add-on for SSO/SCIM/audit, no object caps; a ready-made HAM model instead of a schema project; private instance rather than shared cloud | `CONFIRMED` [10][11][12][14][16] |
| ManageEngine (SDP / AssetExplorer) | Cheapest per-asset list prices, AU data centres, Intune actions | Employee-confirmed handovers, leaver recovery and photo stocktakes that an asset-count licence from ManageEngine does not include; asset tracking is not an edition upgrade; your own instance and database | `CONFIRMED` [22][23][24][25]; Research §4 rows Handover/Stocktake `UNVERIFIED` for ME |
| Lansweeper (secondary) | Discovery depth, hardware inventory 9.6 on G2 | We evidence physical custody and finance, which discovery cannot; no 2,000-asset minimum | `CONFIRMED` [17][20][21] |
| Snipe-IT (secondary) | Free/open source, own database, SAML and 2FA | Automation (Intune/Entra sync, workflows, notifications, finance) that Snipe-IT users leave for; same private-database model with enterprise support | `CONFIRMED` [26][28][42] |
| Intune alone (status quo) | Already paid for, device compliance | We add purchase, warranty, cost, custodian, location and history that Intune does not hold and keep it reconciled | `CONFIRMED` [37][37b][37c] |

## 6. Messaging guardrails

- Never claim SOC 2, ISO 27001, IRAP, or WCAG conformance until the evidence exists; say "SOC 2 Type I report available / Type II in observation" only once true (`CONFIRMED` gap, Research §4; AGENTS.md operating contract).
- Never claim discovery, CMDB or ticketing; say "integrates with your service desk via API and webhooks" only after PRD-010/PRD-012 ship.
- Do not use former-customer or vendor names in product strings (`CONFIRMED` AGENTS.md "Repository hygiene").

## 7. Assumptions to validate with the first three customers

1. `ASSUMED` Buyers accept a per-asset metric with unlimited logins as cheaper than agent seats once the comparison is shown (Research §6 observation 1).
2. `ASSUMED` A SOC 2 Type I report plus pen-test summary and DPA is enough for design-partner customers while Type II is in observation (see `roadmap.md` open decision 2).
3. `ASSUMED` Australian mid-market buyers prefer a hosted private instance in Sydney over self-hosting; government buyers require the Sovereign tier.
4. `ASSUMED` The employee-confirmation link is a decisive demo moment; measure demo-to-trial conversion with and without it.
