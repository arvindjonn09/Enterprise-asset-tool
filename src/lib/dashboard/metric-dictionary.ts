export type MetricClassification = "actual" | "calculated" | "estimated" | "forecast";

export const metricDictionary: Record<string, {
  label: string;
  classification: MetricClassification;
  definition: string;
  formula: string;
  includedStatuses: string;
  timeZone: string;
  financialYear: string;
  currency: string | null;
  freshnessRule: string;
}> = {
  total: { label: "Total assets", classification: "actual", definition: "All organisation assets in every lifecycle state.", formula: "Count of tenant-scoped asset records", includedStatuses: "All", timeZone: "UTC snapshot", financialYear: "Not applicable", currency: null, freshnessRule: "Current application transaction" },
  assigned: { label: "Assigned", classification: "calculated", definition: "Assets with status Assigned.", formula: "Count where status = Assigned", includedStatuses: "Assigned", timeZone: "UTC snapshot", financialYear: "Not applicable", currency: null, freshnessRule: "Current application transaction" },
  available: { label: "Ready to allocate", classification: "calculated", definition: "Assets available for allocation.", formula: "Count where status = Available", includedStatuses: "Available", timeZone: "UTC snapshot", financialYear: "Not applicable", currency: null, freshnessRule: "Current application transaction" },
  needsAttention: { label: "Needs attention", classification: "calculated", definition: "Assets in repair, lost, or stolen.", formula: "Count where status is In Repair, Lost, or Stolen", includedStatuses: "In Repair, Lost, Stolen", timeZone: "UTC snapshot", financialYear: "Not applicable", currency: null, freshnessRule: "Current application transaction" },
  overdueReturns: { label: "Overdue returns", classification: "calculated", definition: "Active allocations whose expected return date has passed.", formula: "Active allocations with expected return before today", includedStatuses: "Unreturned allocations", timeZone: "Organisation date interpreted at UTC boundary", financialYear: "Not applicable", currency: null, freshnessRule: "Current application transaction" },
  expiringWarranties: { label: "Warranties due", classification: "calculated", definition: "Warranties expiring in the next 90 days.", formula: "Count with warranty end between today and today + 90 days", includedStatuses: "All non-expired records", timeZone: "Organisation date interpreted at UTC boundary", financialYear: "Not applicable", currency: null, freshnessRule: "Current application transaction" },
  totalPurchaseValueMinor: { label: "Purchase value", classification: "actual", definition: "Sum of recorded purchase values in AUD minor units.", formula: "Sum of recorded purchase_price_minor", includedStatuses: "All", timeZone: "UTC snapshot", financialYear: "All-time", currency: "AUD", freshnessRule: "Current application transaction" },
  estimatedReplacementBudgetMinor: { label: "Replacement budget", classification: "estimated", definition: "Estimated replacement cost for assets due within 12 months.", formula: "Sum of replacement costs due in the next 12 months", includedStatuses: "Active lifecycle assets", timeZone: "Organisation date interpreted at UTC boundary", financialYear: "Rolling 12 months", currency: "AUD", freshnessRule: "Current application transaction" },
};

export function metricDefinition(id: string) {
  const item = metricDictionary[id];
  if (!item) throw new Error(`Unknown dashboard metric: ${id}`);
  return `${item.definition} Formula: ${item.formula}. Included: ${item.includedStatuses}. Time zone: ${item.timeZone}. Financial year: ${item.financialYear}.${item.currency ? ` Currency: ${item.currency}.` : ""} Freshness: ${item.freshnessRule}.`;
}
