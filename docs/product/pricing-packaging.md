# Pricing and packaging

Author: `product-strategist`. Date: 2026-11-17. Input: `docs/research/2026-11-17-competitive-landscape.md` ("Research §n", sources "[n]"). All competitor figures are list prices quoted in the research as of 2026-11-17; my arithmetic is marked as such. Prices below are `PROPOSED` list prices for validation with the first customers, not committed.

Resolves research handoff decision 2 (packaging metric). The SOC 2 timeline part of that decision is in `roadmap.md` open decision 2.

## 1. Pricing metric: managed assets, unlimited users

`PROPOSED`: the single pricing metric is **managed assets per instance**, sold in bands, with **unlimited users in every role** and a **private instance included**.

Definition (`PROPOSED`): a managed asset is an asset record in the register whose lifecycle status is not decommissioned (active, in stock, assigned, on loan, in repair). Decommissioned records never count and are never deleted — history is preserved (`CONFIRMED` immutability trigger on decommission records, Research §1; AGENTS.md data rule). Employee records, locations, repairs, stocktakes, handovers, reports and API calls are not metered. Count is read monthly from the instance; a customer may exceed a band by up to 10% until the next renewal, after which the next band applies.

Evidence for the metric:
- Every IT team member, auditor and finance user needs a login; metering agents would tax exactly the personas that make the product valuable (`PROPOSED` Research §6 observation 1; `CONFIRMED` seven roles including `auditor`, `financial`, `read_only` in `src/lib/auth/permissions.ts`).
- Per-asset bands are an established buyer expectation for a standalone register: ManageEngine AssetExplorer US$955/yr (250) to US$11,995/yr (10,000) [22] (`CONFIRMED` Research §3.5, §6).
- Agent-plus-pack pricing is the stated pain: Freshservice $19–$99 agent/month plus $125/month per 500 asset units, audit logs Enterprise-only [1][2]; ServiceDesk Plus assets only on Professional/Enterprise [23]; JSM Guard $4.35 user/month for SSO/SCIM/audit [10] (`CONFIRMED` Research §2 switching trigger (d), §6).
- Minimum asset counts frustrate sub-2,000 buyers (Lansweeper Starter 2,000 assets [17]); a 250-asset entry band avoids that (`CONFIRMED` Research §6).
- A private database per customer at a flat fee is already normal (Snipe-IT dedicated hosting $2,499.99–$7,500/yr [26]; "No multi-tenancy" [28]) and matches the architecture (`CONFIRMED` one SQLite database per instance, `src/lib/database/db-path.ts`, Research §1).

Rejected alternatives (`PROPOSED`):
- Per admin/agent: penalises auditors and finance; copies the competitor pain point.
- Per employee: punishes organisations with many non-device staff (retail, health) and is not how the product's value accrues.
- Per-feature add-ons for SSO, audit, API: explicitly a buyer grievance; these go in the base tier (Research §6 observation 3).

## 2. Tiers

All tiers include (`PROPOSED`, gated on `roadmap.md` Now items shipping): private instance and database; Entra, SAML 2.0 and generic OIDC SSO; SCIM provisioning; MFA for local accounts; full RBAC (seven roles); company-scoped audit log and activity export; published REST API with OpenAPI and webhooks; Intune/Entra reconciliation; Teams and email notifications; xlsx exports and the Power BI endpoint; employee-confirmed handovers, onboarding/offboarding, stocktakes with photos, repairs, budgets/TCO; encrypted daily backups with region pinning; standard DPA and sub-processor list; VPAT/ACR; email support with next-business-day response.

| Tier | Who | Deployment | What is different |
| --- | --- | --- | --- |
| **Professional** (hosted) | ICP core: 250–10,000 assets, commercial and public sector without sovereignty mandates | Private instance operated by us in the customer's chosen region from the committed list (`roadmap.md` open decision 3) | Everything above; 99.5% monthly availability target (`ASSUMED` achievable with single-instance Docker plus backups; `saas-architect` to confirm); customer-managed branding (name, logo, theme, domain) |
| **Sovereign** | Government, defence-adjacent, regulated buyers requiring onshore control or their own infrastructure | (a) Self-hosted on customer infrastructure from signed container images, or (b) dedicated hosting on an IRAP-assessed Australian cloud or an EU sovereign provider (hosting cost passed through at quote) | Professional features plus customer-held backup encryption keys, offline licence and controlled update channel, documented DR runbook with annual restore test evidence, quarterly upgrade assistance, security questionnaire support |
| **Enterprise** | >10,000 assets, multiple legal entities, or contractual requirements beyond the standard paper | Hosted or Sovereign | Quote-based; includes Premium support, 99.9% availability target, custom DPA and SLA, multiple organisation instances under one agreement, dedicated customer success contact |

