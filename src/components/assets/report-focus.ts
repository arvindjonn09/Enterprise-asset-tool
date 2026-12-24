import { inScope, type Scope, type OverviewData } from "@/lib/dashboard/location-summary";
import { sydneyDate, warrantyDue } from "@/components/dashboard/warranty-summary";

export function focusRows<A extends OverviewData["assets"][number], B extends OverviewData["allocations"][number], D extends OverviewData["dispatches"][number]>(
  view: string, focus: string | null, scope: Scope | null,
  data: Pick<OverviewData,"assets"|"referenceData"> & {dispatches:D[]}, assets:A[], allocations:B[],
) {
  let dispatches = data.dispatches;
  let label = "";
  if (!focus) return { assets, allocations, dispatches, label };
  const matches = (location = "") => !scope || inScope(location, data.referenceData?.locationHierarchy || [], scope);
  const today = sydneyDate(new Date());
  if (view === "assets" && (focus === "warranty" || focus === "attention")) {
    label = focus === "warranty" ? "Warranties expiring within 90 days" : "Lost, stolen and repair assets";
    assets = assets.filter(row => matches(row.location) && (focus === "warranty"
      ? warrantyDue(row,today) : ["In Repair","Lost","Stolen"].includes(row.status)));
  } else if (view === "allocations" && (focus === "active" || focus === "overdue")) {
    label = focus === "active" ? "Current employee asset holdings" : "Overdue returns";
    const ids = new Set(data.assets.filter(row => matches(row.location)).map(row => row.id));
    allocations = allocations.filter(row => !row.returnedAt && (!scope || ids.has(row.assetId || "")) &&
      (focus === "active" || (row.expectedReturnAt && row.expectedReturnAt.slice(0,10) < today)));
  } else if (view === "dispatch" && focus === "pending") {
    label = "Pending dispatches";
    dispatches = dispatches.filter(row => row.status === "pending" && matches(row.sourceLocation));
  }
  if (label && scope) label += " · " + (Object.values(scope).filter(Boolean).join(" / ") || "All regions");
  return { assets, allocations, dispatches, label };
}
