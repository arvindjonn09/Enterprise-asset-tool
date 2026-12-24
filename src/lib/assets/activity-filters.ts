import type { Geography } from "../dashboard/location-summary.ts";

export const categories = ["All", "Assignments & returns", "Assets", "Employees", "Other"] as const;
export const emptyFilters = {
  category:"All", from:"", to:"", actor:"", action:"", region:"", country:"", area:"", site:"",
};
export type ActivityFilters = typeof emptyFilters;
export type Change = {field:string; before:string; after:string};
export type ActivityRow = {
  id:string; action:string; assetTag:string; assetType:string; serialNumber:string;
  assetId:string; employeeId:string; employeeName:string; actorName:string; occurredAt:string;
  location:string; result:string; notes:string; changes:Change[]; category:string;
};
export type ActivityResult = {
  rows:ActivityRow[]; more:boolean; total:number; actions:string[]; actors:string[];
  sites:Geography[]; assigned:number; returned:number; decommissioned:number;
};
export const activityExportLimit = 10000;

export function parseActivityFilters(header:string | null):ActivityFilters | null {
  try {
    const raw = JSON.parse(decodeURIComponent(header ?? "{}"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const filters = {...emptyFilters};
    for (const [key,value] of Object.entries(raw)) {
      if (!Object.hasOwn(filters,key) || typeof value !== "string" || value.length > 256) return null;
      filters[key as keyof ActivityFilters] = value;
    }
    if (!categories.some(item => item === filters.category)) return null;
    for (const date of [filters.from,filters.to]) {
      if (date && (!/^\d{4}-\d\d-\d\d$/.test(date) || new Date(date).toISOString().slice(0,10) !== date)) return null;
    }
    return filters.to && filters.from > filters.to ? null : filters;
  } catch { return null; }
}
