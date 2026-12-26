import { validDate } from "../../lib/reporting/operational-options.ts";
import { warrantyDue } from "./warranty-summary.ts";
import {geographyFor,overviewGeography,inScope,type Geography,type OverviewData,type Scope} from "../../lib/dashboard/location-summary.ts";
export {geographyFor,inScope} from "../../lib/dashboard/location-summary.ts";
export type {OverviewData,Scope,Geography} from "../../lib/dashboard/location-summary.ts";

export function overviewSnapshot(data:OverviewData,scope:Scope,today:string) {
  const hierarchy=data.referenceData?.locationHierarchy || [];
  const assets=data.assets.filter(row=>inScope(row.location,hierarchy,scope));
  const ids=new Set(assets.map(row=>row.id));
  const employees=data.employees.filter(row=>row.status==='Active' && inScope(row.location || '',hierarchy,scope));
  const allocations=data.allocations.filter(row=>!row.returnedAt && row.assetId && ids.has(row.assetId));
  const dispatches=data.dispatches.filter(row=>row.status==='pending' && inScope(row.sourceLocation || '',hierarchy,scope));
  const activity=data.activityLog.filter(row=>inScope(row.location || '',hierarchy,scope));
  const total=assets.length,assigned=assets.filter(row=>row.status==='Assigned').length,available=assets.filter(row=>row.status==='Available').length;
  const attention=assets.filter(row=>['In Repair','Lost','Stolen'].includes(row.status)).length;
  const inService=assets.filter(row=>!['Retired','Disposed','Decommissioned'].includes(row.status));
  const eligible=inService.filter(row=>['Available','Assigned'].includes(row.status)).length;
  const deployed=eligible ? Math.round(assigned / eligible * 100) : null;
  const overdue=allocations.filter(row=>row.expectedReturnAt && row.expectedReturnAt.slice(0,10)<today).length;
  const expiring=inService.filter(row=>warrantyDue(row,today)).length;
  const unclassified=assets.filter(row=>{const geo=geographyFor(row.location,hierarchy);return geo.region==="Unclassified" || !geo.country || !geo.area || !row.location;}).length;
  const missingWarranty=inService.filter(row=>!/^\d{4}-\d{2}-\d{2}$/.test(row.warrantyEndDate)).length;
  const groups=new Map<string,{name:string;country:string;area:string;total:number;assigned:number;available:number;attention:number}>();
  for(const row of assets){const geo=overviewGeography(geographyFor(row.location,hierarchy));const key=[geo.country,geo.area,geo.location].join('|');
    const site=groups.get(key) || {name:geo.location,country:geo.country || 'Unclassified',area:geo.area || 'Unclassified',total:0,assigned:0,available:0,attention:0};
    site.total++;if(row.status==='Assigned')site.assigned++;if(row.status==='Available')site.available++;if(['In Repair','Lost','Stolen'].includes(row.status))site.attention++;groups.set(key,site);}
  return {assets,employees,allocations,dispatches,activity,total,assigned,available,attention,deployed,overdue,expiring,unclassified,missingWarranty,
    sites:[...groups.values()].sort((a,b)=>b.total-a.total),countries:new Set([...groups.values()].map(row=>row.country).filter(country=>country!=="Unclassified")).size};
}

export function equipmentReadiness(assets: OverviewData["assets"], needed: number) {
  const stock = new Map<string, number>();
  for (const asset of assets) {
    if (asset.status !== "Available") continue;
    const type = /laptop|notebook/i.test(asset.assetType) ? "Laptop" : asset.assetType || "Not recorded";
    stock.set(type, (stock.get(type) || 0) + 1);
  }
  const rows = [...stock].sort((a,b) => b[1]-a[1]).map(([type,n]) => ({type,n,needed:0}));
  if (!needed) return rows.slice(0,4);
  return [{type:"Laptop", n:stock.get("Laptop") || 0, needed}, ...rows.filter(row => row.type !== "Laptop").slice(0,3)];
}

export function laptopDemand<T extends {employeeId:string;joiningDate:string}>(data:Pick<OverviewData,"assets"|"allocations">,starters:T[],through:string) {
  const laptops=new Set(data.assets.filter(a=>/laptop|notebook/i.test(a.assetType)).map(a=>a.id));
  const equipped=new Set(data.allocations.filter(a=>!a.returnedAt && a.assetId && laptops.has(a.assetId)).map(a=>a.employeeId));
  return starters.filter(row=>validDate(row.joiningDate) && row.joiningDate<=through && !equipped.has(row.employeeId));
}

// A spare laptop at another site cannot cover a local starter without a transfer.
export function laptopGaps(assets: OverviewData["assets"], starters: {location:string}[], hierarchy: Geography[]) {
  const key=(name:string)=>name.trim().toLowerCase();
  const sites=new Map(hierarchy.filter(row=>row.location.trim()).map(row=>[key(row.location),{site:row.location,gap:0}]));
  let unknown=0;
  for (const starter of starters) {
    const site=sites.get(key(starter.location || ""));
    if(site) site.gap++; else unknown++;
  }
  for (const asset of assets) {
    if(asset.status!=="Available" || !/laptop|notebook/i.test(asset.assetType)) continue;
    const site=sites.get(key(asset.location));
    if(site && site.gap>0) site.gap--;
  }
  const missing=[...sites.values()].filter(site=>site.gap>0).sort((a,b)=>b.gap-a.gap);
  return {sites:missing,total:missing.reduce((n,site)=>n+site.gap,0),unknown};
}
