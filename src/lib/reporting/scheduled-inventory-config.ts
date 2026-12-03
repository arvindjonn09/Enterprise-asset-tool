import "server-only";

import { migrateAssetManagementSchema } from "@/lib/assets/asset-management";
import { getDb, randomId } from "@/lib/database/assets-db";
import { PublicError } from "@/lib/http/http-errors";
import { inventoryOptions } from "./scheduled-inventory-workbook.mjs";
import { eligibleInventoryRecipients } from "./scheduled-inventory-settings.mjs";

const statuses = ["Instock", "Assigned", "Reserved"];
const columns = ["lastCount", "cost", "value", "lowQty", "low", "reorder", "categoryTotals", "regionTotals"];
const frequencies = ["daily", "weekly", "monthly"] as const;
type Delivery = {
  enabled: boolean; recipients: string[]; frequency: typeof frequencies[number];
  weekday: number; monthday: number; time: string; timezone: string;
};
export type InventoryReport = {
  statuses: string[]; regions: string[]; countries: string[]; assetTypes: string[];
  brands: string[]; columns: string[]; threshold: number;
};
type Settings = { revision: number; delivery: Delivery; report: InventoryReport };
type InventoryOptions = {
  geography: Array<{region: string; country: string; location: string}>;
  brands: string[]; assetTypes: string[];
};

function object(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new PublicError("Report settings must be an object.");
  }
  return input as Record<string, unknown>;
}

function selection(input: unknown, allowed: string[], label: string, optional = false) {
  const choices = new Set(allowed);
  if (!Array.isArray(input) || (!optional && !input.length) ||
      input.some(value => typeof value !== "string" || !choices.has(value))) {
    const instruction = optional ? "Choose only available " : "Choose one or more available ";
    throw new PublicError(instruction + label + ".");
  }
  return [...new Set<string>(input)];
}

function integer(input: unknown, min: number, max: number, label: string) {
  if (typeof input !== "number" || !Number.isInteger(input) || input < min || input > max) {
    throw new PublicError(label + " must be between " + min + " and " + max + ".");
  }
  return input;
}

function timezone(input: unknown) {
  if (typeof input !== "string" || input.length > 100 || !/^[a-zA-Z][a-zA-Z0-9_+\-/]*$/.test(input)) {
    throw new PublicError("Choose a valid time zone.");
  }
  try {
    new Intl.DateTimeFormat("en-AU", { timeZone: input });
    return input;
  } catch {
    throw new PublicError("Choose a valid time zone.");
  }
}

function reportOptions(db: ReturnType<typeof getDb>, companyId: string): InventoryOptions {
  return inventoryOptions(db, companyId);
}

function readSettings(db: ReturnType<typeof getDb>, companyId: string, options: InventoryOptions): Settings {
  const saved = db.prepare(`
    select revision, delivery_json as delivery, report_json as report
    from scheduled_inventory_reports where company_id = ?
  `).get(companyId) as {revision: number; delivery: string; report: string} | undefined;
  if (saved) return { revision: saved.revision, delivery: JSON.parse(saved.delivery), report: JSON.parse(saved.report) };

  const company = db.prepare("select timezone from companies where id = ?").get(companyId) as {timezone: string} | undefined;
  let defaultZone = "Australia/Sydney";
  if (company?.timezone) {
    try { defaultZone = timezone(company.timezone); } catch { /* Use the application default for invalid legacy values. */ }
  }
  const availableRegions = [...new Set(options.geography.map(row => row.region))];
  const regions = availableRegions.includes("APAC") ? ["APAC"] : availableRegions;
  return {
    revision: 0,
    delivery: { enabled: false, recipients: [], frequency: "weekly", weekday: 1, monthday: 1, time: "09:00", timezone: defaultZone },
    report: {
      statuses, regions, countries: [...new Set(options.geography.filter(row => regions.includes(row.region)).map(row => row.country))],
      assetTypes: options.assetTypes, brands: options.brands, columns, threshold: 10,
    },
  };
}

function validatedReport(input: unknown, options: InventoryOptions): InventoryReport {
  const data = object(input);
  const standardRegions = ["APAC", "EMEA", "N-America", "L-America"];
  const regions = selection(data.regions, [...standardRegions, ...options.geography.map(row => row.region)], "regions");
  return {
    statuses: selection(data.statuses, statuses, "asset statuses"),
    regions,
    countries: selection(data.countries, options.geography.filter(row => regions.includes(row.region)).map(row => row.country), "countries in the selected regions"),
    assetTypes: selection(data.assetTypes, options.assetTypes, "asset types"),
    brands: selection(data.brands, options.brands, "brands"),
    columns: selection(data.columns, columns, "workbook columns", true),
    threshold: integer(data.threshold, 0, 1000000, "Low stock threshold"),
  };
}

