import type Database from "better-sqlite3";
import { activityTimestamp } from "./activity-time.ts";
import type { ActivityFilters, ActivityResult, ActivityRow, Change } from "./activity-filters.ts";
import { siteRegionLabel, type Geography } from "../dashboard/location-summary.ts";

type EventRow = Record<string,string>;
const assetFields = [
  ["Asset tag","assetTag","name"], ["Asset type","assetType","type"], ["Brand","brand"],
  ["Model","model"], ["Serial number","serialNumber","serial_number"], ["Processor","processor"],
  ["RAM","ram"], ["Storage","ssd"], ["Status","status"], ["Condition","condition","health"],
  ["Location","location"], ["Asset owner","assetOwner","asset_owner"], ["Place","place"],
  ["Warranty end","warrantyEndDate","warranty_end_date"], ["Description","description","detail"], ["Storage known","storageKnown","storage_known"],
  ["Storage disks","storageDisks","storage_disks"],
];
const employeeFields = [["Employee number","employeeId","employee_id"], ["Name","fullName","full_name"], ["Status","status"]];

function snapshot(value:string):Record<string,unknown> {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

function display(value:unknown) {
  if (value === undefined) return "Not recorded";
  if (value === null || value === "") return "Empty";
  if (typeof value === "object") return "Details withheld";
  return String(value);
}

function changesFor(action:string, previous:Record<string,unknown>, next:Record<string,unknown>):Change[] {
  const fields = action === "asset_updated" ? assetFields : action === "employee_updated" ? employeeFields : [];
  return fields.flatMap(([field,...keys]) => {
    const after = keys.find(key => Object.hasOwn(next,key));
    if (!after) return [];
    const before = keys.find(key => Object.hasOwn(previous,key));
    let oldValue = before ? previous[before] : undefined;
    if (field === "Storage known" && (oldValue === 0 || oldValue === 1)) oldValue = Boolean(oldValue);
    if (field === "Storage disks" && typeof oldValue === "string") {
      try { oldValue = JSON.parse(oldValue); } catch { /* Opaque historical value. */ }
    }
    const newValue = next[after];
    if (JSON.stringify(oldValue ?? "") === JSON.stringify(newValue ?? "")) return [];
    // Storage can include nested metadata. Never serialize raw audit structures.
    if (field === "Storage disks") return [{field,before:before?"Details withheld":"Not recorded",after:"Updated"}];
    return [{field,before:display(oldValue),after:display(newValue)}];
  });
}

function present(event:EventRow):ActivityRow {
  const audit = !!event.entityType;
  const previous = audit ? snapshot(event.previousValues) : {};
  const next = audit ? snapshot(event.newValues) : {};
  const changes = changesFor(event.action, previous, next);
  const name = String(next.fullName || previous.full_name || previous.fullName || next.name || previous.name || next.title || previous.title || "");
  const category = !audit ? (event.action === "Decommissioned" ? "Assets" : "Assignments & returns")
    : event.entityType === "employee" ? "Employees" : event.entityType === "asset" ? "Assets"
    : event.entityType === "allocation" ? "Assignments & returns" : "Other";
  return {
    id:event.id, category, changes,
    action:event.action.replace(/_/g," ").replace(/\b\w/g, letter => letter.toUpperCase()),
    assetId:event.assetId || "", employeeId:event.employeeId || "",
    assetTag:String(next.assetTag || event.assetTag || previous.assetTag || (event.entityType === "employee" ? "Employee record" : [String(event.entityType || "").replace(/_/g, " ").replace(/^\w/, (letter) => letter.toUpperCase()),name].filter(Boolean).join(": "))), // employee events name the person in the Employee column; do not repeat it here
    assetType:event.assetType || "", serialNumber:event.serialNumber || "",
    employeeName:String(next.employeeName || (event.entityType === "employee" && name) || event.employeeName || previous.employeeName || ""),
    actorName:event.actorName, occurredAt:event.occurredAt,
    location:event.action === "asset_returned" && typeof next.returnedLocation === "string" ? next.returnedLocation :
      event.entityType === "asset" && typeof next.location === "string" ? next.location : event.location || "",
    result:event.result || "", notes:changes.length ? "Changed: " + changes.map(change => change.field).join(", ") : event.notes || "",
  };
}

const day = new Intl.DateTimeFormat("sv-SE",{timeZone:"Australia/Sydney",year:"numeric",month:"2-digit",day:"2-digit"});

export function activityPage(database:Database.Database, companyId:string, canAudit:boolean,
  query = "", page = 1, size = 25, auditOnly = false, filters?:ActivityFilters, hierarchy:Geography[] = []):ActivityResult {
  const lifecycle = `
      select allocations.id || ':assigned' as id, 'Assigned' as action, assets.name as assetTag, assets.type as assetType,
        employees.full_name as employeeName, coalesce(users.first_name || ' ' || users.last_name, 'Unknown user') as actorName,
        allocations.created_at as occurredAt, coalesce(snapshot.location, '') as location, 'Assigned' as result,
        coalesce(allocations.handover_notes, '') as notes, null as entityType, null as previousValues, null as newValues,
        assets.id as assetId, employees.id as employeeId, assets.serial_number as serialNumber
      from asset_allocations allocations
      left join assignment_locations snapshot on snapshot.company_id = allocations.company_id and snapshot.allocation_id = allocations.id
      join assets on assets.id = allocations.asset_id and assets.company_id = allocations.company_id
      join asset_employees employees on employees.id = allocations.employee_id and employees.company_id = allocations.company_id
      left join users on users.id = allocations.assigned_by and users.company_id = allocations.company_id
      where allocations.company_id = ?
      union all
      select allocations.id || ':returned', 'Returned', assets.name, assets.type, employees.full_name,
        coalesce(users.first_name || ' ' || users.last_name, 'Unknown user'), allocations.updated_at,
        coalesce(allocations.returned_location, ''), coalesce(allocations.resulting_status, 'Available'),
        coalesce(allocations.return_notes, ''), null, null, null, assets.id, employees.id, assets.serial_number
      from asset_allocations allocations
      join assets on assets.id = allocations.asset_id and assets.company_id = allocations.company_id
      join asset_employees employees on employees.id = allocations.employee_id and employees.company_id = allocations.company_id
      left join users on users.id = allocations.received_by and users.company_id = allocations.company_id
      where allocations.company_id = ? and allocations.returned_at is not null
      union all
      select decommissions.id || ':decommissioned', 'Decommissioned', assets.name, assets.type,
        coalesce(decommissions.recipient_name, ''), coalesce(users.first_name || ' ' || users.last_name, 'Unknown user'),
        decommissions.created_at, coalesce(assets.location, ''), decommissions.outcome, decommissions.details, null, null, null, assets.id, null, assets.serial_number
      from asset_decommissions decommissions
      join assets on assets.id = decommissions.asset_id and assets.company_id = decommissions.company_id
      left join users on users.id = decommissions.created_by and users.company_id = decommissions.company_id
      where decommissions.company_id = ?
`;
  const audit = `
    select logs.id, logs.action, assets.name as assetTag, assets.type as assetType, employees.full_name as employeeName,
      coalesce(users.first_name || ' ' || users.last_name, 'Unknown user') as actorName,
      logs.created_at as occurredAt,
      case when logs.action = 'asset_assigned' then snapshot.location
           when logs.action = 'asset_returned' then a.returned_location
           else assets.location end as location, '' as result, '' as notes,
      coalesce(logs.entity_type, 'record') as entityType, logs.previous_values as previousValues, logs.new_values as newValues,
      assets.id as assetId, employees.id as employeeId, assets.serial_number as serialNumber
    from asset_audit_logs logs
    left join users on users.id = logs.actor_user_id and users.company_id = logs.company_id
    left join asset_allocations a on logs.entity_type = 'allocation' and a.id = logs.entity_id and a.company_id = logs.company_id
    left join assignment_locations snapshot on snapshot.company_id = logs.company_id and snapshot.allocation_id = a.id
    left join assets on assets.company_id = logs.company_id and assets.id =
      case when logs.entity_type = 'asset' then logs.entity_id else a.asset_id end
    left join asset_employees employees on employees.company_id = logs.company_id and employees.id =
      case when logs.entity_type = 'employee' then logs.entity_id else a.employee_id end
    where logs.company_id = ? `;
  const sources = auditOnly && canAudit ? audit : canAudit
    ? lifecycle + " union all " + audit + " and logs.action not in ('asset_assigned','asset_returned','asset_decommissioned')"
    : lifecycle;
  const params = Array(auditOnly && canAudit ? 1 : canAudit ? 4 : 3).fill(companyId);
  const needle = query.trim().toLowerCase();
  const offset = (page - 1) * size;
  const sql = "select * from (" + sources + ") order by julianday(occurredAt) desc, id desc";
  // Keep the existing Overview preview bounded; only Activity needs totals across all pages.
  const limited = !filters && !needle;
  const statement = database.prepare(limited ? sql + " limit ? offset ?" : sql);
  if (limited) params.push(size + 1, offset);
  const result:ActivityResult = {rows:[],more:false,total:0,actions:[],actors:[],sites:[],assigned:0,returned:0,decommissioned:0};
  const sites = new Map(hierarchy.map(site => [site.location.toLowerCase(),{...site, region:siteRegionLabel(site)}]));
  const actors = new Set<string>(), actions = new Set<string>();
  for (const event of statement.iterate(...params) as Iterable<EventRow>) {
    const row = present(event);
    if (filters) {
      actors.add(row.actorName);
      actions.add(row.action);
      const key = row.location.toLowerCase();
      if (!sites.has(key)) sites.set(key,{location:row.location,region:"Unclassified",country:"",area:""});
      const geo = sites.get(key)!;
      if ((filters.actor && filters.actor !== row.actorName) || (filters.action && filters.action !== row.action)
        || (filters.category !== "All" && filters.category !== row.category)
        || (filters.region && filters.region !== geo.region) || (filters.country && filters.country !== geo.country)
        || (filters.area && filters.area !== geo.area) || (filters.site && filters.site !== geo.location)) continue;
      if (filters.from || filters.to) {
        const time = Date.parse(row.occurredAt);
        if (!Number.isFinite(time)) continue;
        const date = day.format(time);
        if (date < filters.from || (filters.to && date > filters.to)) continue;
      }
    }
    if (needle) {
      const values = [row.action,row.assetTag,row.assetType,row.employeeName,row.actorName,row.serialNumber,
        row.occurredAt,/\d/.test(needle) ? activityTimestamp(row.occurredAt) : "",row.location,row.result,row.notes];
      if (!values.some(value => value.toLowerCase().includes(needle)) &&
        !row.changes.some(change => ["Serial number","Asset tag","Name","Employee number"].includes(change.field)
          && [change.before,change.after].some(value=>value.toLowerCase().includes(needle)))) continue;
    }
    if (row.action === "Assigned" || event.action === "asset_assigned") result.assigned++;
    if (row.action === "Returned" || event.action === "asset_returned") result.returned++;
    if (row.action === "Decommissioned" || event.action === "asset_decommissioned") result.decommissioned++;
    result.total++;
    if (!limited && result.total <= offset) continue;
    if (result.rows.length < size) result.rows.push(row);
    else {
      result.more = true;
      if (!filters) break;
    }
  }
  result.actors = [...actors].sort();
  result.actions = [...actions].sort();
  result.sites = [...sites.values()].filter(site => site.location);
  return result;
}
