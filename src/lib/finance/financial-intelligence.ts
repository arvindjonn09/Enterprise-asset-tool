import "server-only";
import { repairCurrencySql } from "@/core/database/migrations/repair-currency";

import { migrateAssetManagementSchema } from "@/lib/assets/asset-management";
import { getDb } from "@/lib/database/assets-db";
import { randomId } from "@/lib/database/assets-db";
import type { getSessionUser } from "@/lib/auth/auth-store";
import { PublicError } from "@/lib/http/http-errors";

export type FinancialClassification = "actual" | "calculated" | "estimated" | "forecast";
export type FinancialReportName =
  | "executive-summary"
  | "vendor-spend"
  | "asset-costs"
  | "department-costs"
  | "employee-costs"
  | "unused-assets"
  | "repairs"
  | "replacement-forecast"
  | "cost-optimisation"
  | "monthly-spend"
  | "lifecycle";

export type FinancialFilters = {
  dateFrom?: string;
  dateTo?: string;
  financialYear?: string;
  vendor?: string;
  department?: string;
  location?: string;
  category?: string;
  manufacturer?: string;
  model?: string;
  status?: string;
  currency?: string;
  page?: number;
  pageSize?: number;
};

type AssetRow = {
  id: string; assetTag: string; serialNumber: string; category: string; manufacturer: string; model: string;
  status: string; location: string; vendor: string; purchaseDate: string; purchasePriceMinor: number | null;
  currency: string; warrantyCostMinor: number | null; expectedLifecycleMonths: number | null;
  expectedReplacementDate: string; replacementCostMinor: number | null; residualValueMinor: number | null;
  estimatedCurrentValueMinor: number | null; createdAt: string; employeeId: string; employeeName: string;
  department: string; employeeLocation: string; lastReturnedAt: string;
};
type RepairRow = { id: string; assetId: string; vendor: string; costMinor: number; currency: string; status: string; openedAt: string; resolvedAt: string };
type EventRow = { id: string; assetId: string; type: string; classification: FinancialClassification; date: string; amountMinor: number; currency: string; vendor: string };
type WarrantyRow = { assetId: string; costMinor: number; currency: string; startDate: string; expiryDate: string };
type DisposalRow = { assetId: string; date: string; valueMinor: number; currency: string; method: string };
type LifecycleRow = { assetId: string; fromStatus: string; toStatus: string; occurredAt: string };
type SessionUser = NonNullable<ReturnType<typeof getSessionUser>>;

export function australianFinancialYear(value: Date | string) {
  const date = value instanceof Date ? value : new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) throw new PublicError("Invalid date.", 400);
  const year = date.getUTCFullYear();
  const start = date.getUTCMonth() >= 6 ? year : year - 1;
  return `FY${start}-${String(start + 1).slice(-2)}`;
}

export function financialYearRange(label: string) {
  const match = /^FY(\d{4})-(\d{2})$/.exec(label);
  if (!match || Number(match[2]) !== (Number(match[1]) + 1) % 100) throw new PublicError("Use a financial year such as FY2026-27.", 400);
  return { from: `${match[1]}-07-01`, to: `${Number(match[1]) + 1}-06-30` };
}

export function calculateTco(input: {
  purchaseMinor?: number | null; repairMinor?: number | null; maintenanceMinor?: number | null;
  warrantyMinor?: number | null; disposalMinor?: number | null; residualMinor?: number | null;
}) {
  const costs = (input.purchaseMinor || 0) + (input.repairMinor || 0) + (input.maintenanceMinor || 0) + (input.warrantyMinor || 0);
  return {
    actualMinor: costs - (input.disposalMinor || 0),
    estimatedLifecycleMinor: costs - (input.disposalMinor || input.residualMinor || 0),
  };
}

