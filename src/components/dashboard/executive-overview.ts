import {geographyFor,inScope,type OverviewData,type Scope} from "@/lib/dashboard/location-summary";
export {geographyFor,inScope} from "@/lib/dashboard/location-summary";
export type {OverviewData,Scope,Geography} from "@/lib/dashboard/location-summary";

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
  const expires=new Date(`${today}T00:00:00Z`); expires.setUTCDate(expires.getUTCDate()+90);
  const soon=Number.isFinite(expires.getTime()) ? expires.toISOString().slice(0,10) : '';
  const expiring=inService.filter(row=>row.warrantyEndDate && row.warrantyEndDate>=today && row.warrantyEndDate<=soon).length;
  const unclassified=assets.filter(row=>{const geo=geographyFor(row.location,hierarchy);return !geo.country || !geo.area || !row.location;}).length;
  const missingWarranty=inService.filter(row=>!/^\d{4}-\d{2}-\d{2}$/.test(row.warrantyEndDate)).length;
  const groups=new Map<string,{name:string;country:string;area:string;total:number;assigned:number;available:number;attention:number}>();
  for(const row of assets){const geo=geographyFor(row.location,hierarchy);const key=[geo.country,geo.area,geo.location].join('|');
    const site=groups.get(key) || {name:geo.location,country:geo.country || 'Unclassified',area:geo.area || 'Unclassified',total:0,assigned:0,available:0,attention:0};
    site.total++;if(row.status==='Assigned')site.assigned++;if(row.status==='Available')site.available++;if(['In Repair','Lost','Stolen'].includes(row.status))site.attention++;groups.set(key,site);}
  return {assets,employees,allocations,dispatches,activity,total,assigned,available,attention,deployed,overdue,expiring,unclassified,missingWarranty,
    sites:[...groups.values()].sort((a,b)=>b.total-a.total),countries:new Set(assets.map(row=>geographyFor(row.location,hierarchy).country).filter(Boolean)).size};
}