function validatedDelivery(input: unknown, allowedEmails: string[]): Delivery {
  const data = object(input);
  if (typeof data.enabled !== "boolean") throw new PublicError("Choose whether to enable email delivery.");
  const frequency = frequencies.find(value => value === data.frequency);
  if (!frequency) throw new PublicError("Choose a delivery frequency.");
  if (typeof data.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.time)) throw new PublicError("Choose a valid send time.");
  if (Array.isArray(data.recipients) && data.recipients.length > 25) throw new PublicError("Choose up to 25 report recipients.");
  const recipients = selection(data.recipients, allowedEmails, "report recipients in this organisation", !data.enabled);
  return {
    enabled: data.enabled, recipients, frequency, time: data.time, timezone: timezone(data.timezone),
    weekday: integer(data.weekday, 1, 7, "Weekday"),
    monthday: integer(data.monthday, 1, 31, "Day of month"),
  };
}

export function inventoryReportSettings(companyId: string) {
  migrateAssetManagementSchema();
  const db = getDb();
  const options = reportOptions(db, companyId);
  const settings = readSettings(db, companyId, options);
  const lastDelivery = db.prepare(`
    select max(attempted_at) as at,
      case when sum(status = 'failed') > 0 then 'failed'
        when sum(status = 'sending') > 0 then 'sending'
        else min(status) end as status
    from scheduled_inventory_deliveries where company_id = ?
      and slot = (select max(slot) from scheduled_inventory_deliveries where company_id = ?)
  `).get(companyId, companyId) as {status: string | null; at: string | null};
  return { settings, options: { ...options, recipients: eligibleInventoryRecipients(db, companyId, settings.report) },
    lastDelivery: lastDelivery.at && lastDelivery.status ? lastDelivery : null };
}

export function updateInventoryReportSettings(companyId: string, userId: string, payload: Record<string, unknown>) {
  migrateAssetManagementSchema();
  const db = getDb();
  db.transaction(() => {
    const options = reportOptions(db, companyId);
    const current = readSettings(db, companyId, options);
    if (payload.revision !== current.revision) {
      throw new PublicError("These settings changed. Reload the page and try again.", 409);
    }
    const editsDelivery = Object.hasOwn(payload, "delivery");
    if (editsDelivery === Object.hasOwn(payload, "report")) throw new PublicError("Save either delivery settings or report options.");
    const report = editsDelivery ? current.report : validatedReport(payload.report, options);
    const emails = eligibleInventoryRecipients(db, companyId, report).map((row: {email: string}) => row.email);
    const delivery = editsDelivery ? validatedDelivery(payload.delivery, emails) : current.delivery;
    if (!editsDelivery && delivery.recipients.some(email => !emails.includes(email))) {
      throw new PublicError("Remove recipients who lack access to the selected report columns in Organisation Settings before saving.");
    }
    if (delivery.enabled) validatedReport(report, options);
    const stamp = new Date().toISOString();
    db.prepare(`
      insert into scheduled_inventory_reports (company_id, revision, delivery_json, report_json, updated_at)
      values (?, ?, ?, ?, ?)
      on conflict(company_id) do update set revision = excluded.revision, delivery_json = excluded.delivery_json,
        report_json = excluded.report_json, updated_at = excluded.updated_at
    `).run(companyId, current.revision + 1, JSON.stringify(delivery), JSON.stringify(report), stamp);
    const deliveryAudit = ({recipients, ...rest}: Delivery) => ({ ...rest, recipientCount: recipients.length });
    db.prepare(`
      insert into asset_audit_logs
        (id, company_id, actor_user_id, action, entity_type, entity_id, previous_values, new_values, created_at)
      values (?, ?, ?, ?, 'scheduled_inventory_report', ?, ?, ?, ?)
    `).run(randomId("asset_audit"), companyId, userId, editsDelivery ? "update_report_delivery" : "update_report_options", companyId,
      JSON.stringify(editsDelivery ? deliveryAudit(current.delivery) : current.report),
      JSON.stringify(editsDelivery ? deliveryAudit(delivery) : report), stamp);
  }).immediate();
  return inventoryReportSettings(companyId);
}

export function inventoryReportDraft(companyId: string, input: unknown) {
  migrateAssetManagementSchema();
  const db = getDb();
  return validatedReport(input, reportOptions(db, companyId));
}