Evidence: residency and sovereignty as packaging tiers rather than feature add-ons mirrors region choice at Freshservice/Atlassian [7][11] and ServiceNow's separate Protected Platform for AU government [34e] (`CONFIRMED` Research §5, §6 observation 2). Snipe-IT sells enterprise support at $4,999.99/yr including questionnaire help [27], which the Sovereign tier bundles (`CONFIRMED`).

## 3. Price list (USD, annual, list)

`PROPOSED`. Band prices are per instance per year, billed annually in advance. Each band's effective per-asset rate is shown for comparison with ManageEngine's US$3.80 to US$1.20 per asset per year [22] and Freshservice's US$3.00 per asset unit per year before agent seats ($125/month per 500 AU [2]; my arithmetic).

| Managed assets (up to) | Professional, hosted | Effective per asset/yr | Sovereign (band + fee) |
| --- | --- | --- | --- |
| 250 | $2,400 | $9.60 | $9,600 |
| 500 | $3,600 | $7.20 | $10,800 |
| 1,000 | $6,000 | $6.00 | $13,200 |
| 2,500 | $10,500 | $4.20 | $17,700 |
| 5,000 | $16,500 | $3.30 | $23,700 |
| 10,000 | $24,000 | $2.40 | $31,200 |
| >10,000 | Enterprise quote | — | Enterprise quote |

Sovereign fee: $7,200/yr flat on top of the band (`PROPOSED`; anchored between Snipe-IT Enterprise support $4,999.99/yr [27] and the labour of signed images, key custody, DR evidence and upgrade assistance; `ASSUMED` labour estimate). Dedicated sovereign hosting adds the provider's hosting cost at pass-through.