function monthsBetween(from: string, to: Date) {
  if (!from) return 0;
  const date = new Date(`${from.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return 0;
  return Math.max(0, (to.getUTCFullYear() - date.getUTCFullYear()) * 12 + to.getUTCMonth() - date.getUTCMonth());
}

function addMonths(date: string, months: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCMonth(value.getUTCMonth() + months);
  return value.toISOString().slice(0, 10);
}

function within(date: string, filters: FinancialFilters) {
  if (!date) return false;
  return (!filters.dateFrom || date >= filters.dateFrom) && (!filters.dateTo || date <= filters.dateTo);
}

function sum<T>(rows: T[], value: (row: T) => number | null) {
  return rows.reduce((total, row) => total + (value(row) ?? 0), 0);
}

export function averagePurchasePrice(rows: { purchasePriceMinor: number | null }[]) {
  const priced = rows.filter(row => row.purchasePriceMinor != null);
  return priced.length ? Math.round(sum(priced, row => row.purchasePriceMinor) / priced.length) : null;
}

function group<T>(rows: T[], key: (row: T) => string) {
  const result = new Map<string, T[]>();
  for (const row of rows) result.set(key(row) || "Not recorded", [...(result.get(key(row) || "Not recorded") || []), row]);
  return result;
}

function paginate<T>(rows: T[], filters: FinancialFilters) {
  const page = Math.max(1, filters.page || 1);
  const pageSize = Math.min(500, Math.max(1, filters.pageSize || 100));
  return { rows: rows.slice((page - 1) * pageSize, page * pageSize), pagination: { page, pageSize, total: rows.length, pages: Math.ceil(rows.length / pageSize) } };
}

function load(companyId: string) {
  migrateAssetManagementSchema();
  const database = getDb();
  const assets = database.prepare(`select assets.id,assets.name as assetTag,upper(coalesce(assets.serial_number,'')) as serialNumber,
    assets.type as category,coalesce(assets.brand,'') as manufacturer,coalesce(assets.model,'') as model,assets.status,
    coalesce(assets.location,'') as location,coalesce(assets.vendor,'') as vendor,coalesce(assets.purchase_date,'') as purchaseDate,
    assets.purchase_price_minor as purchasePriceMinor,coalesce(assets.purchase_currency,'AUD') as currency,
    assets.warranty_cost_minor as warrantyCostMinor,assets.expected_lifecycle_months as expectedLifecycleMonths,
    coalesce(assets.expected_replacement_date,'') as expectedReplacementDate,assets.replacement_cost_minor as replacementCostMinor,
    assets.residual_value_minor as residualValueMinor,assets.estimated_current_value_minor as estimatedCurrentValueMinor,
    assets.created_at as createdAt,coalesce(employees.employee_id,'') as employeeId,coalesce(employees.full_name,'') as employeeName,
    coalesce(employees.department,'') as department,coalesce(employees.location,'') as employeeLocation,
    coalesce((select max(returned_at) from asset_allocations history where history.company_id=assets.company_id and history.asset_id=assets.id),'') as lastReturnedAt
    from assets
    left join asset_allocations active on active.company_id=assets.company_id and active.asset_id=assets.id and active.returned_at is null
    left join asset_employees employees on employees.company_id=active.company_id and employees.id=active.employee_id
    where assets.company_id=?`).all(companyId) as AssetRow[];
  const repairs = database.prepare(`select id,asset_id as assetId,coalesce(vendor,'') as vendor,cost_minor as costMinor,${repairCurrencySql("asset_repairs")} as currency,status,
    opened_at as openedAt,coalesce(resolved_at,'') as resolvedAt from asset_repairs where company_id=?`).all(companyId) as RepairRow[];
  const events = database.prepare(`select id,asset_id as assetId,event_type as type,classification,event_date as date,
    amount_minor as amountMinor,currency,coalesce(vendor_name,'') as vendor from asset_financial_events where company_id=?`).all(companyId) as EventRow[];
  const warranties = database.prepare(`select asset_id as assetId,cost_minor as costMinor,currency,
    coalesce(warranty_start_date,'') as startDate,coalesce(warranty_expiry_date,'') as expiryDate from asset_warranties where company_id=?`).all(companyId) as WarrantyRow[];
  const disposals = database.prepare(`select asset_id as assetId,decommissioned_at as date,coalesce(disposal_value_minor,0) as valueMinor,
    coalesce(disposal_currency,'AUD') as currency,coalesce(disposal_method,outcome,'') as method from asset_decommissions where company_id=?`).all(companyId) as DisposalRow[];
  const lifecycle = database.prepare(`select asset_id as assetId,coalesce(from_status,'') as fromStatus,to_status as toStatus,
    occurred_at as occurredAt from asset_lifecycle_events where company_id=? order by asset_id,occurred_at`).all(companyId) as LifecycleRow[];
  const rules = database.prepare(`select repair_replace_ratio_bps as repairRatio,minimum_replacement_age_months as minimumAge,
    unused_asset_days as unusedDays,replacement_warning_months as warningMonths from asset_financial_rules where company_id=?`).get(companyId) as
    { repairRatio: number; minimumAge: number; unusedDays: number; warningMonths: number } | undefined;
  return { assets, repairs, events, warranties, disposals, lifecycle, rules: rules || { repairRatio: 5000, minimumAge: 36, unusedDays: 30, warningMonths: 12 } };
}

export function getFinancialReport(companyId: string, report: FinancialReportName, input: FinancialFilters = {}, now = new Date()) {
  const filters = { ...input };
  if (filters.financialYear) Object.assign(filters, financialYearRange(filters.financialYear));
  const currency = (filters.currency || "AUD").toUpperCase();
  const data = load(companyId);
  const scopedAssets = data.assets.filter((asset) =>
    (!filters.vendor || asset.vendor.toLowerCase() === filters.vendor.toLowerCase()) &&
    (!filters.department || asset.department.toLowerCase() === filters.department.toLowerCase()) &&
    (!filters.location || asset.location.toLowerCase() === filters.location.toLowerCase()) &&
    (!filters.category || asset.category.toLowerCase() === filters.category.toLowerCase()) &&
    (!filters.manufacturer || asset.manufacturer.toLowerCase() === filters.manufacturer.toLowerCase()) &&
    (!filters.model || asset.model.toLowerCase() === filters.model.toLowerCase()) &&
    (!filters.status || asset.status.toLowerCase() === filters.status.toLowerCase()));
  const assets = scopedAssets.filter((asset) => asset.currency === currency);
  const ids = new Set(assets.map((asset) => asset.id));
  const scopedIds = new Set(scopedAssets.map((asset) => asset.id));
  // A repair can be paid in a different currency from the asset's purchase. Spend follows the repair's currency,
  // counts include every repair, and per-asset cost totals only add amounts in the asset's own currency.
  const assetRepairs = data.repairs.filter((row) => scopedIds.has(row.assetId) && within(row.openedAt, filters));
  const repairSpend = assetRepairs.filter((row) => row.currency === currency);
  const repairs = repairSpend.filter((row) => ids.has(row.assetId));
  const repairFacts = (assetId: string) => {
    const rows = assetRepairs.filter((row) => row.assetId === assetId);
    return { repairCount: rows.length, lastRepairDate: rows.map((row) => row.resolvedAt || row.openedAt).sort().at(-1) || "" };
  };
  const events = data.events.filter((row) => ids.has(row.assetId) && row.currency === currency && within(row.date, filters));
  const warranties = data.warranties.filter((row) => ids.has(row.assetId) && row.currency === currency && (!row.startDate || within(row.startDate, filters)));
  const disposals = data.disposals.filter((row) => ids.has(row.assetId) && row.currency === currency && within(row.date, filters));
  const assetCosts = assets.map((asset) => {
    const repairMinor = sum(repairs.filter((row) => row.assetId === asset.id), (row) => row.costMinor);
    const maintenanceMinor = sum(events.filter((row) => row.assetId === asset.id && ["maintenance", "support", "adjustment"].includes(row.type)), (row) => row.amountMinor);
    const warrantyMinor = sum(warranties.filter((row) => row.assetId === asset.id), (row) => row.costMinor);
    const disposalMinor = sum(disposals.filter((row) => row.assetId === asset.id), (row) => row.valueMinor);
    const tco = calculateTco({ purchaseMinor: asset.purchasePriceMinor, repairMinor, maintenanceMinor, warrantyMinor, disposalMinor, residualMinor: asset.residualValueMinor });
    const ageMonths = monthsBetween(asset.purchaseDate || asset.createdAt, now);
    const replacementDate = asset.expectedReplacementDate || (asset.purchaseDate && asset.expectedLifecycleMonths ? addMonths(asset.purchaseDate, asset.expectedLifecycleMonths) : "");
    const estimatedCurrentValueMinor = asset.estimatedCurrentValueMinor ?? (asset.purchasePriceMinor != null && asset.expectedLifecycleMonths && asset.purchaseDate
      ? Math.max(asset.residualValueMinor || 0, Math.round(asset.purchasePriceMinor * Math.max(0, 1 - ageMonths / asset.expectedLifecycleMonths))) : null);
    const replacementCostMinor = asset.replacementCostMinor ?? asset.purchasePriceMinor;
    const latestQuote = events.filter((row) => row.assetId === asset.id && row.type === "repair_quote").sort((a, b) => b.date.localeCompare(a.date))[0];
    let recommendation = "KEEP", recommendationReason = "No replacement threshold has been reached.";
    if (replacementCostMinor && latestQuote) {
      const ratioBps = Math.round(latestQuote.amountMinor * 10000 / replacementCostMinor);
      if (ageMonths >= data.rules.minimumAge && ratioBps >= data.rules.repairRatio) {
        recommendation = "REVIEW";
        recommendationReason = `Device age is ${(ageMonths / 12).toFixed(1)} years. Repair quote is ${(ratioBps / 100).toFixed(1)}% of the estimated replacement cost.`;
      } else if (ratioBps < data.rules.repairRatio) {
        recommendation = "REPAIR";
        recommendationReason = `Repair quote is ${(ratioBps / 100).toFixed(1)}% of the estimated replacement cost.`;
      }
    } else if (replacementDate && replacementDate <= now.toISOString().slice(0, 10)) {
      recommendation = "REVIEW";
      recommendationReason = `Expected replacement date ${replacementDate} has passed.`;
    }
    return { ...asset, repairMinor, maintenanceMinor, warrantyMinor, disposalMinor, totalCostOfOwnershipMinor: tco.actualMinor,
      estimatedLifecycleTcoMinor: tco.estimatedLifecycleMinor, estimatedCurrentValueMinor, replacementCostMinor, replacementDate,
      ...repairFacts(asset.id),
      ageMonths, recommendation, recommendationReason };
  });

  let result: unknown;
  let pagination: ReturnType<typeof paginate> ["pagination"] | undefined;
  if (report === "asset-costs") ({ rows: result, pagination } = paginate(assetCosts, filters));
  else if (report === "vendor-spend") result = [...group(assetCosts, (row) => row.vendor).entries()].map(([vendor, rows]) => ({ vendor,
    totalSpendMinor: sum(rows, (row) => row.purchasePriceMinor), assetCount: rows.length,
    averagePurchasePriceMinor: averagePurchasePrice(rows),
    totalRepairCostMinor: sum(rows, (row) => row.repairMinor), totalLifecycleCostMinor: sum(rows, (row) => row.totalCostOfOwnershipMinor) }));
  else if (report === "department-costs" || report === "employee-costs") {
    const byEmployee = report === "employee-costs";
    result = [...group(assetCosts, (row) => byEmployee ? (row.employeeName || "Unassigned") : (row.department || "Unassigned")).entries()]
      .map(([name, rows]) => ({ [byEmployee ? "employee" : "department"]: name, assetCount: rows.length,
        purchaseCostMinor: sum(rows, (row) => row.purchasePriceMinor), totalCostOfOwnershipMinor: sum(rows, (row) => row.totalCostOfOwnershipMinor),
        averageCostPerAssetMinor: rows.length ? Math.round(sum(rows, (row) => row.totalCostOfOwnershipMinor) / rows.length) : 0 }));
  } else if (report === "unused-assets") {
    const cutoff = new Date(now.getTime() - data.rules.unusedDays * 86400000).toISOString().slice(0, 10);
    const unused = assetCosts.filter((row) => row.status === "Available" && (row.lastReturnedAt || row.createdAt).slice(0, 10) <= cutoff)
      .map((row) => ({ ...row, unusedSince: (row.lastReturnedAt || row.createdAt).slice(0, 10),
        valueClassification: "estimated", opportunityClassification: "avoided_future_cost",
        potentialAvoidedFutureCostMinor: row.replacementCostMinor || 0 }));
    ({ rows: result, pagination } = paginate(unused, filters));
  } else if (report === "repairs") {
    // Assets bought in another currency appear with only their repair amounts; their other money fields are in the asset's currency, so they are blanked.
    const otherCurrencyAssets = scopedAssets.filter((asset) => asset.currency !== currency && repairSpend.some((row) => row.assetId === asset.id))
      .map((asset) => ({ ...asset, currency, purchasePriceMinor: null, warrantyCostMinor: null, replacementCostMinor: null, residualValueMinor: null, estimatedCurrentValueMinor: null, repairMinor: sum(repairSpend.filter((row) => row.assetId === asset.id), (row) => row.costMinor), ...repairFacts(asset.id) }));
    result = [...assetCosts.filter((row) => row.repairCount), ...otherCurrencyAssets].sort((a, b) => b.repairMinor - a.repairMinor);
  }
  else if (report === "replacement-forecast") {
    const years = new Map<number, typeof assetCosts>();
    for (const row of assetCosts.filter((item) => item.replacementDate && item.replacementCostMinor)) {
      const year = Number(row.replacementDate.slice(0, 4)); years.set(year, [...(years.get(year) || []), row]);
    }
    result = [...years.entries()].sort(([a], [b]) => a - b).map(([year, rows]) => ({ year, classification: "forecast",
      assetCount: rows.length, estimatedExpenditureMinor: sum(rows, (row) => row.replacementCostMinor || 0),
      categories: [...group(rows, (row) => row.category).entries()].map(([category, items]) => ({ category, assetCount: items.length, estimatedExpenditureMinor: sum(items, (row) => row.replacementCostMinor || 0) })) }));
  } else if (report === "cost-optimisation") {
    const cutoff = new Date(now.getTime() - data.rules.unusedDays * 86400000).toISOString().slice(0, 10);
    result = [
      ...assetCosts.filter((row) => row.status === "Available" && (row.lastReturnedAt || row.createdAt).slice(0, 10) <= cutoff)
        .map((row) => ({ assetId: row.id, assetTag: row.assetTag, category: "Avoided Future Cost", amountMinor: row.replacementCostMinor || 0, reason: `Available for at least ${data.rules.unusedDays} days and may be reusable before another purchase.` })),
      ...assetCosts.filter((row) => row.recommendation === "REVIEW").map((row) => ({ assetId: row.id, assetTag: row.assetTag, category: "Optimisation Opportunity", amountMinor: 0, reason: row.recommendationReason })),
      ...assetCosts.filter((row) => row.repairCount >= 3).map((row) => ({ assetId: row.id, assetTag: row.assetTag, category: "Optimisation Opportunity", amountMinor: 0, reason: `${row.repairCount} repairs recorded; review model reliability and replacement options.` })),
    ];
  } else if (report === "monthly-spend") {
    const points = [
      ...assetCosts.filter((row) => row.purchasePriceMinor != null && within(row.purchaseDate, filters)).map((row) => ({ date: row.purchaseDate, type: "purchase", amountMinor: row.purchasePriceMinor! })),
      ...repairSpend.map((row) => ({ date: row.openedAt, type: "repair", amountMinor: row.costMinor })),
      ...events.filter((row) => ["maintenance", "support", "adjustment"].includes(row.type)).map((row) => ({ date: row.date, type: row.type, amountMinor: row.amountMinor })),
    ];
    result = [...group(points, (row) => row.date.slice(0, 7)).entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, rows]) => ({ month,
      totalSpendMinor: sum(rows, (row) => row.amountMinor), purchaseSpendMinor: sum(rows.filter((row) => row.type === "purchase"), (row) => row.amountMinor), repairSpendMinor: sum(rows.filter((row) => row.type === "repair"), (row) => row.amountMinor) }));
  } else if (report === "lifecycle") {
    const rows = data.lifecycle.filter((row) => ids.has(row.assetId));
    result = [...group(rows, (row) => row.toStatus).entries()].map(([status, eventsForStatus]) => ({ status, transitions: eventsForStatus.length,
      totalDays: Math.round(sum(eventsForStatus, (event) => {
        const assetEvents = rows.filter((row) => row.assetId === event.assetId).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
        const index = assetEvents.findIndex((row) => row === event); const end = assetEvents[index + 1]?.occurredAt || now.toISOString();
        return Math.max(0, new Date(end).getTime() - new Date(event.occurredAt).getTime()) / 86400000;
      })) }));
  } else {
    const currentFy = australianFinancialYear(now);
    const fy = financialYearRange(currentFy);
    const currentYearSpend = sum(assetCosts.filter((row) => row.purchaseDate >= fy.from && row.purchaseDate <= fy.to), (row) => row.purchasePriceMinor);
    const unused = assetCosts.filter((row) => row.status === "Available");
    const nextYear = new Date(now); nextYear.setUTCFullYear(nextYear.getUTCFullYear() + 1);
    const replacement = assetCosts.filter((row) => row.replacementDate && row.replacementDate <= nextYear.toISOString().slice(0, 10));
    result = { totalAssets: assetCosts.length, totalPurchaseValueMinor: sum(assetCosts, (row) => row.purchasePriceMinor),
      estimatedCurrentValueMinor: sum(assetCosts, (row) => row.estimatedCurrentValueMinor || 0), spendThisFinancialYearMinor: currentYearSpend,
      repairSpendMinor: sum(repairSpend, (row) => row.costMinor), assetsAvailable: unused.length,
      valueOfAvailableAssetsMinor: sum(unused, (row) => row.estimatedCurrentValueMinor || 0), assetsRequiringReplacement: replacement.length,
      estimatedReplacementBudgetMinor: sum(replacement, (row) => row.replacementCostMinor || 0),
      potentialOptimisationOpportunities: assetCosts.filter((row) => row.recommendation === "REVIEW" || row.status === "Available").length,
      estimatedAvoidableFutureSpendMinor: sum(unused, (row) => row.replacementCostMinor || 0), financialYear: currentFy };
  }
  return { report, generatedAt: now.toISOString(), currency, classification: report === "replacement-forecast" ? "forecast" : report === "unused-assets" ? "estimated" : "calculated",
    filters, pagination, data: result };
}

function clean(value: unknown, max = 500) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function moneyMinor(value: unknown) {
  const text = clean(value).replaceAll(",", "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) throw new PublicError("Enter a non-negative amount with no more than two decimal places.", 400);
  const [whole, fraction = ""] = text.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(minor)) throw new PublicError("Amount is too large.", 400);
  return minor;
}

function financialAudit(actor: SessionUser, action: string, entityId: string, next: unknown) {
  getDb().prepare(`insert into asset_audit_logs
    (id,company_id,actor_user_id,action,entity_type,entity_id,previous_values,new_values,created_at)
    values (?,?,?,?,? ,?,null,?,?)`).run(randomId("asset_audit"), actor.companyId, actor.id, action, "financial", entityId,
      JSON.stringify(next), new Date().toISOString());
}

export function createFinancialEvent(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  if (!actor.companyId) throw new PublicError("Company context is required.", 403);
  const assetId = clean(input.assetId, 100);
  const type = clean(input.eventType, 50);
  const classification = clean(input.classification, 20) as FinancialClassification;
  const date = clean(input.eventDate, 10);
  const currency = (clean(input.currency, 3) || "AUD").toUpperCase();
  const allowedTypes = new Set(["maintenance", "support", "adjustment", "repair_quote", "actual_saving", "avoided_future_cost"]);
  if (!allowedTypes.has(type)) throw new PublicError("Choose a valid financial event type.", 400);
  if (!new Set(["actual", "calculated", "estimated", "forecast"]).has(classification)) throw new PublicError("Choose a valid result classification.", 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new PublicError("Choose a valid event date.", 400);
  if (!/^[A-Z]{3}$/.test(currency)) throw new PublicError("Currency must be a three-letter ISO code.", 400);
  const database = getDb();
  if (!database.prepare("select 1 from assets where id=? and company_id=?").get(assetId, actor.companyId)) throw new PublicError("Asset not found.", 404);
  const id = randomId("financial_event");
  const next = { assetId, type, classification, date, amountMinor: moneyMinor(input.amount), currency,
    vendor: clean(input.vendor, 120), referenceNumber: clean(input.referenceNumber, 120), notes: clean(input.notes, 2000) };
  database.transaction(() => {
    database.prepare(`insert into asset_financial_events
      (id,company_id,asset_id,event_type,classification,event_date,amount_minor,currency,vendor_name,reference_number,notes,created_by,created_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,actor.companyId,assetId,type,classification,date,next.amountMinor,currency,next.vendor || null,
        next.referenceNumber || null,next.notes || null,actor.id,new Date().toISOString());
    financialAudit(actor, "financial_event_created", id, next);
  })();
  return { id };
}

