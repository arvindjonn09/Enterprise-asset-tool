import "server-only";

import type { getSessionUser } from "@/lib/auth/auth-store";
import { getDb } from "@/lib/database/assets-db";
import { getAssetManagement } from "@/lib/assets/asset-management";
import { getFinancialReport } from "@/lib/finance/financial-intelligence";
import { metricDefinition, metricDictionary, type MetricClassification } from "@/lib/dashboard/metric-dictionary";
import { roleHasPermission } from "@/lib/auth/permissions";

type SessionUser = NonNullable<ReturnType<typeof getSessionUser>>;
export type DataQualityIssue = {
  id: string;
  code: string;
  severity: "attention" | "stale";
  title: string;
  detail: string;
  href: string;
  source: "application" | "entra" | "intune";
  entityId: string;
  observedAt: string;
};

const DAY = 86_400_000;

function ageInDays(value: string | null, now: Date) {
  return value ? Math.floor((now.getTime() - new Date(value).getTime()) / DAY) : Number.POSITIVE_INFINITY;
}

export function getDashboard(actor: SessionUser, now = new Date()) {
  if (!actor.companyId) throw new Error("Company context is required.");
  const database = getDb();
  const data = database.transaction(() => getAssetManagement(actor))();
  // getAssetManagement deliberately redacts financial fields for roles without
  // access. Both branches still expose the same string-keyed asset shape.
  const assets = data.assets;
  const company = database.prepare(`select microsoft_sync_enabled as entraEnabled,intune_sync_enabled as intuneEnabled,
    last_microsoft_sync_at as lastEntraSync,last_intune_sync_at as lastIntuneSync,intune_stale_days as intuneStaleDays
    from companies where id=?`).get(actor.companyId) as { entraEnabled: number; intuneEnabled: number; lastEntraSync: string | null; lastIntuneSync: string | null; intuneStaleDays: number };
  const generatedAt = now.toISOString();
  const freshness = [
    { source: "application" as const, lastSuccessfulSyncAt: generatedAt, status: "current" as const },
    { source: "entra" as const, lastSuccessfulSyncAt: company.lastEntraSync, status: !company.entraEnabled || !company.lastEntraSync ? "unavailable" as const : ageInDays(company.lastEntraSync, now) > 1 ? "stale" as const : "current" as const },
    { source: "intune" as const, lastSuccessfulSyncAt: company.lastIntuneSync, status: !company.intuneEnabled || !company.lastIntuneSync ? "unavailable" as const : ageInDays(company.lastIntuneSync, now) > Math.max(1, company.intuneStaleDays || 7) ? "stale" as const : "current" as const },
  ];
  const metric = (id: string, value: number, classification?: MetricClassification) => ({
    id, label: metricDictionary[id].label, value, classification: classification || metricDictionary[id].classification,
    definition: metricDefinition(id), sourceUpdatedAt: generatedAt,
  });
  const metrics = [
    metric("total", data.metrics.total, "actual"), metric("assigned", data.metrics.assigned),
    metric("available", data.metrics.available), metric("needsAttention", data.metrics.needsAttention),
    metric("overdueReturns", data.metrics.overdueReturns), metric("expiringWarranties", data.metrics.expiringWarranties),
  ];
  if (roleHasPermission(actor.role, "view_asset_financials")) {
    const financial = getFinancialReport(actor.companyId, "executive-summary", {}, now).data as Record<string, number>;
    metrics.push(metric("totalPurchaseValueMinor", financial.totalPurchaseValueMinor, "actual"));
    metrics.push(metric("estimatedReplacementBudgetMinor", financial.estimatedReplacementBudgetMinor, "estimated"));
  }

  const issues: DataQualityIssue[] = [];
  const add = (asset: {id:string}, code: string, title: string, detail: string, severity: DataQualityIssue["severity"] = "attention", source: DataQualityIssue["source"] = "application") =>
    issues.push({ id: `${code}:${asset.id}`, code, severity, title, detail, href: `/assets/${encodeURIComponent(asset.id)}`, source, entityId: asset.id, observedAt: generatedAt });
  const activeAssetIds = new Set(data.allocations.filter((row) => !row.returnedAt).map((row) => row.assetId));
  const duplicateValues = (key: "serialNumber" | "barcode") => {
    const counts = new Map<string, number>();
    for (const asset of assets) if (asset[key]) counts.set(asset[key].toLowerCase(), (counts.get(asset[key].toLowerCase()) || 0) + 1);
    return counts;
  };
  const duplicateSerials = duplicateValues("serialNumber");
  const duplicateBarcodes = duplicateValues("barcode");
  for (const asset of assets) {
    if (!asset.serialNumber || !asset.brand || !asset.model || !asset.location) add(asset, "missing-core-data", "Incomplete asset record", "Add the serial number, brand, model, and location.");
    if (asset.serialNumber && (duplicateSerials.get(asset.serialNumber.toLowerCase()) || 0) > 1) add(asset, "duplicate-serial", "Duplicate serial number", `${asset.serialNumber} is used by more than one asset.`);
    if (asset.barcode && (duplicateBarcodes.get(asset.barcode.toLowerCase()) || 0) > 1) add(asset, "duplicate-barcode", "Duplicate barcode", `${asset.barcode} is used by more than one asset.`);
    if ((asset.status === "Assigned") !== activeAssetIds.has(asset.id)) add(asset, "custody-state", "Custody status disagrees", "Asset status and active allocation history do not match.");
    if (asset.warrantyStartDate && asset.warrantyEndDate && asset.warrantyEndDate < asset.warrantyStartDate) add(asset, "warranty-dates", "Invalid warranty dates", "Warranty expiry is before its start date.");
    if (asset.purchaseDate && asset.expectedReplacementDate && asset.expectedReplacementDate < asset.purchaseDate) add(asset, "replacement-date", "Invalid replacement date", "Expected replacement is before purchase.");
    if (asset.warrantyEndDate && asset.warrantyEndDate < generatedAt.slice(0, 10) && !["Retired", "Disposed", "Decommissioned"].includes(asset.status)) add(asset, "expired-warranty", "Warranty expired", `Warranty ended ${asset.warrantyEndDate}.`);
    if (roleHasPermission(actor.role, "view_asset_financials") && (asset.purchasePriceMinor == null || asset.purchasePriceMinor === "") && !["Retired", "Disposed", "Decommissioned"].includes(asset.status)) add(asset, "missing-financials", "Missing purchase value", "Add a purchase value or confirm that the asset has no recorded cost.");
  }
  const hasFindings = !!database.prepare("select 1 from sqlite_master where type='table' and name='microsoft_integration_findings'").get();
  if (hasFindings) {
    const findings = database.prepare(`select id,kind,severity,coalesce(asset_id,'') as assetId,coalesce(employee_id,'') as employeeId,title,details,updated_at as updatedAt
      from microsoft_integration_findings where company_id=? and status='open' order by datetime(updated_at) desc limit 100`).all(actor.companyId) as Array<Record<string, string>>;
    for (const finding of findings) issues.push({ id: `integration:${finding.id}`, code: finding.kind, severity: "attention", title: finding.title, detail: finding.details,
      href: finding.assetId ? `/assets/${encodeURIComponent(finding.assetId)}` : "/employees", source: finding.kind.includes("intune") || finding.assetId ? "intune" : "entra",
      entityId: finding.assetId || finding.employeeId || finding.id, observedAt: finding.updatedAt });
  }
  for (const item of freshness.filter((source) => source.status === "stale")) issues.push({ id: `stale:${item.source}`, code: "stale-source", severity: "stale",
    title: `${item.source === "entra" ? "Entra" : "Intune"} data is stale`, detail: `Last successful sync: ${item.lastSuccessfulSyncAt || "never"}.`, href: "/admin", source: item.source,
    entityId: item.source, observedAt: generatedAt });

  const problemAssets = new Set(issues.filter((issue) => issue.source === "application" && issue.entityId).map((issue) => issue.entityId));
  return { generatedAt, freshness, metrics, quality: {
    verified: Math.max(0, assets.length - problemAssets.size),
    needsReview: new Set(issues.filter((issue) => issue.severity === "attention").map((issue) => issue.entityId)).size,
    stale: new Set(issues.filter((issue) => issue.severity === "stale").map((issue) => issue.entityId)).size,
    issues: issues.slice(0, 100),
  } };
}
