import { employeeGeography, matchesOverviewScope, overviewRegions, type OverviewData, type Scope } from "./location-summary";

export const workforceTypes = ["Full-time", "Contractor"] as const;
export type WorkforceType = typeof workforceTypes[number];
export type WorkforceCount = { label: string; count: number };
export type WorkforceRegion = WorkforceCount & { countries: WorkforceCount[] };
export type WorkforceGroup = WorkforceCount & { label: WorkforceType; regions: WorkforceRegion[] };

export function workforceSummary(data: Pick<OverviewData, "employees" | "referenceData">, scope: Scope) {
  const hierarchy = data.referenceData?.locationHierarchy || [];
  const seen = new Set<string>();
  const active = data.employees.filter(employee => {
    if (employee.status !== "Active" || seen.has(employee.id)) return false;
    seen.add(employee.id);
    return true;
  }).map(employee => ({ employee, geo: employeeGeography(employee, hierarchy) }));
  const regionLabels = overviewRegions([...hierarchy.map(geo => geo.region), ...active.map(row => row.geo.region)]).filter(region => !scope.region || region.toLowerCase() === scope.region.trim().toLowerCase());
  const canonicalRegions = new Map(regionLabels.map(label => [label.toLowerCase(), label]));
  const groups: WorkforceGroup[] = workforceTypes.map(label => ({ label, count: 0, regions: regionLabels.map(region => ({ label: region, count: 0, countries: [] })) }));
  let excluded = 0;
  for (const { employee, geo } of active) {
    if (!matchesOverviewScope(geo, scope)) continue;
    const group = groups.find(group => group.label === employee.employmentType);
    if (!group) { excluded++; continue; }
    const region = group.regions.find(region => region.label === canonicalRegions.get(geo.region.trim().toLowerCase()));
    if (!region) continue;
    const label = geo.country.trim() || "Unclassified";
    let country = region.countries.find(country => country.label.toLowerCase() === label.toLowerCase());
    if (!country) { country = { label, count: 0 }; region.countries.push(country); }
    country.count++; region.count++; group.count++;
  }
  for (const group of groups) for (const region of group.regions) region.countries.sort((a, b) => a.label.localeCompare(b.label));
  return { groups, total: groups.reduce((sum, group) => sum + group.count, 0), excluded };
}