Why the rate is above ManageEngine and below Freshservice (`PROPOSED`): the band includes a private instance (worth $2,499.99–$7,500/yr at Snipe-IT's dedicated hosting list [26]), workflow depth ManageEngine's per-asset licence does not list (handover confirmation, leaver recovery, photo stocktakes: Research §4 `UNVERIFIED`/`MISSING` for comparators), and SSO/SCIM/audit/API that JSM and Freshservice charge extra for or gate [1][10]. The 250 band is a floor that covers hosting, backups and support for a single instance (`ASSUMED` hosting cost of a private instance US$600–1,800/yr; `saas-architect` to cost).

Currency (`PROPOSED`): publish USD, AUD and EUR price lists fixed for each calendar year rather than converting at invoice time; Freshservice publishes AU-specific pricing [3] and AU buyers expect AUD quotes (`CONFIRMED` [3]; `ASSUMED` buyer preference). Multi-year: 5% off for two years, 10% for three, paid annually (`ASSUMED` norm; Research §6 notes enterprise buyers expect negotiated multi-year deals).

## 4. Add-ons and services

| Item | Price (USD) | Evidence / rationale |
| --- | --- | --- |
| Premium support: 24×5, P1 response 1 hour, named contact, questionnaire assistance | $4,800/yr (included in Enterprise and Sovereign) | Snipe-IT Enterprise support $4,999.99/yr including security questionnaires [27] (`CONFIRMED` anchor; `PROPOSED` price) |
| Sandbox instance (copy of configuration, no production data, refreshed on request) | $1,800/yr | Freshservice gates sandbox to Enterprise [1]; selling it cheaply is a stated contrast (`CONFIRMED` anchor; `PROPOSED`). Must use the customer's own disposable copy, never seed data (AGENTS.md data rule) |
| Additional organisation instance under the same agreement (separate legal entity, own database) | 80% of that instance's band price | Multi-entity buyers; marginal hosting cost only (`PROPOSED`) |
| Standard onboarding (one-off): SSO and SCIM setup, Intune/Entra connection, xlsx import of assets and employees, two remote training sessions | $2,500 | Import tooling exists (`CONFIRMED` CODEMAP: asset import 1,000 rows/file, employee import 2,000 rows/file); implementation fees are normal in the category (ServiceNow from ~$40k, `UNVERIFIED` [34b]) |
| Migration package (one-off): mapping and import from Snipe-IT, Freshservice, ServiceDesk Plus or spreadsheets, reconciliation report | $7,500 | Switching triggers from those tools (`CONFIRMED` Research §2); `PROPOSED` price |
| Design-partner programme (first five customers) | 30% off year one; reference, case study and acceptance of SOC 2 Type I plus bridge letter in exchange | `PROPOSED`; see `roadmap.md` open decision 2 |

Not add-ons, deliberately (`PROPOSED`): SSO, SCIM, MFA, audit logs, API, Intune integration, regional hosting choice, depreciation and contracts when they ship. Gating any of these recreates the competitor grievances in Research §2 and §6.

## 5. Worked examples

List prices, USD, year one and steady state. Competitor comparisons use the research's list prices and are my arithmetic; third-party figures are marked `UNVERIFIED` as in the research.

### 5.1 500-asset customer

Profile (`ASSUMED`): Australian professional-services firm, 450 employees, 8 IT staff, 2 internal auditors, 1 finance controller, Entra ID and Intune via M365 E3, hosted in Sydney.

| Line | Year 1 | Year 2+ |
| --- | --- | --- |
| Professional, 500-asset band | $3,600 | $3,600 |
| Standard onboarding (one-off) | $2,500 | — |
| **Total** | **$6,100** | **$3,600** |
| Optional Premium support | +$4,800 | +$4,800 |

Everyone (8 IT, 2 auditors, 1 finance, admins) logs in; no seat count.

Alternatives at list:
- Freshservice Growth: 5 agents × $49 × 12 = $2,940 plus one 500-AU pack $1,500 = **$4,440/yr**; audit logs require Enterprise (custom price); auditors and finance need agent seats or no access [1][2] (`CONFIRMED` list prices; my arithmetic).
- ManageEngine AssetExplorer: no 500 band published; 1,000-asset band **US$2,995/yr** [22]; no private instance, handover confirmation or photo stocktake in the pricing page (`CONFIRMED` price; `UNVERIFIED` features).
- Snipe-IT Basic Hosting $399.99 + Basic support $449.99 = **$850/yr** [26][27]; manual, no Intune automation [42] (`CONFIRMED`).
- JSM Standard ~$21.50 × 5 agents × 12 ≈ $1,290 (`UNVERIFIED` [14]) plus Guard $4.35/user/month for SSO/SCIM across the Atlassian organisation [10].

Reading: we are above ManageEngine and Snipe-IT and below Freshservice-with-agents while including the features the others gate. If a 500-asset buyer still anchors on ManageEngine, the sales answer is the private instance plus handover/leaver workflow, not a discount.

### 5.2 5,000-asset customer

Profile (`ASSUMED`): state government agency or university, 4,000 staff, 25 IT staff across three sites, 4 auditors, finance team of 3, requires onshore sovereignty and a DR runbook.

Option A, Sovereign self-hosted:

| Line | Year 1 | Year 2+ |
| --- | --- | --- |
| 5,000-asset band | $16,500 | $16,500 |
| Sovereign fee (includes Premium support) | $7,200 | $7,200 |
| Migration package (one-off) | $7,500 | — |
| **Total** | **$31,200** | **$23,700** |

Option B, Professional hosted in Sydney with sandbox and Premium support: $16,500 + $1,800 + $4,800 = **$23,100/yr** (+ $7,500 migration in year one).

Alternatives at list:
- Freshservice Pro: 10 agents × $99 × 12 = $11,880 plus ten 500-AU packs $15,000 = **$26,880/yr**, excluding the on-premises ITAM option which is quote-only [1][2][8] (`CONFIRMED` list; my arithmetic).
- ManageEngine AssetExplorer 5,000 band **US$9,595/yr** [22]; add ServiceDesk Plus Professional if workflows are needed (assets only on Professional/Enterprise [23]) (`CONFIRMED`).
- Snipe-IT Medium Dedicated $5,000 + Enterprise support $4,999.99 ≈ **$10,000/yr** [26][27]; manual (`CONFIRMED`).
- ServiceNow HAM: quote-only; third-party planning range $70–$150 per fulfiller/month and implementation from ~$40k (`UNVERIFIED` [34a][34b]).

Reading: the Sovereign option sits under Freshservice Pro and far under ServiceNow while giving the buyer their own database on their own infrastructure. The gap to ManageEngine (about 2.5×) is the price of workflow depth, sovereignty deliverables and unlimited users; expect procurement to test it, and hold the band while trading on the migration package or multi-year discount.

## 6. Packaging rules for engineering and sales

- The instance must expose its managed-asset count to the operator (`PROPOSED`; requirement PRD-033 in `requirements.md`) so billing never needs database access.
- No feature flags by tier inside the application except Sovereign-only operational settings (key custody, update channel). Everything else is on for every customer (`PROPOSED`).
- Decommissioned, archived or historical records are never purged to lower a count (AGENTS.md data rule; `CONFIRMED`).

## 7. Open points for the user

See `roadmap.md` "Open decisions": decision 2 covers this metric and the SOC 2 timeline; decision 3 fixes the hosted regions that the Professional tier can list.
