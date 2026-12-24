import { employeeGeography, matchesOverviewScope, overviewGeography, overviewRegions, type OverviewData, type Scope } from "./location-summary";

function counts(label: string) {
  return { label, full: 0, contractors: 0, other: 0, total: 0 };
}

export function workforceSummary(data: Pick<OverviewData, "employees" | "referenceData">, scope: Scope) {
  const hierarchy = data.referenceData?.locationHierarchy || [];
  const field = scope.country ? "area" : scope.region ? "country" : "region";
  const totals = counts("Total");
  const rows = new Map<string, ReturnType<typeof counts>>();
  if (field === "region") {
    for (const region of overviewRegions(hierarchy.map(row => row.region))) rows.set(region.toLowerCase(), counts(region));
  }
  const seen = new Set<string>();
  for (const employee of data.employees) {
    if (employee.status !== "Active" || seen.has(employee.id)) continue;
    seen.add(employee.id);
    const geo = overviewGeography(employeeGeography(employee, hierarchy));
    if (!matchesOverviewScope(geo, scope)) continue;
    const label = geo[field].trim() || "Unclassified";
    const key = label.toLowerCase();
    const row = rows.get(key) || counts(label);
    const type = employee.employmentType === "Full-time" ? "full" : employee.employmentType === "Contractor" ? "contractors" : "other";
    row[type]++;
    totals[type]++;
    row.total++;
    totals.total++;
    rows.set(key, row);
  }
  const groups = [...rows.values()];
  if (field !== "region") groups.sort((a,b) => b.total - a.total || a.label.localeCompare(b.label));
  return { field, totals, groups };
}
