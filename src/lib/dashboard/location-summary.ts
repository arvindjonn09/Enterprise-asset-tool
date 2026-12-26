import { locationCountry, locationRegions } from "../assets/location-address.ts";

export type Geography = {location:string;region:string;country:string;area:string;missingRegion?:boolean|number};
export type Scope = {region:string;country:string;area:string;site:string};
export type OverviewData = {
  metrics: Record<string,number>;
  assets: Array<{id:string;assetTag?:string;assetType:string;status:string;location:string;purchaseDate:string;warrantyEndDate:string;purchasePriceMinor?:string|null;purchaseCurrency?:string}>;
  employees: Array<{id:string;status:string;employmentType?:string;location?:string;corpCountry?:string;corpState?:string}>;
  allocations: Array<{employeeId:string;employeeName?:string;assetTag?:string;assetId?:string;returnedAt:string;expectedReturnAt?:string}>;
  dispatches: Array<{id:string;employeeName:string;status:string;sourceLocation?:string}>;
  activityLog: Array<{id:string;occurredAt:string;action:string;assetTag:string;employeeName:string;actorName:string;result:string;location?:string}>;
  referenceData?: {locationHierarchy?:Geography[];locations?:string[]};
  permissions: {roleLabel:string;canManageRecords:boolean;canAllocate:boolean;canViewFinancials:boolean;canExport:boolean};
};
export type LocationSummaryType = "assets" | "users";
export type LocationSummary = {country:string;state:string;place:string;assets:number;assignedAssets:number;availableAssets:number;retiredAssets:number;users:number;usersWithDevices:number;assignedDevices:number};

