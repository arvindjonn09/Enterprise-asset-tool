import { employeeGeography, geographyFor, overviewCountry, overviewGeography, overviewRegions, type Geography, type OverviewData } from "./location-summary";

export type RegionCounts = { fullTime: number; contractor: number; users: number; devices: number; assigned: number; inStock: number };
export type CountrySummary = RegionCounts & { name: string; sites: string[] };
export type RegionSummary = RegionCounts & { name: string; countries: CountrySummary[] };

const inactiveAssets = new Set(["retired", "decommissioned", "disposed"]);
const empty = (): RegionCounts => ({ fullTime: 0, contractor: 0, users: 0, devices: 0, assigned: 0, inStock: 0 });
const label = (value: string, fallback: string) => value.trim() || fallback;

// Active employees and active devices (not retired, decommissioned or disposed), grouped region > country > site,
// using the same geography rules as the rest of the Overview page.
export function regionSummary(data: Pick<OverviewData, "assets" | "employees" | "referenceData">) {
  const hierarchy = data.referenceData?.locationHierarchy || [];
  const regions = new Map<string, RegionSummary>();
  const sites = new Map<string, Set<string>>();
  const place = (geo: Geography) => {
    const g = overviewGeography(geo);
    const countryName = label(overviewCountry(g.country), "Unclassified");
    const regionName = g.region;
    let region = regions.get(regionName.toLowerCase());
    if (!region) { region = { name: regionName, ...empty(), countries: [] }; regions.set(regionName.toLowerCase(), region); }
    let country = region.countries.find(row => row.name.toLowerCase() === countryName.toLowerCase());
    if (!country) { country = { name: countryName, ...empty(), sites: [] }; region.countries.push(country); }
    const key = regionName + "|" + countryName;
    if (!sites.has(key)) sites.set(key, new Set());
    if (g.location && g.location !== "Location not recorded") sites.get(key)!.add(g.location);
    return [region, country] as const;
  };
  for (const employee of data.employees) {
    if (employee.status !== "Active") continue;
    for (const row of place(employeeGeography(employee, hierarchy))) {
      row.users++;
      if (employee.employmentType === "Contractor") row.contractor++;
      else if (!employee.employmentType || employee.employmentType === "Full-time") row.fullTime++;
    }
  }
  for (const asset of data.assets) {
    if (inactiveAssets.has(asset.status.toLowerCase())) continue;
    for (const row of place(geographyFor(asset.location, hierarchy))) {
      row.devices++;
      if (asset.status === "Assigned") row.assigned++;
      if (asset.status === "Available") row.inStock++;
    }
  }
  for (const region of regions.values()) {
    for (const country of region.countries) country.sites = [...(sites.get(region.name + "|" + country.name) || [])].sort();
    region.countries.sort((a, b) => b.devices + b.users - (a.devices + a.users) || a.name.localeCompare(b.name));
  }
  const order = overviewRegions([...regions.values()].map(row => row.name));
  const rows = [...regions.values()].sort((a, b) => {
    const ai = a.name === "Unclassified" ? 999 : order.indexOf(a.name), bi = b.name === "Unclassified" ? 999 : order.indexOf(b.name);
    return ai - bi || a.name.localeCompare(b.name);
  });
  const total = rows.reduce((sum, row) => {
    for (const key of Object.keys(sum) as (keyof RegionCounts)[]) sum[key] += row[key];
    return sum;
  }, empty());
  return { regions: rows, total };
}
