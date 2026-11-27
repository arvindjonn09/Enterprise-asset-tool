import type { Scope } from "./location-summary";

export type OverviewMode = "asset" | "user";
export const priorityPeriods = { day: 1, week: 7, fortnight: 14, month: 30 } as const;
export type PriorityPeriod = keyof typeof priorityPeriods;
export type PriorityCounts = { due: number; overdue: number };
export type PriorityStatus = keyof PriorityCounts;
export function priorityStatus(value: string | null): PriorityStatus | null {
  return value === "due" || value === "overdue" ? value : null;
}
function scheduledDate(value: string) {
  const raw = value.trim();
  const date = /^(\d{4}-\d{2}-\d{2})(?:$|[T ]\d{2}:\d{2})/.exec(raw)?.[1];
  if (!date) return null;
  if (raw !== date && !Number.isFinite(Date.parse(raw))) return null;
  const instant = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === date ? date : null;
}
function periodEnd(period: PriorityPeriod, today: string) {
  return new Date(Date.parse(`${today}T00:00:00Z`) + priorityPeriods[period] * 86400000).toISOString().slice(0, 10);
}
function scheduledStatus(date: string, today: string, dueThrough: string): PriorityStatus | null {
  return date < today ? "overdue" : date <= dueThrough ? "due" : null;
}
export function priorityMatches(record: Pick<PriorityRecord, "date">, period: PriorityPeriod, today: string, status: PriorityStatus) {
  const date = scheduledDate(record.date);
  return date !== null && scheduledStatus(date, today, periodEnd(period, today)) === status;
}
export function priorityHref(work: PriorityRecord["key"], scope: Scope, period: PriorityPeriod, status: PriorityStatus, column = "") {
  return `/${work}?${new URLSearchParams({ ...scope, period, priority: status, column })}`;
}
export type PriorityRecord = { key: "onboarding" | "offboarding"; column: string; date: string };
export type UserPriorities = {
  period: PriorityPeriod;
  dueThrough: string;
  regions: string[];
  rows: Array<{ key: PriorityRecord["key"]; label: string; href: string; byRegion: Record<string, PriorityCounts>; nextAfterPeriod: string | null; undated: number }>;
};
export const scopeKeys = ["region", "country", "area", "site"] as const;
export function priorityPeriod(value: string | null): PriorityPeriod {
  return value !== null && Object.hasOwn(priorityPeriods, value) ? value as PriorityPeriod : "week";
}
export function readOverviewScope(params: Pick<URLSearchParams, "get" | "has">): Scope | null {
  if (!scopeKeys.some(key => params.has(key))) return null;
  return { region: params.get("region") || "", country: params.get("country") || "", area: params.get("area") || "", site: params.get("site") || "" };
}
export function overviewQuery(params: URLSearchParams, scope: Scope, mode: OverviewMode) {
  for (const key of scopeKeys) params.set(key, scope[key]);
  if (mode === "user") params.set("view", "user"); else params.delete("view");
  return params.toString();
}
export function buildUserPriorities(records: PriorityRecord[], columns: string[], period: PriorityPeriod, today: string): UserPriorities {
  const dueThrough = periodEnd(period, today);
  const canonicalColumns = new Map<string, string>();
  for (const column of columns) {
    const name = column.trim();
    const key = name.toLowerCase();
    if (!canonicalColumns.has(key)) canonicalColumns.set(key, name);
  }
  const regions = [...canonicalColumns.values()];
  const rows: UserPriorities["rows"] = ["onboarding", "offboarding"].map(key => ({
    key: key as PriorityRecord["key"], label: key === "onboarding" ? "Onboarding" : "Offboarding", href: `/${key}`,
    byRegion: Object.fromEntries(regions.map(region => [region, { due: 0, overdue: 0 }])),
    nextAfterPeriod: null, undated: 0,
  }));
  for (const record of records) {
    const row = rows.find(row => row.key === record.key)!;
    const column = canonicalColumns.get(record.column.trim().toLowerCase());
    if (column === undefined) continue;
    const date = scheduledDate(record.date);
    if (date === null) { row.undated++; continue; }
    const status = scheduledStatus(date, today, dueThrough);
    if (status) row.byRegion[column][status]++;
    else if (row.nextAfterPeriod === null || date < row.nextAfterPeriod) row.nextAfterPeriod = date;
  }
  return { period, dueThrough, regions, rows };
}
export function totalPriorities(cells: PriorityCounts[]): PriorityCounts {
  return cells.reduce((sum, cell) => ({ due: sum.due + cell.due, overdue: sum.overdue + cell.overdue }), { due: 0, overdue: 0 });
}
