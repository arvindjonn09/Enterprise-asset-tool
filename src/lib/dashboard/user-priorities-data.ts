import "server-only";
import type { getSessionUser } from "@/lib/auth/auth-store";
import { getDb, listTaxonomy } from "@/lib/database/assets-db";
import { migrateOnboardingSchema } from "@/lib/onboarding/onboarding";
import { geographyFor, siteRegionLabel, matchesOverviewScope, overviewCountry, overviewRegions, type Scope } from "./location-summary";
import { buildUserPriorities, priorityMatches, type PriorityPeriod, type PriorityRecord, type PriorityStatus } from "./user-priorities";

type Actor = NonNullable<ReturnType<typeof getSessionUser>>;
type Scheduled = { id: string; key: PriorityRecord["key"]; location: string; date: string };

export function getUserPriorities(actor: Actor, period: PriorityPeriod, scope: Scope, selection?: { work: string; status: PriorityStatus; column: string }) {
  if (!actor.companyId) throw new Error("Organisation context is required.");
  migrateOnboardingSchema();
  const db = getDb();
  const hierarchy = listTaxonomy(actor).locationHierarchy;
  const scheduled = db.prepare(`
    select o.id, 'onboarding' as key, o.location, o.joining_date as date
    from asset_onboardings o where o.company_id=? and o.status not in ('completed','transferred')
    union all
    select o.id, 'offboarding' as key, coalesce(json_extract(o.data,'$.location'),'') as location, o.end_date as date
    from asset_offboardings o where o.company_id=? and o.status!='completed'
  `).all(actor.companyId, actor.companyId) as Scheduled[];
  const column = (geo: ReturnType<typeof geographyFor>) => scope.region ? overviewCountry(geo.country) || "Unclassified" : siteRegionLabel(geo);
  const selectedColumn = scope.region ? overviewCountry(selection?.column || "") : selection?.column || "";
  const records = scheduled.flatMap(row => {
    const geo = geographyFor(row.location, hierarchy);
    return matchesOverviewScope(geo, scope) ? [{ id: row.id, key: row.key, column: column(geo), date: row.date }] : [];
  });
  const columns = [...hierarchy.filter(geo => matchesOverviewScope(geo, scope)).map(column), ...records.map(row => row.column)];
  const company = db.prepare("select timezone from companies where id=?").get(actor.companyId) as { timezone: string };
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: company.timezone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const today = ["year", "month", "day"].map(type => parts.find(part => part.type === type)!.value).join("-");
  return {
    ...buildUserPriorities(records, scope.region ? columns.sort((a, b) => a.localeCompare(b)) : overviewRegions(columns), period, today),
    ...(selection ? { matchingIds: records.filter(record => record.key === selection.work && (!selectedColumn || record.column.trim().toLowerCase() === selectedColumn.trim().toLowerCase()) && priorityMatches(record, period, today, selection.status)).map(record => record.id) } : {}),
  };
}
