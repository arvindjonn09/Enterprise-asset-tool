import type Database from "better-sqlite3";
import { assetUsesPlace } from "../assets/place-policy.mjs";

type ExportOptions = {
  companyId: string;
  includeAdmin: boolean;
  includeAudit: boolean;
  includeFinancials: boolean;
};

type ExportTable = {
  sheet: string;
  table: string;
  access?: "admin" | "audit" | "financial";
  scopeColumn?: string;
  omit?: string[];
};

const uppercaseColumns = new Set(["serial_number", "barcode"]);

const tables: ExportTable[] = [
  { sheet: "Organisation", table: "companies", access: "admin", scopeColumn: "id", omit: ["microsoft_delta_link"] },
  { sheet: "Users", table: "users", access: "admin", omit: ["password_hash", "entra_object_id"] },
  { sheet: "Assets", table: "assets" },
  { sheet: "Import Records", table: "asset_import_records", access: "audit" },
  { sheet: "Reference Data", table: "company_reference_items" },
  { sheet: "Employees", table: "asset_employees" },
  { sheet: "Reporting Managers", table: "asset_reporting_managers" },
  { sheet: "Allocations", table: "asset_allocations" },
  { sheet: "Couriers", table: "asset_couriers" },
  { sheet: "Dispatches", table: "asset_dispatches" },
  { sheet: "Dispatch Items", table: "asset_dispatch_items" },
  { sheet: "Onboarding Requests", table: "asset_onboardings" },
  { sheet: "Microsoft Profiles", table: "asset_m365_profiles", access: "admin" },
  { sheet: "Mailbox Settings", table: "asset_mailbox_settings", access: "admin" },
  { sheet: "Offboarding Requests", table: "asset_offboardings" },
  { sheet: "Offboarding Items", table: "asset_offboarding_items" },
  { sheet: "Return Locations", table: "asset_return_locations" },
  { sheet: "Location Hierarchy", table: "company_location_hierarchy" },
  { sheet: "Offboarding Recoveries", table: "asset_offboarding_recoveries" },
  { sheet: "Decommissions", table: "asset_decommissions" },
  { sheet: "Notifications", table: "asset_notifications" },
  { sheet: "Stocktakes", table: "asset_stocktakes" },
  { sheet: "Stocktake Items", table: "asset_stocktake_items" },
  { sheet: "Stocktake Photo Batches", table: "asset_stocktake_photo_batches" },
  { sheet: "Stocktake Photos", table: "asset_stocktake_photos", omit: ["stored_name"] },
  { sheet: "Repairs", table: "asset_repairs" },
  { sheet: "Repair Events", table: "asset_repair_events" },
  { sheet: "Handovers", table: "asset_handovers", omit: ["token_hash"] },
  { sheet: "Handover Requests", table: "asset_handover_requests", omit: ["token_hash"] },
  { sheet: "Handover Devices", table: "asset_handover_items" },
  { sheet: "Handover History", table: "asset_handover_events" },
  { sheet: "Cost Centres", table: "asset_cost_centres", access: "financial" },
  { sheet: "Purchases", table: "asset_purchases", access: "financial" },
  { sheet: "Purchase Items", table: "asset_purchase_items", access: "financial" },
  { sheet: "Warranties", table: "asset_warranties", access: "financial" },
  { sheet: "Financial Events", table: "asset_financial_events", access: "financial" },
  { sheet: "Lifecycle Events", table: "asset_lifecycle_events", access: "financial" },
  { sheet: "Financial Rules", table: "asset_financial_rules", access: "financial" },
  { sheet: "IT Budget Locations", table: "it_finance_locations", access: "financial" },
  { sheet: "IT Budget Entries", table: "it_finance_budget_entries", access: "financial" },
  { sheet: "IT Budget Expenses", table: "it_finance_expenses", access: "financial" },
  { sheet: "IT Budget History", table: "it_finance_history", access: "admin" },
  { sheet: "Asset Audit", table: "asset_audit_logs", access: "audit" },
  { sheet: "Account Audit", table: "audit_logs", access: "audit" },
  { sheet: "Microsoft Sync Runs", table: "microsoft_sync_runs", access: "admin" },
  { sheet: "Microsoft Findings", table: "microsoft_integration_findings", access: "admin" },
];

function allowed(table: ExportTable, options: ExportOptions) {
  return !table.access
    || (table.access === "admin" && options.includeAdmin)
    || (table.access === "audit" && options.includeAudit)
    || (table.access === "financial" && options.includeFinancials);
}

function heading(column: string) {
  if (column === "purchase_date") return "Invoice Date";
  return column
    .split("_")
    .map((part) => ({ id: "ID", ip: "IP", po: "PO", gst: "GST", url: "URL" })[part] || `${part[0]?.toUpperCase() || ""}${part.slice(1)}`)
    .join(" ");
}

function cell(value: unknown) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  return String(value);
}

export function buildApplicationExportSheets(database: Database.Database, options: ExportOptions) {
  const available = new Set(
    (database.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name: string }>).map((row) => row.name),
  );
  const sheets = tables.flatMap((definition) => {
    if (!allowed(definition, options) || !available.has(definition.table)) return [];
    const scopeColumn = definition.scopeColumn || "company_id";
    const columns = (database.prepare(`pragma table_info("${definition.table}")`).all() as Array<{ name: string }>)
      .map((column) => column.name)
      .filter((column) => column !== "company_id" && !definition.omit?.includes(column));
    if (!columns.length) return [];
    const selected = columns.map((column) => `"${column}"`).join(",");
    const rows = database.prepare(`select ${selected} from "${definition.table}" where "${scopeColumn}" = ?`).all(options.companyId) as Array<Record<string, unknown>>;
    if (!rows.length) return [];
    if (definition.table === "assets") {
      for (const row of rows) if (!assetUsesPlace(row.type)) row.place = null;
      if (rows.every(row => !assetUsesPlace(row.type))) {
        const placeIndex = columns.indexOf("place");
        if (placeIndex >= 0) columns.splice(placeIndex, 1);
      }
    }
    return [{
      sheet: definition.sheet.slice(0, 31),
      data: [
        columns.map((column) => ({ value: heading(column), fontWeight: "bold" as const })),
        ...rows.map((row) => columns.map((column) => cell(uppercaseColumns.has(column) && typeof row[column] === "string" ? row[column].toUpperCase() : row[column]))),
      ],
      columns: columns.map((column) => ({ width: Math.min(40, Math.max(12, heading(column).length + 2)) })),
      stickyRowsCount: 1,
    }];
  });
  return [{
    sheet: "Contents",
    data: [
      [{ value: "Sheet", fontWeight: "bold" as const }, { value: "Records", fontWeight: "bold" as const }],
      ...sheets.map((sheet) => [sheet.sheet, sheet.data.length - 1]),
    ],
    columns: [{ width: 28 }, { width: 12 }],
    stickyRowsCount: 1,
  }, ...sheets];
}