export function updateFinancialRules(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  if (!actor.companyId) throw new PublicError("Company context is required.", 403);
  const integer = (name: string, min: number, max: number) => {
    const value = Number(input[name]);
    if (!Number.isInteger(value) || value < min || value > max) throw new PublicError(`Invalid ${name}.`, 400);
    return value;
  };
  const next = { repairReplaceRatioBps: integer("repairReplaceRatioBps", 1, 10000),
    minimumReplacementAgeMonths: integer("minimumReplacementAgeMonths", 1, 600), unusedAssetDays: integer("unusedAssetDays", 0, 3650),
    replacementWarningMonths: integer("replacementWarningMonths", 0, 120) };
  const database = getDb();
  const previous = database.prepare("select * from asset_financial_rules where company_id=?").get(actor.companyId);
  database.transaction(() => {
    database.prepare(`insert into asset_financial_rules
      (company_id,repair_replace_ratio_bps,minimum_replacement_age_months,unused_asset_days,replacement_warning_months,updated_by,updated_at)
      values (?,?,?,?,?,?,?) on conflict(company_id) do update set repair_replace_ratio_bps=excluded.repair_replace_ratio_bps,
      minimum_replacement_age_months=excluded.minimum_replacement_age_months,unused_asset_days=excluded.unused_asset_days,
      replacement_warning_months=excluded.replacement_warning_months,updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
      .run(actor.companyId,next.repairReplaceRatioBps,next.minimumReplacementAgeMonths,next.unusedAssetDays,next.replacementWarningMonths,actor.id,new Date().toISOString());
    getDb().prepare(`insert into asset_audit_logs
      (id,company_id,actor_user_id,action,entity_type,entity_id,previous_values,new_values,created_at)
      values (?,?,?,?,?,?,?,?,?)`).run(randomId("asset_audit"),actor.companyId,actor.id,"financial_rules_updated","financial_rules",actor.companyId,
        previous ? JSON.stringify(previous) : null,JSON.stringify(next),new Date().toISOString());
  })();
  return next;
}