const same = (a:string,b:string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export function overviewRegions(regions: readonly string[]) {
  const options = new Map(["APAC", "EMEA", "N-America", "L-America"].map(region => [region.toLowerCase(), region]));
  for (const value of regions) {
    const region = value.trim();
    if (region && !options.has(region.toLowerCase())) options.set(region.toLowerCase(), region);
  }
  return [...options.values()];
}
export function overviewAssetTypes(data:Pick<OverviewData,"assets">) {
  return [...new Map(data.assets.filter(asset=>asset.assetType.trim()).map(asset=>[asset.assetType.trim().toLowerCase(),asset.assetType.trim()])).values()].sort((a,b)=>a.localeCompare(b));
}
export function reportRegion(value: string) {
  const region = value.trim();
  return Object.keys(locationRegions).find(key => same(key, region)) || region || "Unclassified";
}

export function siteRegionLabel(site: Geography) {
  // Older locations were given APAC by default even without a country.
  return site.missingRegion || (!site.country.trim() && same(site.region, "APAC"))
    ? "Unclassified" : reportRegion(site.region);
}

export function geographyFor(location:string, hierarchy:Geography[]):Geography {
  const site = hierarchy.find(row=>same(row.location,location));
  return site ? {...site, region: siteRegionLabel(site)}
    : {location: location.trim() || "Location not recorded", region: "Unclassified", country: "", area: ""};
}

export function reportSite(location: string, site?: Geography) {
  const country = overviewCountry(site?.country || "") || "Unclassified";
  return {
    region: site ? siteRegionLabel(site) : "Unclassified",
    country,
    state: locationStateName(country, site?.area || "") || "Unclassified",
    location: site?.location.trim() || location.trim() || "Location not recorded",
  };
}
export function employeeGeography(employee:OverviewData["employees"][number], hierarchy:Geography[]):Geography {
  const location = employee.location?.trim() || "";
  const site = location ? hierarchy.find(row => same(row.location, location)) : undefined;
  const siteCountry = cleanLabel(site?.country || "");
  const corporateCountry = cleanLabel(employee.corpCountry || "");
  const country = corporateCountry || siteCountry;
  const countryReference = locationCountry(country);
  const sameSiteCountry = !corporateCountry || same(country, siteCountry) ||
    (countryReference && countryReference === locationCountry(siteCountry));
  const siteRegion = sameSiteCountry ? site?.region.trim() || "" : "";
  const standardRegion = Object.keys(locationRegions).some(region => same(region, siteRegion));
  return {
    location: site?.location || location || "Location not recorded",
    region: (!standardRegion && siteRegion) || countryReference?.region ||
      (siteRegion && (country || !same(siteRegion, "APAC")) ? siteRegion : "Unclassified"),
    country,
    area: employee.corpState?.trim() || (sameSiteCountry ? site?.area.trim() || "" : ""),
  };
}
export function overviewGeographies(data:OverviewData):Geography[] {
  const hierarchy=data.referenceData?.locationHierarchy || [];
  const rows=[...hierarchy,...data.assets.map(row=>geographyFor(row.location,hierarchy)),...data.employees.filter(row=>row.status==="Active").map(row=>employeeGeography(row,hierarchy))];
  return [...new Map(rows.map(overviewGeography).map(row=>[JSON.stringify([row.region,row.country,row.area,row.location]),row])).values()]
    .sort((a,b)=>a.country.localeCompare(b.country)||a.area.localeCompare(b.area)||a.location.localeCompare(b.location));
}
function cleanLabel(value: string) {
  return value.replace(/[\u200b\u2060\ufeff]/gu, "").trim().replace(/\s+/gu, " ");
}

export function overviewCountry(value: string) {
  const country = cleanLabel(value);
  return locationCountry(country)?.name || country;
}

export function locationStateName(country: string, value: string, expandCodes = true) {
  const state = cleanLabel(value);
  const reference = locationCountry(cleanLabel(country));
  const spelling = state.normalize("NFD").replace(/\p{M}|\./gu, "").toLowerCase();
  const code = (expandCodes || reference?.code === "IN") && /^[A-Z]{2,3}$/.test(state) && reference?.areas[state];
  const name = reference?.areaNames.get(spelling) || code || state;
  if (!reference && spelling === "telangana") return "Telangana";
  if (reference?.code === "IN") {
    if (spelling === "chennai") return "Tamil Nadu";
    if (spelling === "telangana" || name === reference.areas.TS) return "Telangana";
  }
  return name;
}

export function overviewState(country: string, value: string) {
  return locationStateName(country, value, false);
}

export function overviewGeography(row: Geography): Geography {
  const country = overviewCountry(row.country);
  return { ...row, region: siteRegionLabel(row), country, area: overviewState(country, row.area) };
}

export function overviewOptions(rows: Geography[], field: "country" | "area") {
  const options = new Map<string, string>();
  for (const row of rows) {
    const label = row[field] || "Unclassified";
    const key = label.toLowerCase();
    if (!options.has(key)) options.set(key, label);
  }
  return [...options.values()].sort();
}

export function matchesOverviewScope(geo:Geography,scope:Scope) {
  return (!scope.region || same(siteRegionLabel(geo),scope.region)) && (!scope.country || same(overviewCountry(geo.country) || "Unclassified",overviewCountry(scope.country)))
    && (!scope.area || same(overviewState(geo.country, geo.area) || "Unclassified",overviewState(geo.country, scope.area))) && (!scope.site || same(geo.location,scope.site));
}
export function overviewLocationSummary(data:OverviewData,scope:Scope,type:LocationSummaryType,assetType=""):LocationSummary[] {
  const hierarchy=data.referenceData?.locationHierarchy || [];
  const groups=new Map<string,LocationSummary>();
  const group=(geo:Geography)=>{
    const country = overviewCountry(geo.country) || "Unclassified";
    const state = overviewState(country, geo.area) || "Unclassified";
    const place = geo.location || "Location not recorded";
    const key=JSON.stringify([country,state,place]);
    let row=groups.get(key);
    if(!row){row={country,state,place,assets:0,assignedAssets:0,availableAssets:0,retiredAssets:0,users:0,usersWithDevices:0,assignedDevices:0};groups.set(key,row);}
    return row;
  };
  for(const geo of hierarchy)if(matchesOverviewScope(geo,scope))group(geo);
  if(type==="assets"){
    for(const asset of data.assets){if(assetType&&!same(asset.assetType,assetType))continue;const geo=geographyFor(asset.location,hierarchy);if(!matchesOverviewScope(geo,scope))continue;const row=group(geo);row.assets++;if(asset.status==="Assigned")row.assignedAssets++;if(asset.status==="Available")row.availableAssets++;if(["Retired","Decommissioned","Disposed"].includes(asset.status))row.retiredAssets++;}
  }else{
    const activeEmployees=data.employees.filter(employee=>employee.status==="Active" && matchesOverviewScope(employeeGeography(employee,hierarchy),scope));
    const byEmployee=new Map(activeEmployees.map(employee=>[employee.id,group(employeeGeography(employee,hierarchy))]));
    const employeesWithDevices=new Set<string>();
    for(const allocation of data.allocations){if(allocation.returnedAt || !byEmployee.has(allocation.employeeId))continue;const row=byEmployee.get(allocation.employeeId)!;row.assignedDevices++;employeesWithDevices.add(allocation.employeeId);}
    for(const [employeeId,row] of byEmployee){row.users++;if(employeesWithDevices.has(employeeId))row.usersWithDevices++;}
  }
  return [...groups.values()].sort((a,b)=>a.country.localeCompare(b.country)||a.state.localeCompare(b.state)||a.place.localeCompare(b.place));
}
export function inScope(location:string,hierarchy:Geography[],scope:Scope) {
  return matchesOverviewScope(geographyFor(location,hierarchy),scope);
}
