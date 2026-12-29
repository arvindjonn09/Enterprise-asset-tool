import { migrateAssignmentLocations } from "@/core/database/migrations/assignment-locations";
import { activityExportLimit, type ActivityFilters } from "./activity-filters";
import { activityPage } from "./activity";
import { sydneyDate, warrantyDue } from "@/components/dashboard/warranty-summary";
import "server-only";
import { returnLocationDetails, storeReturnLocation } from "./return-locations";
import { migrateOffboarding } from "../offboarding/offboarding-core.mjs";
import { migrateMailboxSettings } from "../microsoft/mailbox-settings.mjs";

import crypto from "node:crypto";
import type { getSessionUser } from "@/lib/auth/auth-store";
import { getDb, listTaxonomy, randomId } from "@/lib/database/assets-db";
import { roleHasPermission } from "@/lib/auth/permissions";
import { PublicError } from "@/lib/http/http-errors";
import {
  assetSerialRequired,
  assetTypeRequiresSpecs,
  assetUsesAdapterSerial,
} from "@/lib/assets/asset-specs";
import { canMoveDecommissionedToRetired, decommissionRetirementDeadline } from "./asset-status";
import {
  sendDispatchEmail,
  sendDispatchRequestEmail,
  sendManagerLifecycleEmail,
  sendOffboardingEmail,
} from "@/lib/email/mailer";
import { migrateFinancialSchema } from "@/lib/finance/financial-schema";
import { migrateRepairCurrency, repairCurrencySql } from "@/core/database/migrations/repair-currency";
import { schemaV11IsCompatible } from "../database/schema-v11-compatibility";
import { migrateDesktopSchema } from "./desktop-schema";
import { migrateHandoverRequests } from "@/core/database/migrations/handover-requests";
import { migrateScheduledInventoryReport } from "@/core/database/migrations/scheduled-inventory-report";
import { assetImportCatalog, validateAssetImportChoices } from "./asset-import-catalog";
import { checkAssetImportAssignment, findAssetForImport, findEmployeeForAssetImport, isAssetImportInStock } from "./asset-import-assignment";
import { planAssetImportUpdate } from "./asset-import-update";
import { contractorManagerOptional } from "./contractor-manager";
import { assetModelCategories, assetModelKey, inferAssetModelCategory, modelNameError } from "./asset-model-name";
import { modelMatchesAssetType, modelOptionsForBrand, type AssetModelOption } from "./asset-model-name";
import { assetModelIsReferenced, listAssetModelCatalogue, modelCategoryColumns, modelCategorySql } from "./asset-model-catalogue";
import { migrateAssetModelCategory } from "@/core/database/migrations/asset-model-category";
import { importAssetTypes } from "./import-templates";
import { blocksAssignment, assetUsesPlace, assetWarnings, fixedAssetTag, mapDesktopRegister, parseDisks, registeredAssetModelCheck, storageLabel, validateDisks, yearsOld, type AssetWarning, type StorageDisk } from "./desktop-register";

type SessionUser = NonNullable<ReturnType<typeof getSessionUser>>;
type ManagedAssetRow = Record<string,string> & {
  id:string;assetTag:string;assetType:string;serialNumber:string;barcode:string;brand:string;model:string;
  processor:string;ram:string;ssd:string;description:string;condition:string;location:string;assetOwner:string;place:string;
  status:string;warrantyStartDate:string;warrantyEndDate:string;purchaseDate:string;vendor:string;poNumber:string;
  purchasePriceMinor:string;purchaseCurrency:string;notes:string;expectedReplacementDate:string;
};
type AssetStatus =
  | "Available"
  | "Assigned"
  | "Reserved"
  | "In Repair"
  | "Lost"
  | "Stolen"
  | "Retired"
  | "Decommissioned"
  | "Disposed";
type AssetCondition = "New" | "Good" | "Fair" | "Damaged" | "Unusable" | "Not working";

const assetStatuses = new Set<AssetStatus>([
  "Available",
  "Assigned",
  "Reserved",
  "In Repair",
  "Lost",
  "Stolen",
  "Retired",
  "Decommissioned",
  "Disposed",
]);
const editableAssetStatuses = new Set<AssetStatus>([
  "Available",
  "Reserved",
  "In Repair",
  "Lost",
  "Stolen",
]);
const assetConditions = new Set<AssetCondition>([
  "New",
  "Good",
  "Fair",
  "Damaged",
  "Unusable",
  "Not working",
]);
const employeeStatuses = new Set([
  "Active",
  "On Leave",
  "Offboarding",
  "Inactive",
]);
const employmentTypes = new Set([
  "Full-time",
  "Contractor",
  "Temporary employee",
  "Vendor employee",
]);
const decommissionReasons = new Set([
  "Hardware failure",
  "Uneconomical repair",
  "Damaged beyond repair",
  "Obsolete / end of life",
  "Lost",
  "Stolen",
  "Other",
]);
const decommissionOutcomes = new Set([
  "Recycled",
  "Disposed / scrapped",
  "Parts / salvage",
  "Charity / goodwill",
  "Employee transfer",
  "Other",
]);
const recipientOutcomes = new Set(["Charity / goodwill", "Employee transfer"]);

export class AssetManagementError extends PublicError {}
export class AssetManagementNotFoundError extends AssetManagementError {}
export class AssetManagementConflictError extends AssetManagementError {
  constructor(public readonly current: Record<string, unknown>) {
    super("This record changed while you were editing it. Your entries have not been saved.");
  }
}
function clean(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function priceMinor(value: unknown) {
  const price = clean(value).replaceAll(",", "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(price))
    throw new AssetManagementError(
      "Enter a valid purchase price with no more than two decimal places.",
    );
  const minor = Math.round(Number(price) * 100);
  if (!Number.isSafeInteger(minor))
    throw new AssetManagementError("Purchase price is too large.");
  return minor;
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function requireCompany(actor: SessionUser) {
  if (!actor.companyId) throw new AssetManagementError("Organisation context is required.");
  return actor.companyId;
}

function ensureColumn(table: string, column: string, sql: string) {
  const database = getDb();
  const columns = database
    .prepare(`pragma table_info(${table})`)
    .all() as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) database.exec(sql);
}

export const ASSET_SCHEMA_VERSION = 10;
let schemaReady = false;

function addRevisionTriggers(database: ReturnType<typeof getDb>, tables: string[]) {
  for (const table of tables) {
    database.exec(`
      create trigger if not exists revision_${table}_insert after insert on ${table}
      begin insert into company_data_revisions(company_id,revision,updated_at) values(new.company_id,1,datetime('now'))
        on conflict(company_id) do update set revision=revision+1,updated_at=excluded.updated_at; end;
      create trigger if not exists revision_${table}_update after update on ${table}
      begin insert into company_data_revisions(company_id,revision,updated_at) values(new.company_id,1,datetime('now'))
        on conflict(company_id) do update set revision=revision+1,updated_at=excluded.updated_at; end;
      create trigger if not exists revision_${table}_delete after delete on ${table}
      begin insert into company_data_revisions(company_id,revision,updated_at) values(old.company_id,1,datetime('now'))
        on conflict(company_id) do update set revision=revision+1,updated_at=excluded.updated_at; end;
    `);
  }
}

// Additive, idempotent changes added after schema version 10. They run on every start, including when the
// stored version is already current, so existing databases (the live one) receive them without a version bump.
function migrateLatestAdditions(database: ReturnType<typeof getDb>) {
  ensureColumn("asset_dispatch_items", "reused_assignment", "alter table asset_dispatch_items add column reused_assignment integer not null default 0");
  migrateHandoverRequests(database);
  migrateScheduledInventoryReport(database);
  migrateAssignmentLocations(database);
  addRevisionTriggers(database, ["asset_handover_requests", "asset_handover_items", "asset_handover_events"]);
  // HR export fields kept as received from the employee bulk import.
  for (const column of ["company_code", "work_location_code", "corp_state", "corp_country"])
    ensureColumn("asset_employees", column, `alter table asset_employees add column ${column} text`);
  migrateRepairCurrency(database);
  migrateAssetModelCategory(database);
}

export function migrateAssetManagementSchema() {
  if (schemaReady) return;
  const database = getDb();
  database.exec(`create table if not exists schema_migrations (
    name text primary key,
    version integer not null,
    applied_at text not null
  )`);
  const applied = database
    .prepare("select version from schema_migrations where name = 'asset-management'")
    .get() as { version: number } | undefined;
  if (applied?.version === ASSET_SCHEMA_VERSION) {
    migrateDesktopSchema(database);
    migrateLatestAdditions(database);
    schemaReady = true;
    return;
  }
  if (applied?.version === 11 && schemaV11IsCompatible(database)) {
    migrateDesktopSchema(database);
    migrateLatestAdditions(database);
    schemaReady = true;
    return;
  }
  if (applied && applied.version > ASSET_SCHEMA_VERSION) {
    throw new Error("The database schema is newer than this application build.");
  }
  ensureColumn(
    "assets",
    "serial_number",
    "alter table assets add column serial_number text",
  );
  ensureColumn(
    "assets",
    "barcode",
    "alter table assets add column barcode text",
  );
  ensureColumn("assets", "brand", "alter table assets add column brand text");
  ensureColumn(
    "assets",
    "processor",
    "alter table assets add column processor text",
  );
  ensureColumn("assets", "ram", "alter table assets add column ram text");
  ensureColumn("assets", "ssd", "alter table assets add column ssd text");
  ensureColumn(
    "assets",
    "ownership_type",
    "alter table assets add column ownership_type text",
  );
  ensureColumn(
    "assets",
    "warranty_end_date",
    "alter table assets add column warranty_end_date text",
  );
  ensureColumn(
    "assets",
    "updated_by",
    "alter table assets add column updated_by text",
  );
  ensureColumn("assets", "vendor", "alter table assets add column vendor text");
  ensureColumn(
    "assets",
    "po_number",
    "alter table assets add column po_number text",
  );
  ensureColumn(
    "assets",
    "purchase_date",
    "alter table assets add column purchase_date text",
  );
  ensureColumn(
    "assets",
    "purchase_price_minor",
    "alter table assets add column purchase_price_minor integer",
  );
  ensureColumn(
    "assets",
    "purchase_currency",
    "alter table assets add column purchase_currency text",
  );
  database.exec(`
    create unique index if not exists idx_assets_serial_unique
      on assets(company_id, serial_number) where serial_number is not null and serial_number != '';
    create unique index if not exists idx_assets_barcode_unique
      on assets(company_id, barcode) where barcode is not null and barcode != '';

    create table if not exists asset_employees (
      id text primary key,
      company_id text not null,
      employee_id text not null,
      employment_type text not null check(employment_type in ('Full-time','Contractor','Temporary employee','Vendor employee')),
      full_name text not null,
      work_email text,
      phone text,
      department text,
      location text,
      job_title text,
      vendor_employee text,
      manager_employee_id text,
      start_date text,
      end_date text,
      status text not null check(status in ('Active','On Leave','Offboarding','Inactive')),
      notes text,
      created_by text not null,
      updated_by text not null,
      created_at text not null,
      updated_at text not null,
      unique(company_id, employee_id)
    );
    create unique index if not exists idx_asset_employee_email_unique
      on asset_employees(company_id, work_email) where work_email is not null and work_email != '';

    create table if not exists asset_reporting_managers (
      id text primary key,
      company_id text not null,
      department text not null,
      location text not null,
      full_name text not null,
      email text not null,
      created_by text not null,
      created_at text not null,
      updated_at text not null,
      unique(company_id, email)
    );
    create index if not exists idx_reporting_managers_department
      on asset_reporting_managers(company_id, department);

    create table if not exists asset_allocations (
      id text primary key,
      company_id text not null,
      employee_id text not null,
      asset_id text not null,
      assigned_at text not null,
      expected_return_at text,
      condition_at_assignment text not null,
      accessories_issued text,
      handover_notes text,
      assigned_by text not null,
      returned_at text,
      condition_at_return text,
      return_notes text,
      returned_location text,
      received_by text,
      resulting_status text,
      created_at text not null,
      updated_at text not null
    );
    create unique index if not exists idx_asset_active_allocation
      on asset_allocations(company_id, asset_id) where returned_at is null;
    create index if not exists idx_asset_allocations_employee
      on asset_allocations(company_id, employee_id, assigned_at);

    create table if not exists asset_couriers (
      id text primary key,
      company_id text not null,
      name text not null,
      location text not null,
      tracking_url_template text not null,
      created_by text not null,
      created_at text not null,
      updated_at text not null,
      unique(company_id, location, name)
    );
    create index if not exists idx_asset_couriers_location
      on asset_couriers(company_id, location, name);

    create table if not exists asset_dispatches (
      id text primary key,
      company_id text not null,
      employee_id text not null,
      status text not null default 'dispatched' check(status in ('pending','dispatched')),
      source_location text not null default '',
      shipping_address text not null default '',
      reporting_manager_id text,
      reporting_manager_name text not null default '',
      reporting_manager_email text not null default '',
      dispatch_team_email text not null default '',
      requested_at text not null default '',
      request_notification_status text not null default 'sent' check(request_notification_status in ('pending','sent','failed')),
      request_notification_attempted_at text,
      request_notification_sent_at text,
      request_notification_error text,
      courier_id text,
      courier_name text,
      tracking_id text,
      tracking_url text,
      dispatched_at text,
      optional_email text,
      notification_status text not null check(notification_status in ('pending','sent','failed')),
      notification_attempted_at text,
      notification_sent_at text,
      notification_error text,
      created_by text not null,
      updated_by text not null,
      created_at text not null,
      updated_at text not null,
      foreign key(employee_id) references asset_employees(id)
    );
    create index if not exists idx_asset_dispatches_scope
      on asset_dispatches(company_id, dispatched_at);

    create table if not exists asset_dispatch_items (
      dispatch_id text not null,
      company_id text not null,
      allocation_id text not null,
      asset_id text not null,
      primary key(dispatch_id, allocation_id),
      unique(company_id, allocation_id),
      foreign key(dispatch_id) references asset_dispatches(id),
      foreign key(allocation_id) references asset_allocations(id),
      foreign key(asset_id) references assets(id)
    );
    create trigger if not exists asset_assigned_requires_allocation_insert before insert on assets
      when new.status = 'Assigned'
      begin select raise(abort, 'Assigned assets require an active allocation'); end;
    create trigger if not exists asset_status_matches_allocation before update of status on assets
      when (new.status = 'Assigned' and not exists (
          select 1 from asset_allocations where company_id = new.company_id and asset_id = new.id and returned_at is null
        )) or (new.status != 'Assigned' and exists (
          select 1 from asset_allocations where company_id = new.company_id and asset_id = new.id and returned_at is null
        ))
      begin select raise(abort, 'Asset status must match its active allocation'); end;
    create trigger if not exists allocation_requires_available_asset before insert on asset_allocations
      when new.returned_at is null and not exists (
        select 1 from assets where id = new.asset_id and company_id = new.company_id and status = 'Available'
      )
      begin select raise(abort, 'Allocation requires an available asset'); end;
    create trigger if not exists allocation_requires_active_employee before insert on asset_allocations
      when not exists (
        select 1 from asset_employees where id = new.employee_id and company_id = new.company_id and status = 'Active'
      )
      begin select raise(abort, 'Allocation requires an active employee'); end;
    create trigger if not exists allocation_marks_asset_assigned after insert on asset_allocations
      when new.returned_at is null
      begin
        update assets set status = 'Assigned', owner = (
          select full_name from asset_employees where id = new.employee_id and company_id = new.company_id
        ), updated_at = new.updated_at where id = new.asset_id and company_id = new.company_id;
      end;
    create trigger if not exists allocation_return_updates_asset after update of returned_at on asset_allocations
      when old.returned_at is null and new.returned_at is not null
      begin
        update assets set status = coalesce(new.resulting_status, 'Available'), owner = null,
          updated_at = new.updated_at where id = new.asset_id and company_id = new.company_id;
      end;
    create trigger if not exists allocation_history_no_reopen before update on asset_allocations
      when old.returned_at is not null or new.asset_id != old.asset_id or new.employee_id != old.employee_id or new.company_id != old.company_id
      begin select raise(abort, 'Allocation history is immutable'); end;
    create trigger if not exists allocation_history_no_delete before delete on asset_allocations
      begin select raise(abort, 'Allocation history is immutable'); end;

    create table if not exists asset_offboarding_recoveries (
      allocation_id text primary key,
      company_id text not null,
      employee_id text not null,
      recovered integer not null check(recovered in (0, 1)),
      remarks text,
      updated_by text not null,
      created_at text not null,
      updated_at text not null,
      foreign key(allocation_id) references asset_allocations(id),
      foreign key(employee_id) references asset_employees(id)
    );
    create index if not exists idx_offboarding_recoveries_employee
      on asset_offboarding_recoveries(company_id, employee_id);

    create table if not exists asset_decommissions (
      id text primary key,
      company_id text not null,
      asset_id text not null,
      decommissioned_at text not null,
      reason text not null,
      details text not null,
      outcome text not null,
      recipient_employee_id text,
      recipient_name text,
      created_by text not null,
      created_at text not null,
      unique(company_id, asset_id),
      foreign key(asset_id) references assets(id),
      foreign key(recipient_employee_id) references asset_employees(id)
    );
    create index if not exists idx_asset_decommissions_scope
      on asset_decommissions(company_id, decommissioned_at);
    create trigger if not exists asset_decommissions_no_update before update on asset_decommissions
      begin select raise(abort, 'Asset decommission records are immutable'); end;
    create trigger if not exists asset_decommissions_no_delete before delete on asset_decommissions
      begin select raise(abort, 'Asset decommission records are immutable'); end;

    create table if not exists asset_audit_logs (
      id text primary key,
      company_id text not null,
      actor_user_id text not null,
      action text not null,
      entity_type text not null,
      entity_id text not null,
      previous_values text,
      new_values text,
      reason text,
      created_at text not null
    );
    create index if not exists idx_asset_audit_scope
      on asset_audit_logs(company_id, created_at);
    create trigger if not exists asset_audit_no_update before update on asset_audit_logs
      begin select raise(abort, 'Asset audit logs are immutable'); end;
    create trigger if not exists asset_audit_no_delete before delete on asset_audit_logs
      begin select raise(abort, 'Asset audit logs are immutable'); end;

    create table if not exists asset_notifications (
      id text primary key,
      company_id text not null,
      recipient_user_id text,
      kind text not null,
      title text not null,
      body text not null,
      href text,
      dedupe_key text,
      read_at text,
      created_at text not null
    );
    create unique index if not exists idx_asset_notification_dedupe
      on asset_notifications(company_id, dedupe_key) where dedupe_key is not null;
    create index if not exists idx_asset_notifications_inbox
      on asset_notifications(company_id, recipient_user_id, read_at, created_at);

    create table if not exists asset_notification_outbox (
      id text primary key,
      company_id text not null,
      notification_id text,
      recipient_email text not null,
      subject text not null,
      body text not null,
      status text not null check(status in ('pending','sent','failed')),
      attempts integer not null default 0,
      next_attempt_at text not null,
      sent_at text,
      last_error text,
      created_at text not null
    );
    create index if not exists idx_asset_outbox_pending
      on asset_notification_outbox(status, next_attempt_at);

    create table if not exists asset_stocktakes (
      id text primary key,
      company_id text not null,
      name text not null,
      location text not null,
      status text not null check(status in ('draft','in_progress','completed')),
      started_at text,
      completed_at text,
      created_by text not null,
      created_at text not null,
      updated_at text not null,
      version integer not null default 1
    );
    create index if not exists idx_asset_stocktakes_scope
      on asset_stocktakes(company_id, status, updated_at);
    create table if not exists asset_stocktake_items (
      id text primary key,
      company_id text not null,
      stocktake_id text not null,
      asset_id text not null,
      expected_location text,
      result text not null check(result in ('pending','found','missing')),
      notes text,
      scanned_by text,
      scanned_at text,
      version integer not null default 1,
      unique(stocktake_id, asset_id),
      foreign key(stocktake_id) references asset_stocktakes(id),
      foreign key(asset_id) references assets(id)
    );
    create index if not exists idx_asset_stocktake_items_campaign
      on asset_stocktake_items(company_id, stocktake_id, result);

    create table if not exists asset_stocktake_photo_batches (
      id text primary key,
      company_id text not null,
      stocktake_id text not null,
      status text not null check(status in ('draft','queued','processing','completed','failed')),
      created_by text not null,
      error text,
      created_at text not null,
      updated_at text not null,
      completed_at text,
      foreign key(stocktake_id) references asset_stocktakes(id) on delete cascade
    );
    create index if not exists idx_stocktake_photo_batches_campaign
      on asset_stocktake_photo_batches(company_id, stocktake_id, status, updated_at);
    create table if not exists asset_stocktake_photos (
      id text primary key,
      company_id text not null,
      batch_id text not null,
      stocktake_id text not null,
      file_name text not null,
      stored_name text not null,
      mime_type text not null,
      size_bytes integer not null,
      status text not null check(status in ('uploaded','processing','matched','unexpected','unregistered','needs_review','duplicate','error')),
      detected_serial text,
      confidence real,
      raw_text text,
      asset_id text,
      error text,
      created_at text not null,
      processed_at text,
      foreign key(batch_id) references asset_stocktake_photo_batches(id) on delete cascade,
      foreign key(stocktake_id) references asset_stocktakes(id) on delete cascade,
      foreign key(asset_id) references assets(id)
    );
    create index if not exists idx_stocktake_photos_batch
      on asset_stocktake_photos(company_id, batch_id, status, created_at);

    create table if not exists asset_stocktake_observations (
      id text primary key,
      client_id text not null,
      company_id text not null,
      stocktake_id text not null,
      sequence_number integer not null,
      source text not null check(source in ('photo','barcode','count')),
      photo_id text,
      scanned_code text,
      asset_id text,
      device_type text,
      brand text,
      model text,
      serial_number text,
      quantity integer not null default 1 check(quantity between 1 and 10000),
      classification text not null check(classification in ('registered','needs_add','unexpected','unclear','duplicate')),
      intended_action text check(intended_action in ('keep','add','repair','dispose','investigate')),
      notes text,
      reviewed_at text,
      captured_at text not null,
      created_by text not null,
      created_at text not null,
      updated_at text not null,
      version integer not null default 1,
      unique(company_id, client_id),
      unique(stocktake_id, sequence_number),
      foreign key(stocktake_id) references asset_stocktakes(id) on delete cascade,
      foreign key(photo_id) references asset_stocktake_photos(id) on delete set null,
      foreign key(asset_id) references assets(id)
    );
    create index if not exists idx_stocktake_observations_campaign
      on asset_stocktake_observations(company_id, stocktake_id, sequence_number);

    create table if not exists asset_repairs (
      id text primary key,
      company_id text not null,
      asset_id text not null,
      title text not null,
      issue_description text not null,
      vendor text,
      cost_minor integer not null default 0,
      status text not null check(status in ('open','diagnosing','waiting','repaired','not_repairable')),
      opened_by text not null,
      opened_at text not null,
      resolved_at text,
      updated_at text not null,
      version integer not null default 1,
      foreign key(asset_id) references assets(id)
    );
    create index if not exists idx_asset_repairs_scope
      on asset_repairs(company_id, status, updated_at);
    create table if not exists asset_repair_events (
      id text primary key,
      company_id text not null,
      repair_id text not null,
      actor_user_id text not null,
      previous_status text,
      next_status text not null,
      notes text,
      created_at text not null,
      foreign key(repair_id) references asset_repairs(id)
    );
    create trigger if not exists asset_repair_events_no_update before update on asset_repair_events
      begin select raise(abort, 'Repair history is immutable'); end;
    create trigger if not exists asset_repair_events_no_delete before delete on asset_repair_events
      begin select raise(abort, 'Repair history is immutable'); end;

    create table if not exists asset_handovers (
      id text primary key,
      company_id text not null,
      allocation_id text not null,
      employee_id text not null,
      token_hash text,
      expires_at text,
      status text not null check(status in ('pending','accepted','disputed','witnessed')),
      typed_name text,
      dispute_reason text,
      responded_at text,
      witnessed_by text,
      witness_notes text,
      created_at text not null,
      updated_at text not null,
      version integer not null default 1,
      unique(company_id, allocation_id),
      foreign key(allocation_id) references asset_allocations(id),
      foreign key(employee_id) references asset_employees(id)
    );
    create unique index if not exists idx_asset_handover_token
      on asset_handovers(token_hash) where token_hash is not null;

    update assets set status = case status
      when 'Active' then 'Available'
      when 'Maintenance' then 'In Repair'
      when 'Offline' then 'Decommissioned'
      else status end;
    update assets set health = case health
      when 'Medium' then 'Fair'
      when 'High' then 'Damaged'
      else health end;

    -- Leave a legacy model unbranded if its inferred brand already has that model.
    update or ignore company_reference_items as models set parent_name = coalesce(
      (select brands.name from company_reference_items brands
        where brands.company_id = models.company_id and brands.type = 'brand' and lower(brands.name) = lower(
          (select assets.brand from assets where assets.company_id = models.company_id and lower(assets.model) = lower(models.name) and assets.brand is not null limit 1)
        ) limit 1),
      (select assets.brand from assets where assets.company_id = models.company_id and lower(assets.model) = lower(models.name) and assets.brand is not null limit 1)
    ) where models.type = 'model' and (models.parent_name is null or models.parent_name = '');
  `);
  ensureColumn(
    "asset_employees",
    "first_name",
    "alter table asset_employees add column first_name text",
  );
  ensureColumn(
    "asset_employees",
    "last_name",
    "alter table asset_employees add column last_name text",
  );
  database.exec(`update asset_employees set first_name = full_name
    where (first_name is null or first_name = '') and (last_name is null or last_name = '')`);

  const employeeTable = database
    .prepare(
      "select sql from sqlite_master where type = 'table' and name = 'asset_employees'",
    )
    .get() as { sql: string };
  if (!employeeTable.sql.includes("'Temporary employee'")) {
    database.pragma("foreign_keys = OFF");
    try {
      database.transaction(() =>
        database.exec(`
        create table asset_employees_new (
          id text primary key, company_id text not null, employee_id text not null,
          employment_type text not null check(employment_type in ('Full-time','Contractor','Temporary employee','Vendor employee')),
          full_name text not null, work_email text, phone text, department text, location text, job_title text,
          manager_employee_id text, start_date text, end_date text,
          status text not null check(status in ('Active','On Leave','Offboarding','Inactive')),
          notes text, created_by text not null, updated_by text not null, created_at text not null, updated_at text not null,
          first_name text, last_name text, unique(company_id, employee_id)
        );
        insert into asset_employees_new select id,company_id,employee_id,employment_type,full_name,work_email,phone,department,location,job_title,
          manager_employee_id,start_date,end_date,status,notes,created_by,updated_by,created_at,updated_at,first_name,last_name from asset_employees;
        drop table asset_employees;
        alter table asset_employees_new rename to asset_employees;
        create unique index idx_asset_employee_email_unique
          on asset_employees(company_id, work_email) where work_email is not null and work_email != '';
      `),
      )();
    } finally {
      database.pragma("foreign_keys = ON");
    }
  }
  ensureColumn(
    "asset_employees",
    "reporting_manager_id",
    "alter table asset_employees add column reporting_manager_id text",
  );
  ensureColumn(
    "asset_employees",
    "vendor_employee",
    "alter table asset_employees add column vendor_employee text",
  );
  ensureColumn("asset_employees", "onboarding_pending", "alter table asset_employees add column onboarding_pending integer not null default 0");
  ensureColumn("asset_notifications", "details_json", "alter table asset_notifications add column details_json text not null default '[]'");
  ensureColumn("asset_employees", "offboarding_notes", "alter table asset_employees add column offboarding_notes text");
  ensureColumn("asset_employees", "offboarding_ticket_number", "alter table asset_employees add column offboarding_ticket_number text");
  ensureColumn("asset_employees", "offboarding_requested_by", "alter table asset_employees add column offboarding_requested_by text");
  ensureColumn("asset_employees", "offboarding_completed_at", "alter table asset_employees add column offboarding_completed_at text");
  ensureColumn("asset_employees", "offboarding_completed_by", "alter table asset_employees add column offboarding_completed_by text");
  ensureColumn("asset_employees", "offboarding_completion_reason", "alter table asset_employees add column offboarding_completion_reason text");
  ensureColumn("assets", "version", "alter table assets add column version integer not null default 1");
  ensureColumn("asset_employees", "version", "alter table asset_employees add column version integer not null default 1");
  ensureColumn("company_reference_items", "version", "alter table company_reference_items add column version integer not null default 1");
  ensureColumn("asset_reporting_managers", "version", "alter table asset_reporting_managers add column version integer not null default 1");
  ensureColumn("asset_couriers", "version", "alter table asset_couriers add column version integer not null default 1");
  ensureColumn("asset_dispatches", "version", "alter table asset_dispatches add column version integer not null default 1");
  ensureColumn("asset_dispatches", "status", "alter table asset_dispatches add column status text not null default 'dispatched' check(status in ('pending','dispatched'))");
  ensureColumn("asset_dispatches", "source_location", "alter table asset_dispatches add column source_location text not null default ''");
  ensureColumn("asset_dispatches", "shipping_address", "alter table asset_dispatches add column shipping_address text not null default ''");
  ensureColumn("asset_dispatches", "reporting_manager_id", "alter table asset_dispatches add column reporting_manager_id text");
  ensureColumn("asset_dispatches", "reporting_manager_name", "alter table asset_dispatches add column reporting_manager_name text not null default ''");
  ensureColumn("asset_dispatches", "reporting_manager_email", "alter table asset_dispatches add column reporting_manager_email text not null default ''");
  ensureColumn("asset_dispatches", "dispatch_team_email", "alter table asset_dispatches add column dispatch_team_email text not null default ''");
  ensureColumn("asset_dispatches", "requested_at", "alter table asset_dispatches add column requested_at text not null default ''");
  ensureColumn("asset_dispatches", "request_notification_status", "alter table asset_dispatches add column request_notification_status text not null default 'sent' check(request_notification_status in ('pending','sent','failed'))");
  ensureColumn("asset_dispatches", "request_notification_attempted_at", "alter table asset_dispatches add column request_notification_attempted_at text");
  ensureColumn("asset_dispatches", "request_notification_sent_at", "alter table asset_dispatches add column request_notification_sent_at text");
  ensureColumn("asset_dispatches", "request_notification_error", "alter table asset_dispatches add column request_notification_error text");
  database.exec(`insert or ignore into asset_stocktake_observations
    (id,client_id,company_id,stocktake_id,sequence_number,source,photo_id,asset_id,device_type,serial_number,
      quantity,classification,intended_action,reviewed_at,captured_at,created_by,created_at,updated_at)
    select 'observation_'||photos.id,'legacy_'||photos.id,photos.company_id,photos.stocktake_id,
      (select count(*) from asset_stocktake_photos earlier where earlier.stocktake_id=photos.stocktake_id
        and (datetime(earlier.created_at)<datetime(photos.created_at) or (earlier.created_at=photos.created_at and earlier.id<=photos.id))),
      'photo',photos.id,photos.asset_id,assets.type,photos.detected_serial,1,
      case photos.status when 'matched' then 'registered' when 'unexpected' then 'unexpected'
        when 'duplicate' then 'duplicate' when 'error' then 'unclear' else 'needs_add' end,
      case when photos.status in ('matched','unexpected') then 'keep' else null end,
      photos.processed_at,photos.created_at,coalesce(batches.created_by,'legacy'),photos.created_at,coalesce(photos.processed_at,photos.created_at)
    from asset_stocktake_photos photos
    join asset_stocktake_photo_batches batches on batches.id=photos.batch_id
    left join assets on assets.id=photos.asset_id`);
  database.exec(`update asset_dispatches set
    source_location=coalesce(nullif(source_location,''),(select coalesce(location,'') from asset_employees where id=asset_dispatches.employee_id and company_id=asset_dispatches.company_id),''),
    dispatch_team_email=coalesce(nullif(dispatch_team_email,''),optional_email,''),
    requested_at=coalesce(nullif(requested_at,''),created_at),
    reporting_manager_id=coalesce(reporting_manager_id,(select reporting_manager_id from asset_employees where id=asset_dispatches.employee_id and company_id=asset_dispatches.company_id)),
    reporting_manager_name=coalesce(nullif(reporting_manager_name,''),(select managers.full_name from asset_employees employees join asset_reporting_managers managers on managers.id=employees.reporting_manager_id and managers.company_id=employees.company_id where employees.id=asset_dispatches.employee_id and employees.company_id=asset_dispatches.company_id),''),
    reporting_manager_email=coalesce(nullif(reporting_manager_email,''),(select managers.email from asset_employees employees join asset_reporting_managers managers on managers.id=employees.reporting_manager_id and managers.company_id=employees.company_id where employees.id=asset_dispatches.employee_id and employees.company_id=asset_dispatches.company_id),'')
    where status='dispatched'`);
  database.exec(`create table if not exists company_data_revisions (
    company_id text primary key,
    revision integer not null default 0,
    updated_at text not null
  )`);
  migrateOffboarding(database);
  addRevisionTriggers(database, [
    "asset_return_locations",
    "assets",
    "asset_employees",
    "company_reference_items",
    "asset_reporting_managers",
    "asset_couriers",
    "asset_allocations",
    "asset_dispatches",
    "asset_offboarding_recoveries",
    "asset_decommissions",
    "asset_stocktakes",
    "asset_stocktake_items",
    "asset_stocktake_observations",
    "asset_repairs",
    "asset_repair_events",
    "asset_handovers",
  ]);
  migrateLatestAdditions(database);
  migrateFinancialSchema(database);
  migrateMailboxSettings(database);
  database
    .prepare(`insert into schema_migrations (name, version, applied_at) values ('asset-management', ?, ?)
      on conflict(name) do update set version=excluded.version, applied_at=excluded.applied_at`)
    .run(ASSET_SCHEMA_VERSION, new Date().toISOString());
  migrateDesktopSchema(database);
  schemaReady = true;
}

export function assetSchemaIsCurrent() {
  const database = getDb();
  const ledger = database
    .prepare("select 1 from sqlite_master where type = 'table' and name = 'schema_migrations'")
    .get();
  if (!ledger) return false;
  const applied = database
    .prepare("select version from schema_migrations where name = 'asset-management'")
    .get() as { version: number } | undefined;
  return applied?.version === ASSET_SCHEMA_VERSION ||
    (applied?.version === 11 && schemaV11IsCompatible(database));
}

export function assetLifecycleIsConsistent() {
  migrateAssetManagementSchema();
  const inconsistent = getDb().prepare(`
    select 1 from assets
    where (status = 'Assigned') != exists (
      select 1 from asset_allocations
      where asset_allocations.company_id = assets.company_id
        and asset_allocations.asset_id = assets.id and returned_at is null
    )
    union all
    select 1 from asset_allocations
    where not exists (select 1 from assets where assets.id = asset_allocations.asset_id and assets.company_id = asset_allocations.company_id)
       or not exists (select 1 from asset_employees where asset_employees.id = asset_allocations.employee_id and asset_employees.company_id = asset_allocations.company_id)
    limit 1
  `).get();
  return !inconsistent;
}

export function getCompanyDataRevision(actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  const row = getDb().prepare("select revision from company_data_revisions where company_id = ?")
    .get(companyId) as { revision: number } | undefined;
  return row?.revision || 0;
}

function audit(
  actor: SessionUser,
  action: string,
  entityType: string,
  entityId: string,
  previous: unknown,
  next: unknown,
  reason = "",
) {
  const companyId = requireCompany(actor);
  getDb()
    .prepare(
      `insert into asset_audit_logs
    (id, company_id, actor_user_id, action, entity_type, entity_id, previous_values, new_values, reason, created_at)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomId("asset_audit"),
      companyId,
      actor.id,
      action,
      entityType,
      entityId,
      previous == null ? null : JSON.stringify(previous),
      next == null ? null : JSON.stringify(next),
      reason || null,
      new Date().toISOString(),
    );
}

export function assetPermissions(actor: SessionUser) {
  return {
    canManageRecords: roleHasPermission(actor.role, "manage_asset_records"),
    canAllocate: roleHasPermission(actor.role, "manage_asset_allocations"),
    canDecommission: roleHasPermission(actor.role, "manage_asset_allocations"),
    canExport: roleHasPermission(actor.role, "export_asset_reports"),
    canAudit: roleHasPermission(actor.role, "view_asset_audit"),
    canViewFinancials: roleHasPermission(actor.role, "view_asset_financials"),
    canManageFinancials: roleHasPermission(actor.role, "manage_asset_financials"),
    canViewCostOptimisation: roleHasPermission(actor.role, "view_cost_optimisation"),
    // Mirrors the /admin page check; UI hint only (Administration enforces its own access).
    canOpenAdministration: actor.role === "company_admin" || actor.role === "lead",
    roleLabel:
      actor.role === "company_admin"
        ? "Organisation Admin"
        : actor.role === "lead"
          ? "IT Manager"
          : actor.role === "engineer"
            ? "Editor"
            : actor.role === "it_team"
              ? "IT Team"
            : actor.role === "auditor"
              ? "Auditor"
              : "Viewer",
  };
}

export function getActivityPage(actor: SessionUser, query: string, page: number, auditOnly: boolean, filters: ActivityFilters, download: boolean) {
  const companyId = requireCompany(actor);
  migrateAssetManagementSchema();
  return activityPage(getDb(), companyId, assetPermissions(actor).canAudit, query, page, download ? activityExportLimit : 25, auditOnly, filters, listTaxonomy(actor).locationHierarchy);
}

export function getAssetManagement(actor: SessionUser, includeModelCatalogue = false) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  const database = getDb();
  const loadedAssets = database
    .prepare(
      `
    select id, name as assetTag, type as assetType, coalesce(brand, '') as brand, coalesce(model, '') as model,
      upper(coalesce(serial_number, '')) as serialNumber, upper(coalesce(barcode, '')) as barcode,
      coalesce(processor, '') as processor, coalesce(ram, '') as ram, coalesce(ssd, '') as ssd,
      coalesce(detail, '') as description, status, health as condition, coalesce(location, '') as location,
      coalesce(ownership_type, 'Company Owned') as ownershipType, coalesce(warranty_end_date, '') as warrantyEndDate,
      coalesce(vendor, '') as vendor, coalesce(po_number, '') as poNumber, coalesce(purchase_date, '') as purchaseDate,
      cast(purchase_price_minor as text) as purchasePriceMinor, coalesce(purchase_currency, 'AUD') as purchaseCurrency,
      coalesce(invoice_number, '') as invoiceNumber, coalesce(cost_centre_code, '') as costCentreCode,
      coalesce(warranty_start_date, '') as warrantyStartDate, cast(warranty_cost_minor as text) as warrantyCostMinor,
      coalesce(expected_lifecycle_months, 0) as expectedLifecycleMonths,
      coalesce(expected_replacement_date, '') as expectedReplacementDate,
      cast(replacement_cost_minor as text) as replacementCostMinor,
      cast(residual_value_minor as text) as residualValueMinor,
      cast(estimated_current_value_minor as text) as estimatedCurrentValueMinor,
      coalesce(asset_owner,'') as assetOwner, coalesce(place,'') as place,
      storage_disks as storageDisksJson, storage_known as storageKnownValue,
      coalesce(review_warnings,'[]') as reviewWarningsJson,
      coalesce(import_source,'') as importSource,
      coalesce(notes, '') as notes, created_at as createdAt, updated_at as updatedAt, version
    from assets where company_id = ? order by datetime(updated_at) desc
  `,
    )
    .all(companyId) as Array<ManagedAssetRow>;
  const modelOptions = database.prepare(
    `select name as model, coalesce(parent_name, '') as brand, ${modelCategorySql} as category
      from company_reference_items where company_id=? and type='model'`,
  ).all(companyId) as AssetModelOption[];
  const isModelRegistered = registeredAssetModelCheck(modelOptions);
  const enrichedAssets = loadedAssets.map(({ storageDisksJson, storageKnownValue, reviewWarningsJson, ...asset }) => {
    const legacy = parseDisks(asset.ssd);
    const storageDisks = storageDisksJson ? JSON.parse(storageDisksJson) as StorageDisk[] : legacy.disks;
    const storageKnown = storageKnownValue == null ? legacy.known : Boolean(Number(storageKnownValue));
    const destination = database.prepare("select address,link,is_draft as isDraft from asset_return_locations where company_id=? and location=? collate nocase").get(companyId,asset.location) as {address:string;link:string;isDraft:number} | undefined;
    const confirmedLocation = Boolean(destination?.address && destination.link && !destination.isDraft);
    const reviewWarnings = (JSON.parse(reviewWarningsJson) as AssetWarning[]).filter(w=>w.field !== "location" || !confirmedLocation);
    if (!confirmedLocation && !reviewWarnings.some(w=>w.field === "location")) reviewWarnings.push({field:"location",message:"Location address and map link are awaiting confirmation."});
    const enriched = { ...asset, place: assetUsesPlace(asset.assetType) ? asset.place : "", storageDisks, storageKnown, reviewWarnings: reviewWarnings.filter(w => (w.field !== "assignment" || asset.status === "Reserved") && (w.field !== "place" || assetUsesPlace(asset.assetType))), yearsOld: yearsOld(asset.warrantyStartDate) };
    return { ...enriched, warnings: assetWarnings(enriched, isModelRegistered(asset.brand, asset.model)) };
  });
  const canViewFinancials = roleHasPermission(actor.role, "view_asset_financials");
  const assets = canViewFinancials ? enrichedAssets : enrichedAssets.map((asset) => ({
    ...asset,
    poNumber: "", purchasePriceMinor: "", purchaseCurrency: "", invoiceNumber: "", costCentreCode: "",
    warrantyCostMinor: "", replacementCostMinor: "", residualValueMinor: "", estimatedCurrentValueMinor: "",
  }));
  const decommissions = database
    .prepare(
      `
    select decommissions.id, decommissions.asset_id as assetId, decommissions.decommissioned_at as decommissionedAt,
      decommissions.reason, decommissions.details, decommissions.outcome,
      coalesce(decommissions.disposal_method, '') as disposalMethod,
      cast(decommissions.disposal_value_minor as text) as disposalValueMinor,
      coalesce(decommissions.disposal_currency, 'AUD') as disposalCurrency,
      coalesce(decommissions.recipient_employee_id, '') as recipientEmployeeId,
      coalesce(decommissions.recipient_name, '') as recipientName,
      coalesce(users.first_name || ' ' || users.last_name, 'Unknown user') as actorName,
      decommissions.created_at as createdAt
    from asset_decommissions decommissions
    left join users on users.id = decommissions.created_by
    where decommissions.company_id = ? order by decommissions.decommissioned_at desc
  `,
    )
    .all(companyId) as Array<Record<string, string>>;
  const repairHistory = database
    .prepare(
      `select events.id, events.repair_id as repairId, repairs.asset_id as assetId, repairs.title,
        coalesce(repairs.vendor, '') as vendor, ${canViewFinancials ? "repairs.cost_minor" : "0"} as costMinor,
        ${repairCurrencySql("repairs")} as currency,
        coalesce(events.previous_status, '') as previousStatus, events.next_status as nextStatus,
        coalesce(events.notes, '') as notes, events.created_at as createdAt,
        trim(coalesce(users.first_name, '') || ' ' || coalesce(users.last_name, '')) as actorName
      from asset_repair_events events
      join asset_repairs repairs on repairs.id = events.repair_id and repairs.company_id = events.company_id
      left join users on users.id = events.actor_user_id
      where events.company_id = ? order by datetime(events.created_at), events.rowid`,
    )
    .all(companyId) as Array<Record<string, string | number>>;
  const reportingManagers = database
    .prepare(
      `select id, department, location, full_name as fullName, email, version
    from asset_reporting_managers where company_id = ? order by lower(department), lower(full_name)`,
    )
    .all(companyId) as Array<Record<string, string>>;
  const couriers = database
    .prepare(
      `select id, name, location, tracking_url_template as trackingUrlTemplate, version
      from asset_couriers where company_id = ? order by lower(location), lower(name)`,
    )
    .all(companyId) as Array<Record<string, string>>;
  const employees = database
    .prepare(
      `
    select employees.id, employees.employee_id as employeeId, employees.employment_type as employmentType, employees.full_name as fullName,
      coalesce(employees.first_name, '') as firstName, coalesce(employees.last_name, '') as lastName,
      coalesce(employees.work_email, '') as workEmail, coalesce(employees.phone, '') as phone, coalesce(employees.department, '') as department,
      coalesce(employees.location, '') as location, coalesce(employees.job_title, '') as jobTitle,
      coalesce(employees.vendor_employee, '') as vendorEmployee,
      coalesce(employees.company_code, '') as companyCode, coalesce(employees.work_location_code, '') as workLocationCode,
      coalesce(employees.corp_state, '') as corpState, coalesce(employees.corp_country, '') as corpCountry,
      coalesce(employees.reporting_manager_id, '') as reportingManagerId, coalesce(employees.manager_employee_id, '') as managerEmployeeId,
      coalesce(managers.full_name, legacy_managers.full_name, '') as reportingManagerName,
      coalesce(managers.email, legacy_managers.work_email, '') as reportingManagerEmail,
      coalesce(employees.start_date, '') as startDate, coalesce(employees.end_date, '') as endDate, employees.status, coalesce(employees.notes, '') as notes,
      coalesce(employees.offboarding_notes, '') as offboardingNotes,
      coalesce(employees.offboarding_ticket_number, '') as offboardingTicketNumber,
      coalesce(employees.offboarding_requested_by, '') as offboardingRequestedBy,
      coalesce(employees.offboarding_completed_at, '') as offboardingCompletedAt,
      coalesce(completed_users.first_name || ' ' || completed_users.last_name, '') as offboardingCompletedBy,
      coalesce(employees.offboarding_completion_reason, '') as offboardingCompletionReason,
      employees.onboarding_pending as onboardingPending, employees.updated_at as updatedAt, employees.version
    from asset_employees employees
    left join asset_reporting_managers managers on managers.id = employees.reporting_manager_id and managers.company_id = employees.company_id
    left join asset_employees legacy_managers on legacy_managers.id = employees.manager_employee_id and legacy_managers.company_id = employees.company_id
    left join users completed_users on completed_users.id = employees.offboarding_completed_by
    where employees.company_id = ? order by lower(employees.full_name)
  `,
    )
    .all(companyId) as Array<Record<string, string>>;
  const allocations = database
    .prepare(
      `
    select allocations.id, allocations.employee_id as employeeId, employees.employee_id as employeeNumber,
      employees.full_name as employeeName, allocations.asset_id as assetId, assets.name as assetTag,
      assets.type as assetType, coalesce(assets.brand, '') as brand, coalesce(assets.model, '') as model,
      upper(coalesce(assets.serial_number, '')) as serialNumber,
      allocations.assigned_at as assignedAt, coalesce(allocations.expected_return_at, '') as expectedReturnAt,
      allocations.condition_at_assignment as conditionAtAssignment, coalesce(allocations.accessories_issued, '') as accessoriesIssued,
      coalesce(allocations.handover_notes, '') as handoverNotes, coalesce(allocations.returned_at, '') as returnedAt,
      coalesce(allocations.condition_at_return, '') as conditionAtReturn, coalesce(allocations.return_notes, '') as returnNotes,
      coalesce(allocations.resulting_status, '') as resultingStatus
    from asset_allocations allocations
    join asset_employees employees on employees.id = allocations.employee_id and employees.company_id = allocations.company_id
    join assets on assets.id = allocations.asset_id and assets.company_id = allocations.company_id
    where allocations.company_id = ? order by datetime(allocations.assigned_at) desc
  `,
    )
    .all(companyId) as Array<Record<string, string>>;
  const dispatchRows = database
    .prepare(
      `select dispatches.id, dispatches.employee_id as employeeId,
        employees.employee_id as employeeNumber, employees.full_name as employeeName,
        dispatches.status, dispatches.source_location as sourceLocation, dispatches.shipping_address as shippingAddress,
        coalesce(dispatches.reporting_manager_id,'') as reportingManagerId,
        dispatches.reporting_manager_name as reportingManagerName, dispatches.reporting_manager_email as reportingManagerEmail,
        dispatches.dispatch_team_email as dispatchTeamEmail, dispatches.requested_at as requestedAt,
        dispatches.request_notification_status as requestNotificationStatus,
        coalesce(dispatches.request_notification_attempted_at,'') as requestNotificationAttemptedAt,
        coalesce(dispatches.request_notification_sent_at,'') as requestNotificationSentAt,
        coalesce(dispatches.request_notification_error,'') as requestNotificationError,
        coalesce(dispatches.courier_id,'') as courierId, coalesce(dispatches.courier_name,'') as courierName,
        coalesce(dispatches.tracking_id,'') as trackingId, coalesce(dispatches.tracking_url,'') as trackingUrl,
        coalesce(dispatches.dispatched_at,'') as dispatchedAt,
        dispatches.notification_status as notificationStatus,
        coalesce(dispatches.notification_attempted_at, '') as notificationAttemptedAt,
        coalesce(dispatches.notification_sent_at, '') as notificationSentAt,
        coalesce(dispatches.notification_error, '') as notificationError,
        dispatches.created_at as createdAt, dispatches.updated_at as updatedAt, dispatches.version
      from asset_dispatches dispatches
      join asset_employees employees on employees.id = dispatches.employee_id and employees.company_id = dispatches.company_id
      where dispatches.company_id = ? order by datetime(dispatches.requested_at) desc, datetime(dispatches.created_at) desc`,
    )
    .all(companyId) as Array<Record<string, string>>;
  const dispatchItems = database
    .prepare(
      `select items.dispatch_id as dispatchId, items.allocation_id as allocationId,
        items.asset_id as assetId, assets.name as assetTag, assets.type as assetType,
        coalesce(assets.brand, '') as brand, coalesce(assets.model, '') as model,
        coalesce(assets.processor, '') as processor, coalesce(assets.ram, '') as ram,
        coalesce(assets.ssd, '') as ssd
      from asset_dispatch_items items
      join assets on assets.id = items.asset_id and assets.company_id = items.company_id
      where items.company_id = ? order by lower(assets.name)`,
    )
    .all(companyId) as Array<Record<string, string>>;
  const dispatches = dispatchRows.map((dispatch) => ({
    ...dispatch,
    devices: dispatchItems.filter((item) => item.dispatchId === dispatch.id),
  }));
  const offboardingRecoveries = database
    .prepare(
      `
    select recoveries.allocation_id as allocationId, recoveries.employee_id as employeeId,
      allocations.asset_id as assetId, assets.name as assetTag, assets.type as assetType,
      recoveries.recovered, coalesce(recoveries.remarks, '') as remarks, recoveries.updated_at as updatedAt
    from asset_offboarding_recoveries recoveries
    join asset_allocations allocations on allocations.id = recoveries.allocation_id and allocations.company_id = recoveries.company_id
    join assets on assets.id = allocations.asset_id and assets.company_id = recoveries.company_id
    where recoveries.company_id = ? order by lower(assets.name)
  `,
    )
    .all(companyId) as Array<Record<string, string | number>>;
  const activityLog = activityPage(database, companyId, assetPermissions(actor).canAudit, "", 1, 200).rows.map(({ id, action, assetTag, assetType, employeeName, actorName, occurredAt, location, result, notes }) =>
    ({ id, action, assetTag, assetType, employeeName, actorName, occurredAt, location, result, notes }));
  const auditLog = assetPermissions(actor).canAudit
    ? database
        .prepare(
          `
    select logs.id, logs.action, logs.entity_type as entityType, logs.entity_id as entityId,
      coalesce(users.first_name || ' ' || users.last_name, 'Unknown user') as actorName, logs.created_at as createdAt
    from asset_audit_logs logs left join users on users.id = logs.actor_user_id and users.company_id = logs.company_id
    where logs.company_id = ? order by datetime(logs.created_at) desc limit 100
  `,
        )
        .all(companyId)
    : [];
  const activeAllocations = allocations.filter((item) => !item.returnedAt);
  const now = Date.now();
  const today = sydneyDate(new Date(now));
  return {
    assets,
    employees,
    reportingManagers,
    couriers,
    allocations,
    dispatches,
    offboardingRecoveries,
    decommissions,
    repairHistory,
    activityLog,
    auditLog,
    referenceData: { ...listTaxonomy(actor), modelOptions,
      ...(includeModelCatalogue ? { modelCatalogue: listAssetModelCatalogue(database, companyId) } : {}),
      locationDetails: database.prepare("select location,address,link,facilities_email as facilitiesEmail,is_draft as isDraft from asset_return_locations where company_id=?").all(companyId) },
    permissions: assetPermissions(actor),
    metrics: {
      total: assets.length,
      available: assets.filter((item) => item.status === "Available").length,
      assigned: assets.filter((item) => item.status === "Assigned").length,
      needsAttention: assets.filter((item) =>
        ["In Repair", "Lost", "Stolen"].includes(item.status),
      ).length,
      activeEmployees: employees.filter((item) => item.status === "Active")
        .length,
      overdueReturns: activeAllocations.filter(
        (item) =>
          item.expectedReturnAt &&
          new Date(item.expectedReturnAt).getTime() < now,
      ).length,
      expiringWarranties: assets.filter(item => warrantyDue(item, today)).length,
    },
  };
}

// Readable fallback tag (AST-00001, AST-00002, ...) for assets with no barcode and not enough detail for fixedAssetTag.
// Runs inside the save transaction, so concurrent saves cannot take the same number.
function nextSequentialAssetTag(database: ReturnType<typeof getDb>, companyId: string) {
  const rows = database.prepare("select name from assets where company_id = ? and name glob 'AST-[0-9]*'").pluck().all(companyId) as string[];
  const next = rows.reduce((max, name) => Math.max(max, Number(name.slice(4)) || 0), 0) + 1;
  return `AST-${String(next).padStart(5, "0")}`;
}

export function saveManagedAsset(
  input: Record<string, unknown>,
  actor: SessionUser,
  registerImport?: { source: Record<string, string>; warnings: AssetWarning[] },
  // Server-side only (never from request input): spreadsheet laptop rows may arrive without an owner,
  // with an unregistered brand/model or without hardware details. They import with review warnings
  // (the triangle beside the asset) instead of failing; assetWarnings() flags the blank owner itself.
  laptopImport = false,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  const permissions = assetPermissions(actor);
  if (!permissions.canManageRecords)
    throw new AssetManagementError("You do not have permission to manage assets.");
  const assetType = clean(input.assetType);
  const brand = clean(input.brand);
  const model = clean(input.model);
  const serialNumber = clean(input.serialNumber).toUpperCase();
  const barcode = clean(input.barcode).toUpperCase();
  const processor = clean(input.processor);
  const ram = clean(input.ram);
  let storageDisks: StorageDisk[] | undefined;
  try { if (input.storageDisks !== undefined) storageDisks = validateDisks(input.storageDisks); }
  catch (error) { throw new AssetManagementError(error instanceof Error ? error.message : "Invalid disks."); }
  const suppliedStorageKnown = input.storageKnown === true;
  const ssd = storageDisks ? storageLabel(storageDisks, suppliedStorageKnown) : clean(input.ssd);
  const location = clean(input.location);
  const status = clean(input.status);
  const condition = clean(input.condition);
  const vendor = clean(input.vendor);
  const poNumber = clean(input.poNumber);
  const purchaseDate = clean(input.purchaseDate);
  const purchaseCurrency = (
    clean(input.purchaseCurrency) || "AUD"
  ).toUpperCase();
  const purchasePrice = input.purchasePrice === 0 ? "0" : clean(input.purchasePrice);
  const invoiceNumberInput = clean(input.invoiceNumber);
  const costCentreCodeInput = clean(input.costCentreCode);
  const warrantyStartDate = clean(input.warrantyStartDate);
  const warrantyCostInput = input.warrantyCost === 0 ? "0" : clean(input.warrantyCost);
  const lifecycleInput = clean(input.expectedLifecycleMonths);
  const expectedReplacementDate = clean(input.expectedReplacementDate);
  const replacementCostInput = input.replacementCost === 0 ? "0" : clean(input.replacementCost);
  const residualValueInput = input.residualValue === 0 ? "0" : clean(input.residualValue);
  const estimatedCurrentValueInput = input.estimatedCurrentValue === 0 ? "0" : clean(input.estimatedCurrentValue);
  const warrantyEndDate = clean(input.warrantyEndDate);
  if (!assetStatuses.has(status as AssetStatus))
    throw new AssetManagementError("Choose a valid asset status.");
  if (condition && !assetConditions.has(condition as AssetCondition))
    throw new AssetManagementError("Choose a valid asset condition.");
  if (purchaseDate && !validDate(purchaseDate))
    throw new AssetManagementError("Choose a valid invoice date.");
  if (warrantyEndDate && !validDate(warrantyEndDate))
    throw new AssetManagementError("Choose a valid warranty end date.");
  if (warrantyStartDate && !validDate(warrantyStartDate))
    throw new AssetManagementError("Choose a valid warranty start date.");
  if (expectedReplacementDate && !validDate(expectedReplacementDate))
    throw new AssetManagementError("Choose a valid expected replacement date.");
  if (warrantyStartDate && warrantyEndDate && warrantyEndDate < warrantyStartDate)
    throw new AssetManagementError("Warranty expiry cannot be before the warranty start date.");
  if (purchaseDate && expectedReplacementDate && expectedReplacementDate < purchaseDate)
    throw new AssetManagementError("Expected replacement date cannot be before the invoice date.");
  if (!/^[A-Z]{3}$/.test(purchaseCurrency))
    throw new AssetManagementError("Purchase currency must be a three-letter ISO code.");
  const database = getDb();
  const assetOwnerInput = /^(na|n\/a)$/i.test(clean(input.assetOwner)) ? "" : clean(input.assetOwner);
  const assetOwnerReference = database.prepare("select name from company_reference_items where company_id=? and type='asset_owner' and name=? collate nocase").get(companyId, assetOwnerInput) as {name:string} | undefined;
  const ownerPending = laptopImport && !assetOwnerInput;
  const pendingWarnings: AssetWarning[] = [];
  const placeInput = assetUsesPlace(assetType) ? clean(input.place) : "";
  if (placeInput && !["Instock", "Office", "Home"].includes(placeInput)) throw new AssetManagementError("Choose Instock, Office or Home as Place.");
  return database.transaction(() => {
    const requestedId = clean(input.id);
    const existing = requestedId
      ? (database
          .prepare("select * from assets where id = ? and company_id = ?")
          .get(requestedId, companyId) as Record<string, unknown> | undefined)
      : undefined;
    if (requestedId && !existing)
      throw new AssetManagementNotFoundError("Asset not found.");
    if (assetSerialRequired(assetType) && !serialNumber &&
      (!existing || !assetSerialRequired(String(existing.type)) || existing.serial_number))
      throw new AssetManagementError("Manufacturer serial number is required for monitors.");
    const storedPlace = assetUsesPlace(assetType) ? placeInput : String(existing?.place || "");
    const assetOwnerName = assetOwnerReference?.name ?? (assetOwnerInput && assetOwnerInput.toLowerCase() === String(existing?.asset_owner || '').toLowerCase() ? String(existing?.asset_owner) : null);
    if (assetOwnerInput && !assetOwnerName && !ownerPending) throw new AssetManagementError("Choose an asset owner from Organisation Lists.");
    if (model && (!existing || assetModelKey(clean(existing.type)) !== assetModelKey(assetType) ||
      assetModelKey(clean(existing.model)) !== assetModelKey(model) || assetModelKey(clean(existing.brand)) !== assetModelKey(brand))) {
      const references = database.prepare(`select name as model, coalesce(parent_name, '') as brand, ${modelCategorySql} as category
        from company_reference_items
        where company_id = ? and type = 'model' and lower(trim(name)) = lower(trim(?))`
      ).all(companyId, model) as AssetModelOption[];
      const [reference] = modelOptionsForBrand(references, brand);
      if (!reference && references.length)
        throw new AssetManagementError("Choose a model belonging to the selected brand.");
      if (!modelMatchesAssetType(reference ?? { brand, model, category: null }, brand, assetType))
        throw new AssetManagementError("Choose a model compatible with the selected asset type.");
      if (!reference) {
        if (!laptopImport || existing) throw new AssetManagementError("Add this brand and model in Administration before registering the asset.");
        pendingWarnings.push({field:"model", message:`Brand/model "${brand} ${model}" is not registered in Administration.`});
      }
    }
    if (location && !database.prepare("select 1 from company_reference_items where company_id=? and type='location' and name=? collate nocase").get(companyId,location) && (!existing || String(existing.location).toLowerCase() !== location.toLowerCase()))
      throw new AssetManagementError("Add this location in Administration before registering or moving the asset.");
    const canManageFinancials = permissions.canManageFinancials;
    const financialVendor = canManageFinancials ? vendor : String(existing?.vendor || "");
    const financialPoNumber = canManageFinancials ? poNumber : String(existing?.po_number || "");
    const financialPurchaseDate = canManageFinancials ? purchaseDate : String(existing?.purchase_date || "");
    const financialCurrency = canManageFinancials ? purchaseCurrency : String(existing?.purchase_currency || "AUD");
    const financialWarrantyStartDate = canManageFinancials ? warrantyStartDate : String(existing?.warranty_start_date || "");
    const financialExpectedReplacementDate = canManageFinancials ? expectedReplacementDate : String(existing?.expected_replacement_date || "");
    const invoiceNumber = canManageFinancials ? invoiceNumberInput : String(existing?.invoice_number || "");
    const costCentreCode = canManageFinancials ? costCentreCodeInput : String(existing?.cost_centre_code || "");
    const expectedLifecycleMonths = canManageFinancials && lifecycleInput ? Number(lifecycleInput) : Number(existing?.expected_lifecycle_months || 0) || null;
    if (canManageFinancials && lifecycleInput && (!Number.isInteger(expectedLifecycleMonths) || expectedLifecycleMonths! < 1 || expectedLifecycleMonths! > 600))
      throw new AssetManagementError("Expected lifecycle must be between 1 and 600 months.");
    const purchasePriceMinor = canManageFinancials
      ? (purchasePrice ? priceMinor(purchasePrice) : null)
      : (existing?.purchase_price_minor as number | null) ?? null;
    const warrantyCostMinor = canManageFinancials
      ? (warrantyCostInput ? priceMinor(warrantyCostInput) : null)
      : (existing?.warranty_cost_minor as number | null) ?? null;
    const replacementCostMinor = canManageFinancials
      ? (replacementCostInput ? priceMinor(replacementCostInput) : null)
      : (existing?.replacement_cost_minor as number | null) ?? null;
    const residualValueMinor = canManageFinancials
      ? (residualValueInput ? priceMinor(residualValueInput) : null)
      : (existing?.residual_value_minor as number | null) ?? null;
    const estimatedCurrentValueMinor = canManageFinancials
      ? (estimatedCurrentValueInput ? priceMinor(estimatedCurrentValueInput) : null)
      : (existing?.estimated_current_value_minor as number | null) ?? null;
    const expectedVersion = Number(input.expectedVersion);
    if (existing && (!Number.isInteger(expectedVersion) || expectedVersion < 1))
      throw new AssetManagementError("The asset version is required when editing.");
    if (
      !existing && laptopImport &&
      assetTypeRequiresSpecs(assetType) &&
      (!processor || !ram || (!ssd && !suppliedStorageKnown)) && !registerImport
    ) {
      pendingWarnings.push({field:"hardware", message:"Processor, RAM or storage was not recorded; confirm the hardware details."});
    }
    const retiring = status === "Retired" && existing?.status !== "Retired";
    if (retiring && !permissions.canDecommission)
      throw new AssetManagementError("Allocation permission is required to retire assets.");
    const reversingDecommission = retiring && canMoveDecommissionedToRetired(existing?.status);
    if (retiring && existing && existing.status !== "Available" && !reversingDecommission)
      throw new AssetManagementError(existing.status === "Decommissioned"
        ? `Decommissioned assets can move to Retired through ${decommissionRetirementDeadline}.`
        : "Only unassigned Instock devices can be retired.");
    if (!existing && !editableAssetStatuses.has(status as AssetStatus) && !retiring)
      throw new AssetManagementError(
        "New assets must use an operational status. Assignment and decommissioning use their dedicated actions.",
      );
    if (
      existing &&
      ["Assigned", "Retired", "Decommissioned", "Disposed"].includes(
        String(existing.status),
      ) &&
      status !== existing.status && !reversingDecommission
    )
      throw new AssetManagementError(
        "Assignment and terminal statuses cannot be changed from asset editing.",
      );
    if (
      existing &&
      editableAssetStatuses.has(existing.status as AssetStatus) &&
      !editableAssetStatuses.has(status as AssetStatus) && !retiring
    )
      throw new AssetManagementError(
        "Use the assignment or decommission action to change this lifecycle status.",
      );
    const activeAllocation = existing
      ? database
          .prepare(
            "select 1 from asset_allocations where company_id = ? and asset_id = ? and returned_at is null",
          )
          .get(companyId, existing.id)
      : undefined;
    if (activeAllocation && status !== "Assigned")
      throw new AssetManagementError(
        "Return the active assignment before changing this asset status.",
      );
    const hasProcurement = Boolean(
      financialVendor ||
        financialPoNumber ||
        financialPurchaseDate ||
        purchasePriceMinor != null ||
        existing?.vendor ||
        existing?.po_number ||
        existing?.purchase_date ||
        existing?.purchase_price_minor != null,
    );
    if (financialVendor) {
      const vendorReference = database
        .prepare(
          "select name from company_reference_items where company_id = ? and type = 'vendor' and name = ? collate nocase",
        )
        .get(companyId, financialVendor) as { name: string } | undefined;
      if (
        !vendorReference &&
        String(existing?.vendor || "").toLowerCase() !== financialVendor.toLowerCase()
      )
        throw new AssetManagementError("Choose an approved vendor from Organisation Lists.");
    }
    const serialMatch = database
      .prepare(
        `
      select assets.name as assetTag, assets.type as assetType, assets.status, assets.health as condition,
        coalesce(assets.brand, '') as brand, coalesce(assets.model, '') as model, coalesce(assets.location, '') as location,
        coalesce(employees.full_name, assets.owner, '') as employeeName, coalesce(employees.employee_id, '') as employeeNumber
      from assets
      left join asset_allocations allocations on allocations.asset_id = assets.id
        and allocations.company_id = assets.company_id and allocations.returned_at is null
      left join asset_employees employees on employees.id = allocations.employee_id
        and employees.company_id = allocations.company_id
      where assets.company_id = ? and assets.serial_number = ? collate nocase and assets.id != ?
      limit 1
    `,
      )
      .get(companyId, serialNumber, existing?.id || "") as
      | Record<string, string>
      | undefined;
    if (serialNumber && serialMatch) {
      const device = [
        serialMatch.assetTag,
        [serialMatch.brand, serialMatch.model].filter(Boolean).join(" ") ||
          serialMatch.assetType,
      ]
        .filter(Boolean)
        .join(" · ");
      if (serialMatch.status === "Assigned") {
        const employee = serialMatch.employeeName
          ? `${serialMatch.employeeName}${serialMatch.employeeNumber ? ` (${serialMatch.employeeNumber})` : ""}`
          : "an employee";
        throw new AssetManagementError(
          `Manufacturer serial number ${serialNumber} is already assigned to ${employee}. Device: ${device}.`,
        );
      }
      const details = [
        serialMatch.condition && `Condition: ${serialMatch.condition}`,
        serialMatch.location && `Location: ${serialMatch.location}`,
      ]
        .filter(Boolean)
        .join(" · ");
      throw new AssetManagementError(
        `Manufacturer serial number ${serialNumber} is already registered and ${serialMatch.status.toLowerCase()}. Device: ${device}${details ? `. ${details}` : ""}.`,
      );
    }
    // Stored barcodes may predate uppercase saving, so the unique index alone would miss a case variant.
    if (barcode && database.prepare("select 1 from assets where company_id = ? and barcode = ? collate nocase and id != ?").get(companyId, barcode, existing?.id || ""))
      throw new AssetManagementError(`Barcode ${barcode} is already in use in this organisation.`);
    const id = (existing?.id as string) || randomId("asset");
    const assetTag = barcode || (existing?.name as string) || (location && brand && serialNumber ? fixedAssetTag(location, brand, serialNumber) : nextSequentialAssetTag(database, companyId));
    const now = new Date().toISOString();
    const adapterSerial = !existing && assetUsesAdapterSerial(assetType) && clean(input.adapterSerialNumber).replace(/[\r\n]+/g, " ");
    const values = {
      id,
      companyId,
      assetTag,
      model,
      assetType,
      description: clean(input.description) || null,
      status,
      location,
      condition,
      notes: [clean(input.notes), adapterSerial && `Adapter serial number: ${adapterSerial}`, ...pendingWarnings.map(w => `Import note: ${w.message}`)].filter(Boolean).join("\n") || null,
      serialNumber,
      processor: processor || null,
      ram: ram || null,
      ssd: ssd || (input.ssd === undefined && !storageDisks ? existing?.ssd as string : null) || null,
      barcode: barcode || null,
      brand,
      ownershipType: clean(input.ownershipType) || "Company Owned",
      warrantyEndDate: warrantyEndDate || null,
      vendor: financialVendor || null,
      poNumber: financialPoNumber || null,
      purchaseDate: financialPurchaseDate || null,
      purchasePriceMinor,
      purchaseCurrency: hasProcurement ? financialCurrency : null,
      invoiceNumber: invoiceNumber || null,
      costCentreCode: costCentreCode || null,
      warrantyStartDate: financialWarrantyStartDate || null,
      warrantyCostMinor,
      expectedLifecycleMonths,
      expectedReplacementDate: financialExpectedReplacementDate || null,
      replacementCostMinor,
      residualValueMinor,
      estimatedCurrentValueMinor,
      actorId: actor.id,
      now,
      expectedVersion,
    };
    if (existing) {
      const updated = database
        .prepare(
          `update assets set name=@assetTag,model=@model,type=@assetType,detail=@description,status=@status,location=@location,
        health=@condition,notes=@notes,serial_number=@serialNumber,barcode=@barcode,brand=@brand,
        processor=@processor,ram=@ram,ssd=@ssd,
        ownership_type=@ownershipType,warranty_end_date=@warrantyEndDate,vendor=@vendor,po_number=@poNumber,
        purchase_date=@purchaseDate,purchase_price_minor=@purchasePriceMinor,purchase_currency=@purchaseCurrency,
        invoice_number=@invoiceNumber,cost_centre_code=@costCentreCode,warranty_start_date=@warrantyStartDate,
        warranty_cost_minor=@warrantyCostMinor,expected_lifecycle_months=@expectedLifecycleMonths,
        expected_replacement_date=@expectedReplacementDate,replacement_cost_minor=@replacementCostMinor,
        residual_value_minor=@residualValueMinor,estimated_current_value_minor=@estimatedCurrentValueMinor,
        updated_by=@actorId,updated_at=@now,version=version+1
        where id=@id and company_id=@companyId and version=@expectedVersion`,
        )
        .run(values);
      if (!updated.changes) {
        const current = database.prepare(`select id,name as assetTag,type as assetType,coalesce(brand,'') as brand,
          coalesce(model,'') as model,upper(coalesce(serial_number,'')) as serialNumber,upper(coalesce(barcode,'')) as barcode,
          coalesce(location,'') as location,status,health as condition,coalesce(notes,'') as notes,
          updated_at as updatedAt,version from assets where id=? and company_id=?`)
          .get(id, companyId) as Record<string, unknown>;
        throw new AssetManagementConflictError(current);
      }
    } else {
      database
        .prepare(
          `insert into assets
        (id, company_id, name, model, type, detail, status, owner, location, health, notes, serial_number, barcode, brand, processor, ram, ssd, ownership_type, warranty_end_date, vendor, po_number, purchase_date, purchase_price_minor, purchase_currency, invoice_number, cost_centre_code, warranty_start_date, warranty_cost_minor, expected_lifecycle_months, expected_replacement_date, replacement_cost_minor, residual_value_minor, estimated_current_value_minor, created_by, updated_by, created_at, updated_at)
        values (@id,@companyId,@assetTag,@model,@assetType,@description,@status,null,@location,@condition,@notes,@serialNumber,@barcode,@brand,@processor,@ram,@ssd,@ownershipType,@warrantyEndDate,@vendor,@poNumber,@purchaseDate,@purchasePriceMinor,@purchaseCurrency,@invoiceNumber,@costCentreCode,@warrantyStartDate,@warrantyCostMinor,@expectedLifecycleMonths,@expectedReplacementDate,@replacementCostMinor,@residualValueMinor,@estimatedCurrentValueMinor,@actorId,@actorId,@now,@now)`,
        )
        .run(values);
    }
    const previousWarnings: AssetWarning[] = existing?.review_warnings ? JSON.parse(String(existing.review_warnings)) : [];
    const changedFields = new Set<string>();
    for (const [field, previous, current] of [["model", `${existing?.brand}|${existing?.model}`, `${brand}|${model}`], ["hardware", `${existing?.processor}|${existing?.ram}`, `${processor}|${ram}`], ["condition", existing?.health, condition], ["place", existing?.place, storedPlace], ["ram", existing?.ram, ram], ["sourceConflict", existing?.status, status]]) {
      if (String(previous || "") !== String(current || "")) changedFields.add(String(field));
    }
    const acknowledged = Array.isArray(input.confirmedWarningFields) ? input.confirmedWarningFields.filter(f => f === "ram" || f === "sourceConflict") : [];
    acknowledged.forEach(f => changedFields.add(String(f)));
    if (storageDisks && JSON.stringify(storageDisks) !== String(existing?.storage_disks || "")) { changedFields.add("storage"); changedFields.add("hardware"); }
    const warnings = [...(registerImport?.warnings || previousWarnings.filter(w => !changedFields.has(w.field))), ...pendingWarnings];
    const legacyStorage = parseDisks(ssd);
    const disks = storageDisks || (input.ssd === undefined && existing?.storage_disks ? JSON.parse(String(existing.storage_disks)) as StorageDisk[] : legacyStorage.disks);
    const known = storageDisks ? suppliedStorageKnown : suppliedStorageKnown && !ssd ? true : input.ssd === undefined && existing?.storage_known != null ? Boolean(existing.storage_known) : legacyStorage.known;
    database.prepare(`update assets set asset_owner=?,place=?,storage_disks=?,storage_known=?,import_source=?,review_warnings=? where id=? and company_id=?`)
      .run(assetOwnerName, storedPlace || null, JSON.stringify(disks), known ? 1 : 0,
        registerImport ? JSON.stringify(registerImport.source) : existing?.import_source || null, JSON.stringify(warnings), id, companyId);
    if (values.costCentreCode) {
      database.prepare(`insert into asset_cost_centres(id,company_id,code,name,active,created_by,created_at,updated_at)
        values (?,?,?,?,1,?,?,?) on conflict(company_id,code) do update set name=excluded.name,active=1,updated_at=excluded.updated_at,version=version+1`)
        .run(randomId("cost_centre"), companyId, values.costCentreCode, values.costCentreCode, actor.id, now, now);
    }
    if (values.purchaseDate) {
      const purchaseId = `purchase_legacy_${id}`;
      const vendorReference = values.vendor ? database.prepare(`select id from company_reference_items
        where company_id=? and type='vendor' and name=? collate nocase`).get(companyId, values.vendor) as { id: string } | undefined : undefined;
      const centre = values.costCentreCode ? database.prepare(`select id from asset_cost_centres
        where company_id=? and code=? collate nocase`).get(companyId, values.costCentreCode) as { id: string } | undefined : undefined;
      database.prepare(`insert into asset_purchases
        (id,company_id,vendor_reference_id,vendor_name,purchase_order_number,invoice_number,cost_centre_id,purchase_date,currency,status,created_by,created_at,updated_by,updated_at)
        values (?,?,?,?,?,?,?,?,?,'received',?,?,?,?) on conflict(id) do update set
        vendor_reference_id=excluded.vendor_reference_id,vendor_name=excluded.vendor_name,purchase_order_number=excluded.purchase_order_number,
        invoice_number=excluded.invoice_number,cost_centre_id=excluded.cost_centre_id,purchase_date=excluded.purchase_date,
        currency=excluded.currency,updated_by=excluded.updated_by,updated_at=excluded.updated_at,version=version+1`)
        .run(purchaseId,companyId,vendorReference?.id || null,values.vendor,values.poNumber,values.invoiceNumber,centre?.id || null,
          values.purchaseDate,values.purchaseCurrency || "AUD",actor.id,existing?.created_at || now,actor.id,now);
      if (values.purchasePriceMinor != null) database.prepare(`insert into asset_purchase_items(id,company_id,purchase_id,asset_id,description,amount_minor,created_at)
        values (?,?,?,?,?,?,?) on conflict(company_id,purchase_id,asset_id) do update set description=excluded.description,amount_minor=excluded.amount_minor`)
        .run(`purchase_item_legacy_${id}`,companyId,purchaseId,id,assetTag,values.purchasePriceMinor,existing?.created_at || now);
    }
    if (values.purchasePriceMinor == null || !values.purchaseDate) {
      database.prepare("delete from asset_purchase_items where company_id=? and asset_id=? and id=? and purchase_id=?")
        .run(companyId, id, `purchase_item_legacy_${id}`, `purchase_legacy_${id}`);
    }
    if (values.warrantyEndDate) {
      database.prepare(`insert into asset_warranties
        (id,company_id,asset_id,vendor_name,warranty_start_date,warranty_expiry_date,cost_minor,currency,created_by,created_at)
        values (?,?,?,?,?,?,?,?,?,?) on conflict(id) do update set vendor_name=excluded.vendor_name,warranty_start_date=excluded.warranty_start_date,
        warranty_expiry_date=excluded.warranty_expiry_date,cost_minor=excluded.cost_minor,currency=excluded.currency`)
        .run(`warranty_legacy_${id}`,companyId,id,values.vendor,values.warrantyStartDate,values.warrantyEndDate,
          values.warrantyCostMinor || 0,values.purchaseCurrency || "AUD",actor.id,existing?.created_at || now);
    }
    audit(
      actor,
      existing ? "asset_updated" : "asset_created",
      "asset",
      id,
      existing || null,
      {
        assetTag,
        brand,
        model,
        serialNumber,
        description: clean(input.description),
        location,
        assetOwner: assetOwnerName, place: storedPlace, storageDisks: disks, storageKnown: known, reviewWarnings: warnings,
        assetType,
        processor,
        ram,
        ssd,
        status,
        condition,
        vendor: financialVendor,
        poNumber: financialPoNumber,
        purchaseDate: financialPurchaseDate,
        purchasePriceMinor,
        purchaseCurrency: financialCurrency,
        warrantyEndDate,
        invoiceNumber,
        costCentreCode,
        warrantyStartDate,
        warrantyCostMinor,
        expectedLifecycleMonths,
        expectedReplacementDate,
        replacementCostMinor,
        residualValueMinor,
        estimatedCurrentValueMinor,
      },
    );
    return { id, assetTag, version: existing ? expectedVersion + 1 : 1 };
  })();
}

// Readable generated employee ID (EMP-00001, ...) for new employees saved without one; runs inside the save transaction.
function nextEmployeeNumber(database: ReturnType<typeof getDb>, companyId: string) {
  const rows = database.prepare("select employee_id from asset_employees where company_id = ? and employee_id glob 'EMP-[0-9]*'").pluck().all(companyId) as string[];
  const next = rows.reduce((max, value) => Math.max(max, Number(value.slice(4)) || 0), 0) + 1;
  return `EMP-${String(next).padStart(5, "0")}`;
}

export function saveEmployee(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canManageRecords)
    throw new AssetManagementError("You do not have permission to manage employees.");
  const suppliedEmployeeId = clean(input.ticketNumber || input.employeeId);
  const isEdit = Boolean(clean(input.id));
  const suppliedFullName = clean(input.fullName);
  const firstName = clean(input.firstName) || suppliedFullName;
  const lastName = clean(input.lastName);
  const fullName = [firstName, lastName].filter(Boolean).join(" ");
  const jobTitle = clean(input.jobTitle);
  // New employees may leave the ID blank: a readable EMP-00001 style ID is generated inside the save transaction.
  const missingEmployeeFields = [
    isEdit && !suppliedEmployeeId && "employee ID",
    !jobTitle && "job title",
    !firstName && "first name",
    !suppliedFullName && !lastName && "last name",
  ].filter((item): item is string => Boolean(item));
  if (missingEmployeeFields.length)
    throw new AssetManagementError(
      `Add the ${new Intl.ListFormat("en", { type: "conjunction" }).format(missingEmployeeFields)}.`,
    );
  const employmentType = clean(input.employmentType) || "Full-time";
  const status = clean(input.status) || "Active";
  const department = clean(input.department);
  const location = clean(input.location);
  const vendorEmployee = clean(input.vendorEmployee);
  if (!employmentTypes.has(employmentType))
    throw new AssetManagementError("Choose a valid employment type.");
  if (!employeeStatuses.has(status))
    throw new AssetManagementError("Choose a valid employment status.");
  const database = getDb();
  return database.transaction(() => {
    const employeeId = suppliedEmployeeId || nextEmployeeNumber(database, companyId);
    const requestedId = clean(input.id);
    const existing = requestedId
      ? (database
          .prepare(
            "select * from asset_employees where id = ? and company_id = ?",
          )
          .get(requestedId, companyId) as Record<string, unknown> | undefined)
      : undefined;
    if (requestedId && !existing)
      throw new AssetManagementNotFoundError("Employee not found.");
    if (status === "Offboarding" && existing?.status !== "Offboarding")
      throw new AssetManagementError("Start offboarding from the employee offboarding workflow.");
    if (existing?.status === "Offboarding" && status !== "Offboarding")
      throw new AssetManagementError("Complete offboarding from the employee offboarding workflow.");
    if (existing && existing.status !== "Inactive" && status === "Inactive")
      throw new AssetManagementError("Complete employee offboarding before marking the employee inactive.");
    const expectedVersion = Number(input.expectedVersion);
    if (existing && (!Number.isInteger(expectedVersion) || expectedVersion < 1))
      throw new AssetManagementError("The employee version is required when editing.");
    const id = (existing?.id as string) || randomId("employee");
    const reportingManagerReference = resolveReportingManager(input, actor, id, department, location);
    const reportingManager = reportingManagerReference
      ? (database
          .prepare(
            `select id, department from asset_reporting_managers where id = ? and company_id = ?`,
          )
          .get(reportingManagerReference, companyId) as
          | { id: string; department: string }
          | undefined)
      : undefined;
    if (reportingManagerReference && !reportingManager)
      throw new AssetManagementError("Choose a valid reporting manager.");
    const managerReference = reportingManagerReference
      ? ""
      : clean(input.managerEmployeeId);
    const manager = managerReference
      ? (database
          .prepare(
            `select id from asset_employees
      where company_id = ? and (id = ? or employee_id = ? collate nocase)`,
          )
          .get(companyId, managerReference, managerReference) as
          | { id: string }
          | undefined)
      : undefined;
    const managerEmployeeId = manager?.id || null;
    const reportingManagerId = reportingManager?.id || null;
    if (managerEmployeeId === id)
      throw new AssetManagementError("An employee cannot report to themselves.");
    if (managerReference && !manager)
      throw new AssetManagementError("Choose a reporting manager from this organisation.");
    if (employmentType === "Contractor" && !reportingManagerId && !managerEmployeeId &&
        (existing?.reporting_manager_id || existing?.manager_employee_id || !contractorManagerOptional()))
      throw new AssetManagementError("Choose a reporting manager for this contractor.");
    const validVendorEmployee = vendorEmployee
      ? database
          .prepare(
            "select 1 from company_reference_items where company_id = ? and type = 'vendor_employee' and name = ? collate nocase",
          )
          .get(companyId, vendorEmployee)
      : undefined;
    if (employmentType === "Contractor" && !vendorEmployee)
      throw new AssetManagementError("Choose a vendor employee for a contractor.");
    if (vendorEmployee && !validVendorEmployee)
      throw new AssetManagementError("Choose a valid vendor employee.");
    const now = new Date().toISOString();
    const values = {
      id,
      companyId,
      employeeId,
      employmentType,
      firstName,
      lastName,
      fullName,
      workEmail: clean(input.workEmail).toLowerCase() || null,
      phone: clean(input.phone) || null,
      department: department || null,
      location: location || null,
      jobTitle,
      vendorEmployee: vendorEmployee || null,
      managerEmployeeId,
      reportingManagerId,
      startDate: clean(input.startDate) || null,
      endDate: clean(input.endDate) || null,
      status,
      notes: clean(input.notes) || null,
      actorId: actor.id,
      now,
      expectedVersion,
    };
    if (existing) {
      const updated = database
        .prepare(
        `update asset_employees set employee_id=@employeeId,employment_type=@employmentType,first_name=@firstName,last_name=@lastName,full_name=@fullName,
        work_email=@workEmail,phone=@phone,department=@department,location=@location,job_title=@jobTitle,vendor_employee=@vendorEmployee,
        manager_employee_id=@managerEmployeeId,reporting_manager_id=@reportingManagerId,start_date=@startDate,end_date=@endDate,status=@status,notes=@notes,
        updated_by=@actorId,updated_at=@now,version=version+1
        where id=@id and company_id=@companyId and version=@expectedVersion`,
        )
        .run(values);
      if (!updated.changes) {
        const current = database.prepare(`select id,employee_id as employeeId,first_name as firstName,last_name as lastName,
          full_name as fullName,coalesce(work_email,'') as workEmail,coalesce(department,'') as department,
          coalesce(location,'') as location,status,updated_at as updatedAt,version
          from asset_employees where id=? and company_id=?`)
          .get(id, companyId) as Record<string, unknown>;
        throw new AssetManagementConflictError(current);
      }
    } else {
      database
        .prepare(
          `insert into asset_employees
        (id,company_id,employee_id,employment_type,first_name,last_name,full_name,work_email,phone,department,location,job_title,vendor_employee,manager_employee_id,reporting_manager_id,start_date,end_date,status,notes,created_by,updated_by,created_at,updated_at)
        values (@id,@companyId,@employeeId,@employmentType,@firstName,@lastName,@fullName,@workEmail,@phone,@department,@location,@jobTitle,@vendorEmployee,@managerEmployeeId,@reportingManagerId,@startDate,@endDate,@status,@notes,@actorId,@actorId,@now,@now)`,
        )
        .run(values);
    }
    audit(
      actor,
      existing ? "employee_updated" : "employee_created",
      "employee",
      id,
      existing || null,
      { employeeId, fullName, status },
    );
    return { id, employeeId, version: existing ? expectedVersion + 1 : 1 };
  })();
}

export async function offboardEmployee(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError(
      "You do not have permission to start employee offboarding.",
    );
  const employeeId = clean(input.employeeId);
  const employeeNumber = clean(input.employeeNumber);
  const endDate = clean(input.endDate);
  const offboardingNotes = clean(input.offboardingNotes);
  const ticketNumber = clean(input.ticketNumber);
  const requestedBy = clean(input.requestedBy);
  if (!employeeNumber) throw new AssetManagementError("Employee ID is required.");
  if (!ticketNumber) throw new AssetManagementError("Offboarding ticket number is required.");
  if (ticketNumber.length > 100)
    throw new AssetManagementError("Offboarding ticket number must be 100 characters or fewer.");
  if (!["Employee", "Reporting manager"].includes(requestedBy))
    throw new AssetManagementError("Choose who requested the offboarding.");
  if (!validDate(endDate)) throw new AssetManagementError("Choose a valid last working day.");
  if (offboardingNotes.length > 2000)
    throw new AssetManagementError("Offboarding notes must be 2,000 characters or fewer.");
  const database = getDb();
  const offboarding = database.transaction(() => {
    const employee = database
      .prepare(
        `select employees.id, employees.employee_id as employeeId, employees.full_name as fullName,
        employees.status, employees.start_date as startDate, employees.end_date as endDate, employees.version,
        coalesce(managers.full_name, legacy_managers.full_name) as managerName,
        coalesce(managers.email, legacy_managers.work_email) as managerEmail
      from asset_employees employees
      left join asset_reporting_managers managers on managers.id = employees.reporting_manager_id and managers.company_id = employees.company_id
      left join asset_employees legacy_managers on legacy_managers.id = employees.manager_employee_id and legacy_managers.company_id = employees.company_id
      where employees.id = ? and employees.company_id = ?`,
      )
      .get(employeeId, companyId) as Record<string, string> | undefined;
    if (!employee)
      throw new AssetManagementNotFoundError("Employee not found.");
    const expectedVersion = Number(input.expectedVersion);
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1)
      throw new AssetManagementError("Refresh the employee before starting offboarding.");
    if (Number(employee.version) !== expectedVersion)
      throw new AssetManagementConflictError({ id: employee.id, status: employee.status, version: employee.version });
    if (employee.employeeId.toLowerCase() !== employeeNumber.toLowerCase())
      throw new AssetManagementError("Employee ID does not match the selected employee.");
    if (!employee.managerName || !employee.managerEmail)
      throw new AssetManagementError(
        "Add a reporting manager with a work email before starting offboarding.",
      );
    if (employee.status === "Inactive")
      throw new AssetManagementError("An inactive employee cannot be offboarded.");
    if (employee.status === "Offboarding")
      throw new AssetManagementError("Employee offboarding has already started.");
    if (employee.startDate && endDate < employee.startDate)
      throw new AssetManagementError(
        "Last working day cannot be before the employee start date.",
      );
    const now = new Date().toISOString();
    const changed = database
      .prepare(
        `update asset_employees set status = 'Offboarding', end_date = ?, offboarding_notes = ?,
        offboarding_ticket_number = ?, offboarding_requested_by = ?, offboarding_completed_at = null,
        offboarding_completed_by = null, offboarding_completion_reason = null,
        updated_by = ?, updated_at = ?,version=version+1
      where id = ? and company_id = ? and version = ?`,
      )
      .run(
        endDate,
        offboardingNotes || null,
        ticketNumber,
        requestedBy,
        actor.id,
        now,
        employeeId,
        companyId,
        expectedVersion,
      );
    if (!changed.changes)
      throw new AssetManagementConflictError({ id: employeeId });
    const allocations = database
      .prepare(
        `update asset_allocations set expected_return_at = ?, updated_at = ?
      where company_id = ? and employee_id = ? and returned_at is null`,
      )
      .run(endDate, now, companyId, employeeId);
    const assets = database
      .prepare(
        `select assets.name from asset_allocations allocations join assets on assets.id = allocations.asset_id
      where allocations.company_id = ? and allocations.employee_id = ? and allocations.returned_at is null order by assets.name`,
      )
      .all(companyId, employeeId) as Array<{ name: string }>;
    audit(
      actor,
      "employee_offboarding_started",
      "employee",
      employeeId,
      employee,
      {
        status: "Offboarding",
        endDate,
        offboardingNotes,
        ticketNumber,
        requestedBy,
        assetsToRecover: allocations.changes,
      },
    );
    return {
      id: employeeId,
      employeeNumber: employee.employeeId,
      employeeName: employee.fullName,
      managerName: employee.managerName,
      managerEmail: employee.managerEmail,
      endDate,
      offboardingNotes,
      ticketNumber,
      requestedBy,
      assets: assets.map((asset) => asset.name),
      assetsToRecover: allocations.changes,
      version: expectedVersion + 1,
    };
  })();
  try {
    await sendOffboardingEmail({
      companyId: requireCompany(actor),
      to: offboarding.managerEmail,
      managerName: offboarding.managerName,
      employeeName: offboarding.employeeName,
      employeeId: offboarding.employeeNumber,
      exitDate: offboarding.endDate,
      notes: offboarding.offboardingNotes,
      ticketNumber: offboarding.ticketNumber,
      requestedBy: offboarding.requestedBy,
      assets: offboarding.assets,
    });
    return {
      id: offboarding.id,
      assetsToRecover: offboarding.assetsToRecover,
      managerNotified: true,
    };
  } catch {
    return {
      id: offboarding.id,
      assetsToRecover: offboarding.assetsToRecover,
      managerNotified: false,
    };
  }
}

export function completeOffboarding(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError("You do not have permission to complete employee offboarding.");
  const employeeId = clean(input.employeeId);
  const completionReason = clean(input.completionReason);
  if (completionReason.length > 1000)
    throw new AssetManagementError("Completion reason must be 1,000 characters or fewer.");
  const database = getDb();
  return database.transaction(() => {
    const employee = database
      .prepare("select id, employee_id as employeeId, full_name as fullName, status, version from asset_employees where id = ? and company_id = ?")
      .get(employeeId, companyId) as Record<string, string | number> | undefined;
    if (!employee) throw new AssetManagementNotFoundError("Employee not found.");
    if (employee.status !== "Offboarding")
      throw new AssetManagementError("Employee offboarding is not in progress.");
    const expectedVersion = Number(input.expectedVersion);
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1 || Number(employee.version) !== expectedVersion)
      throw new AssetManagementConflictError({ id: employee.id, status: employee.status, version: employee.version });
    const outstanding = database
      .prepare(`select assets.name as assetTag from asset_allocations allocations
        join assets on assets.id = allocations.asset_id and assets.company_id = allocations.company_id
        where allocations.company_id = ? and allocations.employee_id = ? and allocations.returned_at is null
        order by lower(assets.name)`)
      .all(companyId, employeeId) as Array<{ assetTag: string }>;
    if (outstanding.length && !completionReason)
      throw new AssetManagementError("Explain why offboarding is being completed with outstanding devices.");
    const now = new Date().toISOString();
    const changed = database.prepare(`update asset_employees set status='Inactive',offboarding_completed_at=?,
      offboarding_completed_by=?,offboarding_completion_reason=?,updated_by=?,updated_at=?,version=version+1
      where id=? and company_id=? and version=?`).run(
        now,
        actor.id,
        completionReason || null,
        actor.id,
        now,
        employeeId,
        companyId,
        expectedVersion,
      );
    if (!changed.changes) throw new AssetManagementConflictError({ id: employeeId });
    audit(actor, "employee_offboarding_completed", "employee", employeeId, employee, {
      status: "Inactive",
      outstandingAssets: outstanding.map((item) => item.assetTag),
    }, completionReason);
    return { id: employeeId, outstandingAssets: outstanding.map((item) => item.assetTag), version: expectedVersion + 1 };
  })();
}

type ImportResult = {
  row: number;
  identifier: string;
  action: "Create" | "Update" | "Skipped" | "Error";
  message: string;
  warnings?: AssetWarning[];
  changes?: Array<{ field: string; before: string; after: string }>;
  assetRevision?: string;
};

class ImportRollback extends Error {
  constructor(public results: ImportResult[]) {
    super("Bulk import preview");
  }
}

export function importDesktopRegister(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  const permissions = assetPermissions(actor);
  if (!permissions.canManageRecords || !permissions.canManageFinancials || !roleHasPermission(actor.role, "manage_asset_reference_data"))
    throw new AssetManagementError("Asset, reference-data and financial permissions are required to import this register.");
  if (input.assetType && input.assetType !== "Desktop")
    throw new AssetManagementError("Select Desktop to import a desktop register.");
  if (!Array.isArray(input.table) || input.table.length < 2 || input.table.length > 1001 || !input.table.every(r => Array.isArray(r)))
    throw new AssetManagementError("Upload a register with 1–1,000 data rows.");
  let rows: ReturnType<typeof mapDesktopRegister>;
  try { rows = mapDesktopRegister(input.table as unknown[][]); }
  catch (error) { throw new AssetManagementError(error instanceof Error ? error.message : "Invalid register."); }
  const companyId = requireCompany(actor), database = getDb();
  const dryRun = input.dryRun !== false;
  const results: Array<{row:number;identifier:string;action:"Create"|"Skipped"|"Error";message:string;asset:ReturnType<typeof mapDesktopRegister>[number];warnings:AssetWarning[]}> = [];
  const references: Array<{type:string;name:string;action:string}> = [];
  const seen = new Set<string>();
  const rollback = new Error("register-preview-rollback");
  const reference = (type: string, name: string, brand = "") => {
    const current = (type === "model"
      ? database.prepare(`select name from company_reference_items where company_id=? and type='model'
          and lower(trim(coalesce(parent_name, ''))) = lower(trim(?)) and lower(trim(name)) = lower(trim(?))`).get(companyId, brand, name)
      : database.prepare("select name from company_reference_items where company_id=? and type=? and name=? collate nocase").get(companyId, type, name)
    ) as { name: string } | undefined;
    if (!current) { saveReferenceItem({type,name,brand,isDraft:type === "location"},actor); references.push({type,name,action:"Create"}); }
    return current?.name || name;
  };
  try {
    database.transaction(() => {
      for (const mapped of rows) {
        const asset = {...mapped};
        const result = {row:asset.row,identifier:asset.serialNumber,asset,warnings:asset.warnings};
        try {
          if (!asset.serialNumber || !asset.brand || !asset.location || !asset.model || !asset.status) throw new AssetManagementError("Serial, recognised brand/model, location and supported status are required.");
          if (seen.has(asset.serialNumber.toLowerCase())) throw new AssetManagementError("Duplicate serial in this spreadsheet.");
          seen.add(asset.serialNumber.toLowerCase());
          const fingerprint = crypto.createHash("sha256").update(JSON.stringify(asset.source)).digest("hex");
          const existing = database.prepare("select id from assets where company_id=? and serial_number=? collate nocase").get(companyId,asset.serialNumber) as {id:string} | undefined;
          if (existing) {
            const imported = database.prepare("select 1 from asset_import_records where company_id=? and asset_id=? and source_fingerprint=?").get(companyId,existing.id,fingerprint);
            if (!imported) throw new AssetManagementError("This serial already exists with different or unreviewed data; no overwrite is allowed.");
            results.push({...result,action:"Skipped",message:"Already imported from this unchanged source row."});
            continue;
          }
          asset.brand = reference("brand",asset.brand);
          asset.model = reference("model",asset.model,asset.brand);
          asset.location = reference("location",asset.location);
          if (asset.assetOwner) asset.assetOwner = reference("asset_owner",asset.assetOwner);
          const locationDetails = database.prepare("select address,link,is_draft as isDraft from asset_return_locations where company_id=? and location=? collate nocase").get(companyId,asset.location) as {address:string;link:string;isDraft:number} | undefined;
          if (!locationDetails?.address || !locationDetails.link || locationDetails.isDraft) asset.warnings.push({field:"location",message:"Location address and map link are awaiting confirmation."});
          const saved = saveManagedAsset(asset,actor,{source:asset.source,warnings:asset.warnings});
          database.prepare("insert into asset_import_records(id,company_id,asset_id,source_fingerprint,source_json,created_by,created_at) values (?,?,?,?,?,?,?)")
            .run(randomId("import"),companyId,saved.id,fingerprint,JSON.stringify(asset.source),actor.id,new Date().toISOString());
          results.push({...result,action:"Create",message:`${saved.assetTag} · ${asset.assetType} · ${asset.status === "Available" ? "Instock" : asset.status}`});
        } catch (error) {
          results.push({...result,action:"Error",message:error instanceof Error ? error.message : "Invalid row."});
        }
      }
      if (dryRun || results.some(r => r.action === "Error")) throw rollback;
      audit(actor,"desktop_register_imported","import",randomId("batch"),null,{records:results.length,references});
    })();
  } catch (error) { if (error !== rollback) throw error; }
  const errors = results.filter(r => r.action === "Error").length;
  return {results,references,create:results.filter(r=>r.action === "Create").length,update:0,skipped:results.filter(r=>r.action === "Skipped").length,errors,
    imported:dryRun || errors ? 0 : results.filter(r=>r.action === "Create").length,
    summary:{total:rows.length,instock:rows.filter(r=>r.status === "Available").length,reserved:rows.filter(r=>r.status === "Reserved").length,retired:rows.filter(r=>r.status === "Retired").length,servers:rows.filter(r=>r.assetType === "Server").length},
    mappings:{"Invoice Date":"Invoice date","warranty start date":"Warranty start date / Years old","Warranty end date":"Warranty end date","USER/ININSTOCK":"Notes; assignment pending","DESKTOP MODEL":"Administration hardware model","DESKTOP SERIAL NUMBER":"Serial / fixed asset tag","Hard disk":"Separate storage disks"}};
}

// HR export values to app values (agreed keyword mapping). "" means unrecognised.
function hrEmployeeStatus(value: string) {
  const text = value.toLowerCase();
  if (/leave|\bloa\b/.test(text)) return "On Leave";
  if (!text || /^active/.test(text)) return "Active";
  if (/terminat|inactive|withdrawn|separated|retired/.test(text)) return "Inactive";
  return "";
}
const employeeImportFields: Array<[string, string]> = [
  ["fullName", "Employee Name"], ["jobTitle", "Job Title"], ["employmentType", "Employee Class"], ["status", "Status"],
  ["location", "Work Location"], ["companyCode", "Company Code"], ["workLocationCode", "Work Location Code"],
  ["corpState", "Corp State"], ["corpCountry", "Corp Country"],
];
function hrEmploymentType(value: string) {
  const text = value.toLowerCase();
  if (/contract|contingent/.test(text)) return "Contractor";
  if (/temp/.test(text)) return "Temporary employee";
  return "Full-time";
}

export function bulkImport(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  const permissions = assetPermissions(actor);
  if (!permissions.canManageRecords)
    throw new AssetManagementError("You do not have permission to import records.");
  const kind =
    input.kind === "employees"
      ? "employees"
      : input.kind === "assets"
        ? "assets"
        : "";
  const rows = Array.isArray(input.rows) ? input.rows : [];
  if (kind === "assets" && input.mode !== undefined && input.mode !== "create" && input.mode !== "update")
    throw new AssetManagementError("Choose a valid asset import mode.");
  const updateAssets = kind === "assets" && input.mode === "update";
  const selectedType = clean(input.assetType);
  if (kind === "assets" && selectedType && !importAssetTypes.some(type => type === selectedType))
    throw new AssetManagementError("Choose an Asset Type from the import list.");
  if (!kind) throw new AssetManagementError("Choose employees or assets to import.");
  if (!rows.length) throw new AssetManagementError("The spreadsheet has no data rows.");
  const rowLimit = kind === "employees" ? 2000 : 1000;
  if (rows.length > rowLimit) throw new AssetManagementError(`Import up to ${rowLimit.toLocaleString()} ${kind === "employees" ? "employee" : "asset"} rows at a time.`);

  const companyId = requireCompany(actor);
  const database = getDb();
  const dryRun = input.dryRun !== false;
  // Employee files are the HR export (employeeImportColumns in assets-page.tsx); Email identifies each person.
  let notInFile: Array<{ name: string; email: string; location: string }> = [];
  const run = database.transaction(() => {
    const catalog = kind === "assets" && !updateAssets ? assetImportCatalog(database, companyId) : null;
    const results: ImportResult[] = [];
    const seen = new Map<string, number>();
    const assignmentKeys = new Set<string>();
    const importedAssetIds = new Map<string, number>();
    const supervisors: Array<{ id: string; name: string; result: number; currentId: string; currentName: string; required: boolean }> = [];
    const requireContractorManager = kind === "employees" && !contractorManagerOptional();
    const fileLocations = new Set<string>();

    rows.forEach((raw, index) => {
      const row = {
        ...(
        raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
        )
      };
      // Spreadsheet row from the client (header = row 1); falls back to the position for API callers.
      const rowNumber = Number(row.__row) > 1 ? Number(row.__row) : index + 2;
      delete row.__row;
      const employeeEmail = kind === "employees" ? clean(row.email).toLowerCase() : "";
      const assignmentEmail = kind === "assets" ? clean(row.employeeEmail) : "";
      const employeeId = employeeEmail;
      const serialNumber = clean(row.serialNumber).toUpperCase();
      const barcode = clean(row.barcode).toUpperCase();
      const identifier =
        kind === "employees" ? employeeId : serialNumber || barcode;
      const keys =
        kind === "employees"
          ? [] // employees: an email is claimed only once its row imports (see the employee branch)
          : ([
              serialNumber && `serial:${serialNumber.toLowerCase()}`,
              barcode && `barcode:${barcode.toLowerCase()}`,
            ].filter(Boolean) as string[]);
      const duplicateKey = keys.find((key) => seen.has(key));
      if (duplicateKey) {
        const duplicateAssignment = Boolean(assignmentEmail) || keys.some(key => assignmentKeys.has(key));
        results.push({
          row: rowNumber,
          identifier: identifier || "—",
          action: updateAssets || duplicateAssignment ? "Error" : "Skipped",
          message: updateAssets ? `Keep one update row per device. This serial number or barcode already appears on row ${seen.get(duplicateKey)}.`
            : duplicateAssignment ? "Keep one assignment row per device. This serial number or barcode already appears in the spreadsheet." : "Duplicate of an earlier spreadsheet row.",
        });
        return;
      }
      keys.forEach((key) => seen.set(key, rowNumber));
      if (assignmentEmail) keys.forEach(key => assignmentKeys.add(key));

      try {
        if (kind === "employees") {
          const fullName = clean(row.employeeName);
          // Email is the proof of identity: rows without it (or a name) are skipped so the rest of the file still imports.
          const missing = !fullName ? "Employee Name" : !employeeEmail ? "Email" : "";
          if (missing) {
            results.push({ row: rowNumber, identifier: employeeEmail || fullName || "—", action: "Skipped", message: `Missing information: ${missing} does not exist in row ${rowNumber}.` });
            return;
          }
          // A later row for the same person (e.g. a rehire after a Terminated row) still imports; only imported rows claim the email.
          if (seen.has(employeeEmail)) {
            results.push({ row: rowNumber, identifier: employeeEmail, action: "Skipped", message: "Duplicate of an earlier imported row for this Email." });
            return;
          }
          if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(employeeEmail))
            throw new AssetManagementError("Enter a valid Email.");
          // A missing or unknown Work Location is flagged but does not stop the person being added; existing staff keep their location.
          const location = String(database.prepare("select name from company_reference_items where company_id=? and type='location' and name=? collate nocase")
            .pluck().get(companyId, clean(row.workLocation)) || "");
          const warnings: AssetWarning[] = location ? [] : [{ field: "location", message: clean(row.workLocation)
            ? `Work Location "${clean(row.workLocation)}" is not a location in Administration (row ${rowNumber}).`
            : `Missing information: Work Location does not exist in row ${rowNumber}.` }];
          if (location) fileLocations.add(location);
          const hrStatus = hrEmployeeStatus(clean(row.employeeStatus));
          if (!hrStatus) throw new AssetManagementError(`Employee Status "${clean(row.employeeStatus)}" is not recognised.`);
          const employmentType = hrEmploymentType(clean(row.employeeClass));
          const existing = database.prepare(`select employees.id, employees.status, employees.full_name as fullName, coalesce(employees.job_title,'') as jobTitle,
            employees.employment_type as employmentType, coalesce(employees.location,'') as location, coalesce(employees.company_code,'') as companyCode,
            coalesce(employees.work_location_code,'') as workLocationCode, coalesce(employees.corp_state,'') as corpState, coalesce(employees.corp_country,'') as corpCountry,
            coalesce(employees.reporting_manager_id,'') as reportingManagerId, coalesce(managers.full_name, legacy.full_name, '') as managerName
            from asset_employees employees
            left join asset_reporting_managers managers on managers.id = employees.reporting_manager_id and managers.company_id = employees.company_id
            left join asset_employees legacy on legacy.id = employees.manager_employee_id and legacy.company_id = employees.company_id
            where employees.company_id = ? and lower(employees.work_email) = ?`).get(companyId, employeeEmail) as Record<string, string> | undefined;
          if (!existing && hrStatus === "Inactive") {
            results.push({ row: rowNumber, identifier: employeeEmail, action: "Skipped", message: "Inactive in HR and not in the app." });
            return;
          }
          // Offboarding and Inactive are only reached through the offboarding workflow, so devices are recovered first.
          const needsManager = requireContractorManager && employmentType === "Contractor" && !existing?.managerName;
          if (needsManager && !clean(row.supervisorName))
            throw new AssetManagementError("Enter a Supervisor Name for this contractor.");
          const status = !existing ? hrStatus : existing.status === "Offboarding" || existing.status === "Inactive" || hrStatus === "Inactive" ? existing.status : hrStatus;
          const statusNote = existing && status !== hrStatus
            ? hrStatus === "Inactive" ? ` HR shows ${clean(row.employeeStatus)}: start offboarding from the employee page to recover devices.` : ` Status stays ${existing.status}.`
            : "";
          const next: Record<string, string> = {
            fullName, jobTitle: clean(row.jobTitle) || existing?.jobTitle || "", employmentType, status,
            location: location || existing?.location || "", companyCode: clean(row.companyCode), workLocationCode: clean(row.workLocationCode),
            corpState: clean(row.corpState), corpCountry: clean(row.corpCountry),
          };
          // Compare the file with what the app holds so the preview lists every field that will change.
          const changes = existing ? employeeImportFields.filter(([key]) => (existing[key] || "") !== next[key])
            .map(([key, field]) => ({ field, before: existing[key] || "(blank)", after: next[key] || "(blank)" })) : [];
          const now = new Date().toISOString();
          const id = existing?.id || randomId("employee");
          if (existing && changes.length) {
            database.prepare(`update asset_employees set first_name = case when full_name = ? then first_name else ? end,
              last_name = case when full_name = ? then last_name else '' end, full_name = ?, job_title = nullif(?, ''),
              employment_type = ?, status = ?, location = nullif(?, ''), company_code = nullif(?, ''), work_location_code = nullif(?, ''),
              corp_state = nullif(?, ''), corp_country = nullif(?, ''), updated_by = ?, updated_at = ?, version = version + 1 where id = ? and company_id = ?`)
              .run(fullName, fullName, fullName, fullName, next.jobTitle, employmentType, status, next.location, next.companyCode, next.workLocationCode,
                next.corpState, next.corpCountry, actor.id, now, id, companyId);
            audit(actor, "employee_import_updated", "employee", id, null, { email: employeeEmail, changes });
          } else if (!existing) {
            database.prepare(`insert into asset_employees
              (id,company_id,employee_id,employment_type,first_name,last_name,full_name,work_email,job_title,location,status,company_code,work_location_code,corp_state,corp_country,created_by,updated_by,created_at,updated_at)
              values (?,?,?,?,?,'',?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, companyId, employeeEmail, employmentType, fullName, fullName, employeeEmail,
                next.jobTitle || null, next.location || null, status, next.companyCode || null, next.workLocationCode || null, next.corpState || null,
                next.corpCountry || null, actor.id, actor.id, now, now);
            audit(actor, "employee_imported", "employee", id, null, { fullName, email: employeeEmail, status, employmentType, location: next.location || null });
          }
          // Older records without an email cannot be matched; flag a likely duplicate by name.
          const sameName = !existing && database.prepare(`select 1 from asset_employees where company_id = ? and id != ? and lower(full_name) = lower(?)
            and coalesce(work_email,'') = ''`).get(companyId, id, fullName);
          if (clean(row.supervisorName)) supervisors.push({ id, name: clean(row.supervisorName), result: results.length, required: needsManager,
            currentId: existing?.reportingManagerId || "", currentName: existing?.managerName || "" });
          seen.set(employeeEmail, rowNumber);
          results.push({
            row: rowNumber,
            identifier: employeeEmail,
            action: !existing ? "Create" : changes.length ? "Update" : "Skipped",
            message: (!existing ? `New employee will be created${location ? ` at ${location}` : " without a location"}.`
              : changes.length ? `${changes.length} change${changes.length === 1 ? "" : "s"} to the existing employee.` : "No changes.")
              + statusNote + (sameName ? ` Check for a duplicate: ${fullName} already exists without an email.` : ""),
            warnings,
            changes,
          });
        } else {
          if (clean(row.id))
            throw new AssetManagementError("Asset imports cannot specify an asset ID. Identify the device by serial number or barcode.");
          if (selectedType && clean(row.assetType) && clean(row.assetType).toLowerCase() !== selectedType.toLowerCase())
            throw new AssetManagementError(`This row is not a ${selectedType}. Choose the matching device type.`);
          if (selectedType) row.assetType = selectedType;
          if (!serialNumber && !barcode)
            throw new AssetManagementError(
              "Manufacturer serial number or barcode is required.",
            );
          if (row.employeeEmail != null && typeof row.employeeEmail !== "string")
            throw new AssetManagementError("Enter a valid Employee Email.");
          const email = assignmentEmail;
          const requestedStatus = clean(row.status).toLowerCase();
          if (["decommissioned", "decommised", "decommissed", "disposed"].includes(requestedStatus))
            throw new AssetManagementError("Use the Decommission action in Assets. Use Retired to take a device out of service by spreadsheet.");
          const retiring = requestedStatus === "retired";
          if (retiring && !permissions.canDecommission)
            throw new AssetManagementError("Allocation permission is required to retire assets.");
          if (retiring && email) throw new AssetManagementError("Clear Employee Email to retire this device.");
          if (retiring) row.status = "Retired";
          if (email && !updateAssets && !permissions.canAllocate)
            throw new AssetManagementError("You do not have permission to assign assets. Clear Employee Email or ask an authorised user to import this row.");
          const recipient = email && !updateAssets ? findEmployeeForAssetImport(database, companyId, email) : null;
          if (recipient?.error) throw new AssetManagementError(recipient.error);
          const employee = recipient?.employee;
          const { bySerial, byBarcode, ambiguous } = findAssetForImport(database, companyId, serialNumber, barcode);
          if (ambiguous) throw new AssetManagementError("This serial number or barcode matches multiple assets. Correct the duplicate identifiers in Assets before importing.");
          if (bySerial && byBarcode && bySerial.id !== byBarcode.id)
            throw new AssetManagementError(
              "Serial number and barcode belong to different existing assets.",
            );
          const existing = bySerial || byBarcode;
          if (updateAssets) {
            if (!existing) throw new AssetManagementError("This serial number or barcode was not found in Assets.");
            if ((serialNumber && !bySerial) || (barcode && !byBarcode))
              throw new AssetManagementError("The serial number and barcode must both match the same existing asset when both are supplied.");
            const firstRow = importedAssetIds.get(existing.id);
            if (firstRow !== undefined) throw new AssetManagementError(`Keep one update row per device. This device already appears on row ${firstRow}.`);
            importedAssetIds.set(existing.id, rowNumber);
            if (clean(row.assetType) && clean(row.assetType).toLowerCase() !== existing.assetType.toLowerCase())
              throw new AssetManagementError(`This device is registered as ${existing.assetType}. Choose the matching Asset Type.`);
            const plan = planAssetImportUpdate(database, companyId, existing.id, row, permissions.canAllocate);
            if (plan.error !== undefined) throw new AssetManagementError(plan.error);
            const hasChanges = Boolean(plan.changes.length || plan.assignment);
            if (!dryRun && (hasChanges || row.__assetRevision) && row.__assetRevision !== plan.revision)
              throw new AssetManagementError("This device changed after preview. Upload the spreadsheet again to review the latest details.");
            if (!dryRun && plan.changes.length) {
              if (!plan.apply(actor.id)) throw new AssetManagementError("This device changed after preview. Upload the spreadsheet again to review the latest details.");
              audit(actor, "asset_updated", "asset", existing.id, plan.previous, plan.patch, "Bulk spreadsheet update");
            }
            if (!dryRun && plan.assignment) assignAsset({ assetId: existing.id, employeeId: plan.assignment.id }, actor, { allowReserved: true });
            results.push({ row: rowNumber, identifier, action: hasChanges ? "Update" : "Skipped",
              message: plan.assignment ? `Assign existing device to ${plan.assignment.name} (${email}).` :
                hasChanges ? "Review the proposed device changes." : "No changes to the editable fields.",
              changes: plan.changes, assetRevision: plan.revision });
            return;
          }
          if (existing) {
            if (retiring) throw new AssetManagementError("Choose Update existing assets to retire an existing device.");
            if (!employee) throw new AssetManagementError("This serial or barcode already exists. Enter an Employee Email to assign it, or edit the device in Assets.");
            if (importedAssetIds.has(existing.id)) throw new AssetManagementError("Keep one assignment row per device. This device already appears in the spreadsheet.");
            importedAssetIds.set(existing.id, rowNumber);
            if ((serialNumber && !bySerial) || (barcode && !byBarcode))
              throw new AssetManagementError("The serial number and barcode must both match the same existing asset when both are supplied.");
            const assignment = checkAssetImportAssignment(database, companyId, existing, employee.id, clean(row.assetType), clean(row.status));
            if (assignment.error) throw new AssetManagementError(assignment.error);
            if (!assignment.alreadyAssigned) assignAsset({ assetId: existing.id, employeeId: employee.id }, actor, { allowReserved: true });
            results.push({ row: rowNumber, identifier, action: assignment.alreadyAssigned ? "Skipped" : "Update", message: assignment.alreadyAssigned
              ? `This device is already assigned to ${employee.name}.`
              : `Assign existing device to ${employee.name} (${email}).` });
            return;
          }
          for (const key of ["purchaseDate", "warrantyStartDate", "warrantyEndDate"]) {
            if (/^(na|n\/a)$/i.test(clean(row[key]))) row[key] = "";
          }
          const invalidChoice = validateAssetImportChoices(row, catalog!);
          if (invalidChoice) throw new AssetManagementError(invalidChoice);
          if (employee && !isAssetImportInStock(clean(row.status)))
            throw new AssetManagementError("Use Instock in the Status column to create and assign this device.");
          if (!permissions.canManageFinancials &&
            ["purchaseDate", "warrantyStartDate", "warrantyEndDate", "invoiceNumber", "purchasePrice", "purchaseCurrency", "vendor", "poNumber"].some(key => clean(row[key])))
            throw new AssetManagementError("Financial permissions are required to import purchase and warranty details.");
          let disks: unknown;
          if (clean(row.storageDisks)) {
            try { disks = JSON.parse(clean(row.storageDisks)); }
            catch { throw new AssetManagementError("Storage Disks must contain a JSON array."); }
          }
          const { id: assetId } = saveManagedAsset({ ...row, status: isAssetImportInStock(clean(row.status)) ? "Available" : row.status,
            storageDisks: disks, storageKnown: row.storageKnown === true || clean(row.storageKnown).toLowerCase() === "true" }, actor,
            undefined, clean(row.assetType) === "Laptop");
          if (employee) assignAsset({ assetId, employeeId: employee.id }, actor);
          importedAssetIds.set(assetId, rowNumber);
          results.push({
            row: rowNumber,
            identifier,
            action: "Create",
            message: employee ? `Create device and assign it to ${employee.name} (${email}).` : retiring
              ? "Create device with Retired status."
              : "New asset will be created.",
          });
        }
      } catch (error) {
        const raw = error instanceof Error ? error.message : "";
        const message = error instanceof AssetManagementError ? error.message : /unique/i.test(raw) ? raw : "Invalid row.";
        results.push({
          row: rowNumber,
          identifier: identifier || "—",
          action: "Error",
          message: /unique/i.test(message)
            ? "An identifier or email is already used by another record."
            : message,
        });
      }
    });

    // Supervisor Name becomes the reporting manager. Linked after every row is saved, so a supervisor later in the file still matches.
    for (const supervisor of supervisors) {
      const candidates = database.prepare(`select full_name as fullName, lower(work_email) as email, coalesce(department,'') as department, coalesce(location,'') as location
        from asset_employees where company_id = ? and id != ? and status != 'Inactive' and coalesce(work_email,'') != '' and lower(full_name) = lower(?)`)
        .all(companyId, supervisor.id, supervisor.name) as Array<{ fullName: string; email: string; department: string; location: string }>;
      const result = results[supervisor.result];
      if (candidates.length !== 1) {
        if (supervisor.required) {
          result.action = "Error";
          result.message = "This contractor’s Supervisor Name must match one employee with a work email.";
          continue;
        }
        result.message += ` Supervisor "${supervisor.name}" ${candidates.length ? "matches several employees" : "was not found as an employee with an email"}; reporting manager unchanged.`;
        continue;
      }
      const manager = candidates[0];
      let managerId = database.prepare("select id from asset_reporting_managers where company_id = ? and lower(email) = ?").pluck().get(companyId, manager.email) as string | undefined;
      managerId ||= insertReportingManager(actor, manager);
      if (supervisor.currentId === managerId) continue;
      database.prepare(`update asset_employees set reporting_manager_id = ?, manager_employee_id = null, updated_by = ?, updated_at = ?, version = version + 1
        where id = ? and company_id = ?`).run(managerId, actor.id, new Date().toISOString(), supervisor.id, companyId);
      audit(actor, "employee_import_manager_linked", "employee", supervisor.id, null, { reportingManagerId: managerId, supervisor: manager.fullName });
      if (result.action === "Create") { result.message += ` Reporting manager: ${manager.fullName}.`; continue; }
      // Same person previously linked the older way: the link is upgraded silently, nothing to confirm.
      if (supervisor.currentName.toLowerCase() === manager.fullName.toLowerCase()) continue;
      // Excel wins over a manager set by hand; the preview shows the switch so it can be confirmed.
      result.changes = [...(result.changes || []), { field: "Reporting manager", before: supervisor.currentName || "(blank)", after: manager.fullName }];
      if (result.action === "Skipped") { result.action = "Update"; result.message = result.message.replace(/^No changes\./, ""); }
      result.message = `${result.changes.length} change${result.changes.length === 1 ? "" : "s"} to the existing employee.${result.message.replace(/^\d+ changes? to the existing employee\./, "")}`;
    }
    // People at this file's locations who are missing from it: listed for review only, never changed.
    if (kind === "employees" && fileLocations.size) {
      const emails = new Set(rows.map((raw) => clean((raw as Record<string, unknown>)?.email).toLowerCase()).filter(Boolean));
      const locations = [...fileLocations];
      notInFile = (database.prepare(`select full_name as name, coalesce(work_email,'') as email, location from asset_employees
        where company_id = ? and status in ('Active','On Leave') and location in (${locations.map(() => "?").join(",")}) order by lower(full_name)`)
        .all(companyId, ...locations) as Array<{ name: string; email: string; location: string }>).filter((person) => !emails.has(person.email.toLowerCase()));
    }
    if (dryRun || results.some((result) => result.action === "Error"))
      throw new ImportRollback(results);
    return results;
  });

  let results: ImportResult[];
  try {
    results = kind === "assets" ? run.immediate() : run();
  } catch (error) {
    if (error instanceof ImportRollback) results = error.results;
    else throw error;
  }
  return {
    results,
    create: results.filter((result) => result.action === "Create").length,
    update: results.filter((result) => result.action === "Update").length,
    skipped: results.filter((result) => result.action === "Skipped").length,
    errors: results.filter((result) => result.action === "Error").length,
    notInFile,
    imported:
      dryRun || results.some((result) => result.action === "Error")
        ? 0
        : results.filter(
            (result) =>
              result.action === "Create" || result.action === "Update",
          ).length,
  };
}

function resolveReportingManager(input: Record<string, unknown>, actor: SessionUser, employeeId: string, department: string, location: string) {
  const database = getDb();
  const companyId = requireCompany(actor);
  let reportingManagerReference = clean(input.reportingManagerId);
  // The picker also offers employees ("employee:<id>"); a chosen employee becomes a reporting manager by their email.
  if (reportingManagerReference.startsWith("employee:")) {
    const person = database.prepare(`select id, full_name as fullName, lower(work_email) as email, coalesce(department,'') as department, coalesce(location,'') as location
      from asset_employees where id = ? and company_id = ? and coalesce(work_email,'') != '' and status in ('Active','On Leave')`)
      .get(reportingManagerReference.slice("employee:".length), companyId) as { id: string; fullName: string; email: string; department: string; location: string } | undefined;
    if (!person) throw new AssetManagementError("Choose an active employee with a work email as the reporting manager.");
    if (person.id === employeeId) throw new AssetManagementError("An employee cannot report to themselves.");
    reportingManagerReference = (database.prepare("select id from asset_reporting_managers where company_id = ? and lower(email) = ?").pluck().get(companyId, person.email) as string | undefined)
      || insertReportingManager(actor, person);
  }
  const newManagerName = clean(input.newReportingManagerName);
  const newManagerEmail = clean(input.newReportingManagerEmail).toLowerCase();
  if (newManagerName || newManagerEmail) {
    if (reportingManagerReference) throw new AssetManagementError("Choose an existing manager or add a new one, not both.");
    if (!newManagerName || newManagerName.length > 120 || newManagerEmail.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(newManagerEmail))
      throw new AssetManagementError("Enter the manager’s name and a valid work email.");
    // Managers can lead people in any department (HR supervisors are imported without one).
    const matched = database.prepare("select id from asset_reporting_managers where company_id = ? and email = ? collate nocase").get(companyId, newManagerEmail) as { id: string } | undefined;
    // Employees imported from HR have no department; their new manager is stored without one, like imported supervisors.
    reportingManagerReference = matched?.id || (department
      ? saveReportingManager({ fullName: newManagerName, email: newManagerEmail, department, location }, actor).id
      : insertReportingManager(actor, { fullName: newManagerName, email: newManagerEmail, department: "", location }));
  }
  return reportingManagerReference;
}

// ponytail: managers from HR data (import supervisors, or a new manager for an employee without a department) skip the
// Administration rules (valid department, 4 per department). Upgrade path: add Department to the HR file and use saveReportingManager.
function insertReportingManager(actor: SessionUser, manager: { fullName: string; email: string; department: string; location: string }) {
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError("Only administrators and IT managers can manage reporting managers.");
  const id = randomId("reporting_manager");
  const stamp = new Date().toISOString();
  getDb().prepare(`insert into asset_reporting_managers (id,company_id,department,location,full_name,email,created_by,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?)`).run(id, requireCompany(actor), manager.department, manager.location, manager.fullName, manager.email.toLowerCase(), actor.id, stamp, stamp);
  audit(actor, "reporting_manager_created", "reporting_manager", id, null, { fullName: manager.fullName, email: manager.email.toLowerCase() });
  return id;
}

export function saveReportingManager(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError(
      "Only administrators and IT managers can manage reporting managers.",
    );
  const requestedId = clean(input.id);
  if (requestedId) {
    const database = getDb();
    const existing = database.prepare("select * from asset_reporting_managers where id = ? and company_id = ?").get(requestedId, companyId) as Record<string, unknown> | undefined;
    if (!existing) throw new AssetManagementNotFoundError("Reporting manager not found.");
    const fullName = clean(input.fullName), email = clean(input.email).toLowerCase();
    if (!fullName || fullName.length > 120 || email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))
      throw new AssetManagementError("Enter the manager's name and a valid work email.");
    const expectedVersion = Number(input.expectedVersion);
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) throw new AssetManagementError("The reporting manager version is required when editing.");
    return database.transaction(() => {
      if (database.prepare("select 1 from asset_reporting_managers where company_id = ? and email = ? collate nocase and id != ?").get(companyId, email, requestedId))
        throw new AssetManagementError("A reporting manager with this email already exists.");
      const updated = database.prepare("update asset_reporting_managers set full_name = ?, email = ?, updated_at = ?, version = version + 1 where id = ? and company_id = ? and version = ?")
        .run(fullName, email, new Date().toISOString(), requestedId, companyId, expectedVersion);
      if (!updated.changes) throw new AssetManagementConflictError({ id: requestedId });
      audit(actor, "reporting_manager_updated", "reporting_manager", requestedId, existing, { fullName, email });
      return { id: requestedId, version: expectedVersion + 1 };
    })();
  }
  const department = clean(input.department);
  const location = clean(input.location);
  const fullName = clean(input.fullName);
  const email = clean(input.email).toLowerCase();
  if (!department || !location || !fullName || !/^\S+@\S+\.\S+$/.test(email))
    throw new AssetManagementError(
      "Department, location, name and a valid email are required.",
    );
  const database = getDb();
  if (
    !database
      .prepare(
        "select 1 from company_reference_items where company_id = ? and type = 'department' and name = ? collate nocase",
      )
      .get(companyId, department)
  )
    throw new AssetManagementError("Choose a valid department.");
  if (
    !database
      .prepare(
        "select 1 from company_reference_items where company_id = ? and type = 'location' and name = ? collate nocase",
      )
      .get(companyId, location)
  )
    throw new AssetManagementError("Choose a valid location.");
  const count = database
    .prepare(
      "select count(*) as count from asset_reporting_managers where company_id = ? and department = ? collate nocase",
    )
    .get(companyId, department) as { count: number };
  if (count.count >= 4)
    throw new AssetManagementError("Each department can have up to four reporting managers.");
  const id = randomId("reporting_manager");
  const now = new Date().toISOString();
  database
    .prepare(
      `insert into asset_reporting_managers
    (id, company_id, department, location, full_name, email, created_by, created_at, updated_at)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      companyId,
      department,
      location,
      fullName,
      email,
      actor.id,
      now,
      now,
    );
  audit(actor, "reporting_manager_created", "reporting_manager", id, null, {
    department,
    location,
    fullName,
    email,
  });
  return { id };
}

export function deleteReportingManager(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError(
      "Only administrators and IT managers can manage reporting managers.",
    );
  const id = clean(input.id);
  const database = getDb();
  const manager = database
    .prepare(
      "select * from asset_reporting_managers where id = ? and company_id = ?",
    )
    .get(id, companyId) as Record<string, unknown> | undefined;
  if (!manager)
    throw new AssetManagementNotFoundError("Reporting manager not found.");
  const expectedVersion = Number(input.expectedVersion);
  if (!Number.isInteger(expectedVersion) || Number(manager.version) !== expectedVersion)
    throw new AssetManagementConflictError({ id, version: manager.version });
  if (
    database
      .prepare(
        "select 1 from asset_employees where company_id = ? and reporting_manager_id = ? limit 1",
      )
      .get(companyId, id)
  )
    throw new AssetManagementError("Reassign this manager’s employees before removing them.");
  const deleted = database
    .prepare(
      "delete from asset_reporting_managers where id = ? and company_id = ? and version = ?",
    )
    .run(id, companyId, expectedVersion);
  if (!deleted.changes) throw new AssetManagementConflictError({ id });
  audit(
    actor,
    "reporting_manager_deleted",
    "reporting_manager",
    id,
    manager,
    null,
  );
  return { id };
}

export function saveCourier(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError(
      "Only administrators and IT managers can manage couriers.",
    );
  const name = clean(input.name);
  const location = clean(input.location);
  const trackingUrlTemplate = clean(input.trackingUrlTemplate);
  if (!name || !location || !trackingUrlTemplate.includes("{trackingId}"))
    throw new AssetManagementError(
      "Courier name, location and a tracking URL containing {trackingId} are required.",
    );
  let trackingUrl: URL;
  try {
    trackingUrl = new URL(
      trackingUrlTemplate.replace("{trackingId}", "TEST-TRACKING-ID"),
    );
  } catch {
    throw new AssetManagementError("Enter a valid HTTPS tracking URL.");
  }
  if (trackingUrl.protocol !== "https:" || trackingUrl.username || trackingUrl.password)
    throw new AssetManagementError("Enter a valid HTTPS tracking URL.");
  const database = getDb();
  if (
    !database
      .prepare(
        "select 1 from company_reference_items where company_id = ? and type = 'location' and lower(name) = lower(?)",
      )
      .get(companyId, location)
  )
    throw new AssetManagementError("Choose a valid organisation location.");
  if (
    database
      .prepare(
        "select 1 from asset_couriers where company_id = ? and lower(location) = lower(?) and lower(name) = lower(?)",
      )
      .get(companyId, location, name)
  )
    throw new AssetManagementError("This courier already exists for that location.");
  const id = randomId("courier");
  const now = new Date().toISOString();
  database
    .prepare(
      `insert into asset_couriers
      (id, company_id, name, location, tracking_url_template, created_by, created_at, updated_at)
      values (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, companyId, name, location, trackingUrlTemplate, actor.id, now, now);
  audit(actor, "courier_created", "courier", id, null, {
    name,
    location,
    trackingUrlTemplate,
  });
  return { id, name, location, trackingUrlTemplate };
}

export function deleteCourier(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError(
      "Only administrators and IT managers can manage couriers.",
    );
  const id = clean(input.id);
  const database = getDb();
  const courier = database
    .prepare("select * from asset_couriers where id = ? and company_id = ?")
    .get(id, companyId) as Record<string, unknown> | undefined;
  if (!courier) throw new AssetManagementNotFoundError("Courier not found.");
  const expectedVersion = Number(input.expectedVersion);
  if (!Number.isInteger(expectedVersion) || Number(courier.version) !== expectedVersion)
    throw new AssetManagementConflictError({ id, version: courier.version });
  const deleted = database
    .prepare("delete from asset_couriers where id = ? and company_id = ? and version = ?")
    .run(id, companyId, expectedVersion);
  if (!deleted.changes) throw new AssetManagementConflictError({ id });
  audit(actor, "courier_deleted", "courier", id, courier, null);
  return { id };
}

type DispatchNotification = {
  id: string;
  status: string;
  employeeName: string;
  employeeNumber: string;
  employeeEmail: string;
  sourceLocation: string;
  shippingAddress: string;
  managerName: string;
  managerEmail: string;
  dispatchTeamEmail: string;
  requestedBy: string;
  courierName: string;
  trackingId: string;
  trackingUrl: string;
  dispatchedAt: string;
  devices: Array<{
    allocationId: string;
    assetId: string;
    assetTag: string;
    assetType: string;
    brand: string;
    model: string;
    processor: string;
    ram: string;
    ssd: string;
  }>;
};

function dispatchNotification(
  dispatchId: string,
  actor: SessionUser,
): DispatchNotification {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  const database = getDb();
  const dispatch = database
    .prepare(
      `select dispatches.id, employees.full_name as employeeName,
        dispatches.status, employees.employee_id as employeeNumber,
        coalesce(employees.work_email, '') as employeeEmail,
        dispatches.source_location as sourceLocation, dispatches.shipping_address as shippingAddress,
        dispatches.reporting_manager_name as managerName, dispatches.reporting_manager_email as managerEmail,
        dispatches.dispatch_team_email as dispatchTeamEmail,
        trim(coalesce(users.first_name,'') || ' ' || coalesce(users.last_name,'')) as requestedBy,
        coalesce(dispatches.courier_name,'') as courierName, coalesce(dispatches.tracking_id,'') as trackingId,
        coalesce(dispatches.tracking_url,'') as trackingUrl, coalesce(dispatches.dispatched_at,'') as dispatchedAt
      from asset_dispatches dispatches
      join asset_employees employees on employees.id = dispatches.employee_id and employees.company_id = dispatches.company_id
      left join users on users.id=dispatches.created_by
      where dispatches.id = ? and dispatches.company_id = ?`,
    )
    .get(dispatchId, companyId) as Omit<DispatchNotification, "devices"> | undefined;
  if (!dispatch) throw new AssetManagementNotFoundError("Dispatch not found.");
  const devices = database
    .prepare(
      `select items.allocation_id as allocationId, items.asset_id as assetId,
        assets.name as assetTag, assets.type as assetType,
        coalesce(assets.brand, '') as brand, coalesce(assets.model, '') as model,
        coalesce(assets.processor, '') as processor, coalesce(assets.ram, '') as ram,
        coalesce(assets.ssd, '') as ssd
      from asset_dispatch_items items
      join assets on assets.id = items.asset_id and assets.company_id = items.company_id
      where items.dispatch_id = ? and items.company_id = ? order by lower(assets.name)`,
    )
    .all(dispatchId, companyId) as DispatchNotification["devices"];
  return { ...dispatch, devices };
}

function dispatchManager(database: ReturnType<typeof getDb>, actor: SessionUser, input: Record<string, unknown>, employeeId: string) {
  const companyId = requireCompany(actor);
  const employee = database.prepare("select coalesce(department,'') as department, coalesce(location,'') as location from asset_employees where id = ? and company_id = ?").get(employeeId, companyId) as { department: string; location: string } | undefined;
  if (!employee) throw new AssetManagementError("Choose an employee from this organisation.");
  const managerId = resolveReportingManager(input, actor, employeeId, employee.department, employee.location);
  const manager = database.prepare(`select id,full_name as fullName,email from asset_reporting_managers
    where id=? and company_id=?`).get(managerId, companyId) as { id: string; fullName: string; email: string } | undefined;
  if (!manager?.email) throw new AssetManagementError("Choose a reporting manager with an email address.");
  return manager;
}

function dispatchAssetIds(input: Record<string, unknown>) {
  return Array.isArray(input.assetIds) ? [...new Set(input.assetIds.map(clean).filter(Boolean))] : [];
}

function addDispatchDevices(database: ReturnType<typeof getDb>, companyId: string, dispatchId: string,
  employeeId: string, location: string, assetIds: string[], actorId: string, now: string) {
  const eligible = database.prepare(`select a.health, active.id as allocationId from assets a
    left join asset_allocations active on active.company_id=a.company_id and active.asset_id=a.id and active.returned_at is null
    where a.company_id=? and a.id=? and lower(a.location)=lower(?) and
      ((a.status='Available' and active.id is null) or
       (a.status='Assigned' and active.employee_id=? and not exists
        (select 1 from asset_dispatch_items item where item.company_id=a.company_id and item.allocation_id=active.id)))`);
  for (const assetId of assetIds) {
    const asset = eligible.get(companyId, assetId, location, employeeId) as {health:string; allocationId:string|null} | undefined;
    if (!asset) throw new AssetManagementError("Choose an in-stock device or an unshipped device assigned to this employee at the source location.");
    if (blocksAssignment(asset.health || "")) throw new AssetManagementError("This device needs repair before assignment.");
    const allocationId = asset.allocationId ?? randomId("allocation");
    if (!asset.allocationId) {
      database.prepare(`insert into asset_allocations
        (id,company_id,employee_id,asset_id,assigned_at,condition_at_assignment,handover_notes,assigned_by,created_at,updated_at)
        values (?,?,?,?,?,?,?,?,?,?)`).run(allocationId,companyId,employeeId,assetId,now.slice(0,10),asset.health,
          `Allocated for dispatch request ${dispatchId}`,actorId,now,now);
      database.prepare("update assets set updated_by=? where id=? and company_id=?").run(actorId,assetId,companyId);
    }
    database.prepare(`insert into asset_dispatch_items (dispatch_id,company_id,allocation_id,asset_id,reused_assignment)
      values (?,?,?,?,?)`).run(dispatchId,companyId,allocationId,assetId,asset.allocationId ? 1 : 0);
  }
}

export function createDispatchRequest(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError("You do not have permission to dispatch assets.");
  const employeeId = clean(input.employeeId);
  const sourceLocation = clean(input.sourceLocation);
  const shippingAddress = clean(input.shippingAddress);
  const dispatchTeamEmail = clean(input.dispatchTeamEmail).toLowerCase();
  const assetIds = dispatchAssetIds(input);
  if (!employeeId || !sourceLocation || !shippingAddress || !dispatchTeamEmail || !assetIds.length)
    throw new AssetManagementError("Employee, source location, shipping address, reporting manager, dispatch team email and at least one device are required.");
  if (shippingAddress.length > 1000) throw new AssetManagementError("Shipping address must be 1000 characters or fewer.");
  if (!/^\S+@\S+\.\S+$/.test(dispatchTeamEmail)) throw new AssetManagementError("Enter a valid dispatch team email address.");
  const database = getDb();
  const employee = database
    .prepare(
      `select id,full_name as fullName,coalesce(work_email,'') as workEmail,status
       from asset_employees where id=? and company_id=?`,
    )
    .get(employeeId, companyId) as
    | { id: string; fullName: string; status: string; workEmail: string }
    | undefined;
  if (!employee || employee.status !== "Active")
    throw new AssetManagementError("Only an active employee can receive a dispatch.");
  if (!database.prepare("select 1 from company_reference_items where company_id=? and type='location' and lower(name)=lower(?)").get(companyId, sourceLocation))
    throw new AssetManagementError("Choose a valid organisation location.");
  const dispatchId = randomId("dispatch");
  const now = new Date().toISOString();
  return database.transaction(() => {
    const manager = dispatchManager(database, actor, input, employeeId);
    database.prepare(`insert into asset_dispatches
      (id,company_id,employee_id,status,source_location,shipping_address,reporting_manager_id,reporting_manager_name,
       reporting_manager_email,dispatch_team_email,requested_at,request_notification_status,courier_id,courier_name,
       tracking_id,tracking_url,dispatched_at,notification_status,created_by,updated_by,created_at,updated_at)
      values (?,?,?,'pending',?,?,?,?,?,?,?,'pending','','','','','', 'pending',?,?,?,?)`)
      .run(dispatchId,companyId,employeeId,sourceLocation,shippingAddress,manager.id,manager.fullName,manager.email,
        dispatchTeamEmail,now,actor.id,actor.id,now,now);
    addDispatchDevices(database, companyId, dispatchId, employeeId, sourceLocation, assetIds, actor.id, now);
    audit(actor,"dispatch_requested","dispatch",dispatchId,null,{employeeId,sourceLocation,shippingAddress,managerId: manager.id,dispatchTeamEmail,assetIds});
    return { id: dispatchId, version: 1 };
  })();
}

export function updateDispatchRequest(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate) throw new AssetManagementError("You do not have permission to dispatch assets.");
  const id=clean(input.id), shippingAddress=clean(input.shippingAddress);
  const dispatchTeamEmail=clean(input.dispatchTeamEmail).toLowerCase(), assetIds=dispatchAssetIds(input);
  const expectedVersion=Number(input.expectedVersion);
  if (!id || !shippingAddress || !assetIds.length || !/^\S+@\S+\.\S+$/.test(dispatchTeamEmail))
    throw new AssetManagementError("Shipping address, reporting manager, dispatch team email and at least one device are required.");
  if (shippingAddress.length > 1000) throw new AssetManagementError("Shipping address must be 1000 characters or fewer.");
  const database=getDb();
  const dispatch=database.prepare("select * from asset_dispatches where id=? and company_id=?").get(id,companyId) as Record<string,unknown>|undefined;
  if (!dispatch) throw new AssetManagementNotFoundError("Dispatch request not found.");
  if (dispatch.status!=="pending") throw new AssetManagementError("Only pending dispatch requests can be edited.");
  if (!Number.isInteger(expectedVersion) || Number(dispatch.version)!==expectedVersion) throw new AssetManagementConflictError({id,version:dispatch.version});
  const now=new Date().toISOString();
  const current=database.prepare(`select items.asset_id as assetId,items.allocation_id as allocationId, items.reused_assignment as reusedAssignment from asset_dispatch_items items
    where items.dispatch_id=? and items.company_id=?`).all(id,companyId) as Array<{assetId:string;allocationId:string;reusedAssignment:number}>;
  const keep=new Set(assetIds), existing=new Set(current.map((item)=>item.assetId));
  const additions = assetIds.filter(assetId => !existing.has(assetId));
  return database.transaction(()=>{
    const manager = dispatchManager(database, actor, input, String(dispatch.employee_id));
    for (const item of current.filter((item)=>!keep.has(item.assetId))) {
      if (!item.reusedAssignment) {
        const returned = database.prepare(`update asset_allocations set returned_at=?,condition_at_return=condition_at_assignment,
          return_notes='Removed from pending dispatch request',returned_location=?,received_by=?,resulting_status='Available',updated_at=?
          where id=? and company_id=? and returned_at is null`).run(now.slice(0,10),dispatch.source_location,actor.id,now,item.allocationId,companyId);
        if (returned.changes) database.prepare("update assets set status='Available',owner=null,updated_by=?,updated_at=? where id=? and company_id=?")
          .run(actor.id,now,item.assetId,companyId);
      }
      database.prepare("delete from asset_dispatch_items where dispatch_id=? and allocation_id=? and company_id=?").run(id,item.allocationId,companyId);
    }
    addDispatchDevices(database, companyId, id, String(dispatch.employee_id), String(dispatch.source_location), additions, actor.id, now);
    const changed=database.prepare(`update asset_dispatches set shipping_address=?,reporting_manager_id=?,reporting_manager_name=?,reporting_manager_email=?,
      dispatch_team_email=?,request_notification_status='pending',request_notification_attempted_at=null,request_notification_sent_at=null,
      request_notification_error=null,updated_by=?,updated_at=?,version=version+1 where id=? and company_id=? and status='pending' and version=?`)
      .run(shippingAddress,manager.id,manager.fullName,manager.email,dispatchTeamEmail,actor.id,now,id,companyId,expectedVersion);
    if (!changed.changes) throw new AssetManagementConflictError({id});
    audit(actor,"dispatch_request_updated","dispatch",id,dispatch,{shippingAddress,managerId: manager.id,dispatchTeamEmail,assetIds});
    return {id,version:expectedVersion+1};
  })();
}

export function completeDispatch(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId=requireCompany(actor);
  if (!assetPermissions(actor).canAllocate) throw new AssetManagementError("You do not have permission to dispatch assets.");
  const id=clean(input.id),courierId=clean(input.courierId),trackingId=clean(input.trackingId),dispatchedAt=clean(input.dispatchedAt);
  const expectedVersion=Number(input.expectedVersion);
  if (!id || !courierId || !trackingId || !validDate(dispatchedAt)) throw new AssetManagementError("Courier, tracking ID and a valid dispatch date are required.");
  if (trackingId.length>200) throw new AssetManagementError("Tracking ID must be 200 characters or fewer.");
  const database=getDb();
  const dispatch=database.prepare("select * from asset_dispatches where id=? and company_id=?").get(id,companyId) as Record<string,unknown>|undefined;
  if (!dispatch) throw new AssetManagementNotFoundError("Dispatch request not found.");
  if (dispatch.status!=="pending") throw new AssetManagementError("This dispatch request has already been completed.");
  if (!Number.isInteger(expectedVersion) || Number(dispatch.version)!==expectedVersion) throw new AssetManagementConflictError({id,version:dispatch.version});
  const courier=database.prepare(`select id,name,tracking_url_template as trackingUrlTemplate from asset_couriers
    where id=? and company_id=? and lower(location)=lower(?)`).get(courierId,companyId,dispatch.source_location) as {id:string;name:string;trackingUrlTemplate:string}|undefined;
  if (!courier) throw new AssetManagementError("Choose a courier for the source location.");
  const trackingUrl=courier.trackingUrlTemplate.replace("{trackingId}",encodeURIComponent(trackingId));
  const items=database.prepare(`select items.allocation_id as allocationId,assets.name as assetTag,employees.work_email as email,
    allocations.employee_id as employeeId, allocations.returned_at as returnedAt,
    (exists(select 1 from asset_handover_items h where h.company_id=items.company_id and h.allocation_id=items.allocation_id) or
     exists(select 1 from asset_handovers h where h.company_id=items.company_id and h.allocation_id=items.allocation_id)) as hasHandover
    from asset_dispatch_items items join asset_allocations allocations on allocations.id=items.allocation_id
    join assets on assets.id=items.asset_id join asset_employees employees on employees.id=allocations.employee_id
    where items.dispatch_id=? and items.company_id=? `).all(id,companyId) as Array<{allocationId:string;assetTag:string;email:string|null;employeeId:string;returnedAt:string|null;hasHandover:number}>;
  if (items.some(item => item.returnedAt)) throw new AssetManagementError("Remove returned devices from the pending request before completing dispatch.");
  if (!items.length) throw new AssetManagementError("A dispatch requires at least one active device allocation.");
  if (!items[0].email) throw new AssetManagementError("The employee must have a work email before the dispatch can be completed.");
  const now=new Date().toISOString();
  return database.transaction(()=>{
    const changed=database.prepare(`update asset_dispatches set status='dispatched',courier_id=?,courier_name=?,tracking_id=?,tracking_url=?,dispatched_at=?,
      notification_status='pending',notification_attempted_at=null,notification_sent_at=null,notification_error=null,updated_by=?,updated_at=?,version=version+1
      where id=? and company_id=? and status='pending' and version=?`).run(courier.id,courier.name,trackingId,trackingUrl,dispatchedAt,actor.id,now,id,companyId,expectedVersion);
    if (!changed.changes) throw new AssetManagementConflictError({id});
    audit(actor,"dispatch_completed","dispatch",id,dispatch,{courierId:courier.id,trackingId,trackingUrl,dispatchedAt});
    // The caller issues one grouped handover for these allocations in the same transaction.
    return {id,version:expectedVersion+1,employeeId:items[0].employeeId,allocationIds:items.filter(item => !item.hasHandover).map((item)=>item.allocationId),
      location:String(dispatch.source_location),notes:`Dispatched by ${courier.name}, tracking ${trackingId}.`};
  })();
}

export async function notifyDispatchRequest(dispatchId: string, actor: SessionUser, draftOnly = false) {
  migrateAssetManagementSchema();
  const companyId=requireCompany(actor);
  if (!assetPermissions(actor).canAllocate) throw new AssetManagementError("You do not have permission to send dispatch emails.");
  const dispatch=dispatchNotification(dispatchId,actor);
  if (!dispatch.dispatchTeamEmail || !dispatch.managerEmail) throw new AssetManagementError("Dispatch team and reporting manager email addresses are required.");
  const message = {
    companyId: requireCompany(actor),to:dispatch.dispatchTeamEmail,cc:[dispatch.managerEmail],employeeName:dispatch.employeeName,
    employeeId:dispatch.employeeNumber,employeeEmail:dispatch.employeeEmail,sourceLocation:dispatch.sourceLocation,
    shippingAddress:dispatch.shippingAddress,managerName:dispatch.managerName,managerEmail:dispatch.managerEmail,
    requestedBy:dispatch.requestedBy||actor.email,devices:dispatch.devices};
  if (draftOnly) return { emailDrafts: [await sendDispatchRequestEmail(message, true)] };
  const attemptedAt=new Date().toISOString();
  try {
    await sendDispatchRequestEmail(message);
    getDb().prepare(`update asset_dispatches set request_notification_status='sent',request_notification_attempted_at=?,
      request_notification_sent_at=?,request_notification_error=null,updated_by=?,updated_at=? where id=? and company_id=?`)
      .run(attemptedAt,attemptedAt,actor.id,attemptedAt,dispatchId,companyId);
    audit(actor,"dispatch_request_email_sent","dispatch",dispatchId,null,{attemptedAt}); return { emailSent: true };
  } catch {
    getDb().prepare(`update asset_dispatches set request_notification_status='failed',request_notification_attempted_at=?,
      request_notification_error='Email could not be sent.',updated_by=?,updated_at=? where id=? and company_id=?`)
      .run(attemptedAt,actor.id,attemptedAt,dispatchId,companyId);
    audit(actor,"dispatch_request_email_failed","dispatch",dispatchId,null,{attemptedAt}); return { emailSent: false };
  }
}

export async function notifyDispatch(dispatchId: string, actor: SessionUser, draftOnly = false) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError("You do not have permission to send dispatch emails.");
  const dispatch = dispatchNotification(dispatchId, actor);
  if (dispatch.status!=="dispatched") throw new AssetManagementError("Complete the dispatch before sending shipment details.");
  if (!dispatch.employeeEmail || !dispatch.managerEmail || !dispatch.dispatchTeamEmail)
    throw new AssetManagementError(
      "The employee and reporting manager must both have work email addresses.",
    );
  const message = {
    companyId: requireCompany(actor),
    to: dispatch.employeeEmail,
    cc: [dispatch.managerEmail, dispatch.dispatchTeamEmail].filter(Boolean),
    employeeName: dispatch.employeeName,
    courierName: dispatch.courierName,
    trackingId: dispatch.trackingId,
    trackingUrl: dispatch.trackingUrl,
    dispatchedAt: dispatch.dispatchedAt,
    shippingAddress: dispatch.shippingAddress,
    devices: dispatch.devices,
  };
  if (draftOnly) return { emailDrafts: [await sendDispatchEmail(message, true)] };
  const attemptedAt = new Date().toISOString();
  try {
    await sendDispatchEmail(message);
    getDb()
      .prepare(
        `update asset_dispatches set notification_status='sent', notification_attempted_at=?,
        notification_sent_at=?, notification_error=null, updated_by=?, updated_at=?
        where id=? and company_id=?`,
      )
      .run(attemptedAt, attemptedAt, actor.id, attemptedAt, dispatchId, companyId);
    audit(actor, "dispatch_email_sent", "dispatch", dispatchId, null, { attemptedAt });
    return { emailSent: true };
  } catch {
    getDb()
      .prepare(
        `update asset_dispatches set notification_status='failed', notification_attempted_at=?,
        notification_error='Email could not be sent.', updated_by=?, updated_at=?
        where id=? and company_id=?`,
      )
      .run(attemptedAt, actor.id, attemptedAt, dispatchId, companyId);
    audit(actor, "dispatch_email_failed", "dispatch", dispatchId, null, { attemptedAt });
    return { emailSent: false };
  }
}

export function getDispatchPackingSlip(dispatchId: string, actor: SessionUser) {
  const dispatch = dispatchNotification(dispatchId, actor);
  if (dispatch.status !== "dispatched") throw new AssetManagementError("Complete the dispatch before printing its packing slip.");
  return {
    id: dispatch.id,
    employeeName: dispatch.employeeName,
    employeeLocation: dispatch.sourceLocation,
    courierName: dispatch.courierName,
    trackingId: dispatch.trackingId,
    trackingUrl: dispatch.trackingUrl,
    dispatchedAt: dispatch.dispatchedAt,
    devices: dispatch.devices,
  };
}

export function saveReferenceItem(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError(
      "Only administrators and IT managers can manage reference data.",
    );
  const type = clean(input.type);
  const name = clean(input.name);
  if (!["department", "brand", "model", "location", "vendor", "vendor_employee", "asset_owner"].includes(type))
    throw new AssetManagementError("Choose a valid reference type.");
  const modelId = type === "model" ? clean(input.modelId) : "";
  if (type === "model" && !modelId) {
    const error = modelNameError(typeof input.name === "string" ? input.name : "");
    if (error) throw new AssetManagementError(error);
  }
  if (!name && !modelId) throw new AssetManagementError("Name is required.");
  const database = getDb();
  let parentName = type === "model"
    ? clean(input.brand)
    : type === "vendor_employee"
      ? clean(input.country)
      : "";
  const category = type === "model"
    ? assetModelCategories.find(value => value === input.category)
    : undefined;
  if (type === "model" && input.category !== undefined && input.category !== "" && !category)
    throw new AssetManagementError("Choose a valid model category.");
  if (modelId) {
    return database.transaction(() => {
      const previous = database.prepare(`select ${modelCategorySql} as category from company_reference_items
        where id=? and company_id=? and type='model'`).get(modelId, companyId) as { category: string | null } | undefined;
      if (!previous) throw new AssetManagementNotFoundError("Asset model not found.");
      if ((previous.category || "") !== input.previousCategory)
        throw new AssetManagementError("This model category changed. Refresh the catalogue and try again.", 409);
      database.prepare("update company_reference_items set model_category=?, model_device_type=?, version=version+1 where id=? and company_id=?")
        .run(...modelCategoryColumns(category ?? null), modelId, companyId);
      audit(actor, "reference_updated", type, modelId, previous, { category: category ?? null });
      return { id: modelId };
    }).immediate();
  }
  const modelCategory = type === "model"
    ? category ?? (input.category === undefined ? inferAssetModelCategory(name, parentName) : null)
    : null;
  const vendorCompany = type === "vendor" ? clean(input.company) : "";
  const vendorGstDetails = type === "vendor" ? clean(input.gstDetails) : "";
  const vendorLocation = type === "vendor" ? clean(input.location) : "";
  const vendorContactNumber = type === "vendor" ? clean(input.contactNumber) : "";
  if (name.length > 100) throw new AssetManagementError("Name must be 100 characters or fewer.");
  if (type === "vendor" && (!vendorCompany || !vendorGstDetails || !vendorLocation || !vendorContactNumber))
    throw new AssetManagementError("Company, GST details, location and contact number are required for a vendor.");
  if (vendorCompany.length > 150)
    throw new AssetManagementError("Vendor company must be 150 characters or fewer.");
  if (vendorGstDetails.length > 100)
    throw new AssetManagementError("GST details must be 100 characters or fewer.");
  if (vendorContactNumber.length > 50)
    throw new AssetManagementError("Vendor contact number must be 50 characters or fewer.");
  if (type === "model" && !parentName)
    throw new AssetManagementError("Choose a brand for this model.");
  if (type === "vendor_employee") {
    if (!parentName) throw new AssetManagementError("Choose a country for this vendor employee.");
    const country = listTaxonomy(actor).locationHierarchy
      .find((item) => item.country.toLowerCase() === parentName.toLowerCase())?.country;
    if (!country) throw new AssetManagementError("Choose a country used by your saved locations.");
    parentName = country;
  }
  if (
    type !== "model" && database
      .prepare(
        "select 1 from company_reference_items where company_id = ? and type = ? and lower(name) = lower(?)",
      )
      .get(companyId, type, name)
  ) {
    throw new AssetManagementError(`This ${type} already exists.`);
  }
  const details = type === "location" ? returnLocationDetails(input) : null;
  const save = database.transaction(() => {
  if (type === "model") {
    const brand = database.prepare(
      "select name from company_reference_items where company_id = ? and type = 'brand' and lower(name) = lower(?)",
    ).get(companyId, parentName) as { name: string } | undefined;
    if (!brand) throw new AssetManagementError("Choose a valid asset brand.");
    parentName = brand.name;
    const duplicate = database.prepare(`select 1 from company_reference_items where company_id = ? and type = 'model'
      and lower(trim(coalesce(parent_name, ''))) = lower(trim(?)) and lower(trim(name)) = lower(trim(?))`).get(companyId, parentName, name);
    if (duplicate) throw new AssetManagementError("That model already exists for this brand.", 409);
  }
  const id = randomId("reference");
  database
    .prepare(
      `insert into company_reference_items
      (id, company_id, type, name, parent_name, vendor_company, vendor_gst_details, vendor_location, vendor_contact_number, created_by, created_at, model_category, model_device_type)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      companyId,
      type,
      name,
      parentName || null,
      vendorCompany || null,
      vendorGstDetails || null,
      vendorLocation || null,
      vendorContactNumber || null,
      actor.id,
      new Date().toISOString(),
      ...modelCategoryColumns(modelCategory),
    );
  if (details) storeReturnLocation(companyId, name, details);
  audit(actor, "reference_created", type, id, null, {
    type,
    name,
    ...(type === "model" ? { category: modelCategory } : {}),
    ...(details || {}),
    brand: parentName || null,
    company: vendorCompany || null,
    gstDetails: vendorGstDetails || null,
    location: vendorLocation || null,
    contactNumber: vendorContactNumber || null,
  });
  return {
    id,
    type,
    name,
    ...(type === "model" ? { category: modelCategory } : {}),
    ...(details || {}),
    brand: parentName || null,
    company: vendorCompany || null,
    gstDetails: vendorGstDetails || null,
    location: vendorLocation || null,
    contactNumber: vendorContactNumber || null,
  };
  });
  return type === "model" ? save.immediate() : save();
}

export function deleteReferenceItem(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError(
      "Only administrators and IT managers can manage reference data.",
    );
  const type = clean(input.type);
  const name = clean(input.name);
  if (
    !["department", "brand", "model", "location", "vendor", "vendor_employee", "asset_owner"].includes(type) ||
    !name
  )
    throw new AssetManagementError("Choose a valid reference item.");
  const database = getDb();
  if (type === "model" && input.brand != null && typeof input.brand !== "string")
    throw new AssetManagementError("Choose a valid asset brand.");
  if (type === "asset_owner" && database.prepare("select 1 from assets where company_id=? and asset_owner=? collate nocase limit 1").get(companyId, name))
    throw new AssetManagementError("This asset owner is in use and cannot be removed.");
  if (
    type === "brand" &&
    database
      .prepare(
        "select 1 from company_reference_items where company_id = ? and type = 'model' and lower(trim(parent_name)) = lower(trim(?)) limit 1",
      )
      .get(companyId, name)
  ) {
    throw new AssetManagementError("Delete this brand’s models first.");
  }
  const remove = database.transaction(() => {
  const modelId = type === "model" ? clean(input.modelId) : "";
  const rows = (type === "model"
    ? database.prepare(`select id, type, name from company_reference_items
        where company_id = ? and type = 'model' and lower(trim(name)) = lower(trim(?))
          and (? = '' or id = ?)
          and (? = 0 or lower(trim(coalesce(parent_name, ''))) = lower(trim(?))) limit 2`)
        .all(companyId, name, modelId, modelId, typeof input.brand === "string" ? 1 : 0, typeof input.brand === "string" ? input.brand : "")
    : database.prepare("select id, type, name from company_reference_items where company_id = ? and type = ? and lower(name) = lower(?) limit 1")
        .all(companyId, type, name)
  ) as { id: string; type: string; name: string }[];
  if (rows.length > 1) throw new AssetManagementError("Choose the brand for the model you want to remove.");
  const [existing] = rows;
  if (!existing) throw new AssetManagementError("Reference item not found.");
  if (type === "model" && assetModelIsReferenced(database, companyId, existing.id))
    throw new AssetManagementError("This asset model is in use and cannot be removed.", 409);
  if (
    type === "vendor_employee" &&
    database
      .prepare(
        "select 1 from asset_employees where company_id = ? and vendor_employee = ? collate nocase limit 1",
      )
      .get(companyId, name)
  )
    throw new AssetManagementError("This vendor employee is assigned to an employee and cannot be removed.");
  database
    .prepare(
      "delete from company_reference_items where id = ? and company_id = ?",
    )
    .run(existing.id, companyId);
  audit(actor, "reference_deleted", type, existing.id, existing, null);
  return { id: existing.id };
  });
  return type === "model" ? remove.immediate() : remove();
}

export function assignAsset(
  input: Record<string, unknown>,
  actor: SessionUser,
  { allowReserved = false }: { allowReserved?: boolean } = {},
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError("You do not have permission to assign assets.");
  const employeeId = clean(input.employeeId);
  const assetId = clean(input.assetId);
  const database = getDb();
  return database.transaction(() => {
    const employee = database
      .prepare(
        "select id, full_name as fullName, coalesce(work_email,'') as email, status from asset_employees where id = ? and company_id = ?",
      )
      .get(employeeId, companyId) as
      | { id: string; fullName: string; email: string; status: string }
      | undefined;
    const asset = database
      .prepare(
        "select id, name, status, health from assets where id = ? and company_id = ?",
      )
      .get(assetId, companyId) as
      | { id: string; name: string; status: string; health: string }
      | undefined;
    if (!employee || employee.status !== "Active")
      throw new AssetManagementError("Only an active employee can receive an asset.");
    const reserved = allowReserved && asset?.status === "Reserved";
    if (!asset || (asset.status !== "Available" && !reserved))
      throw new AssetManagementError("Only an available asset can be assigned.");
    const assignedCondition = clean(input.conditionAtAssignment) || asset.health;
    if (assignedCondition && (!assetConditions.has(assignedCondition as AssetCondition) || blocksAssignment(assignedCondition)))
      throw new AssetManagementError("Choose a condition suitable for assignment.");
    if (blocksAssignment(asset.health || "")) throw new AssetManagementError("This device needs repair before assignment.");
    const id = randomId("allocation");
    const now = new Date().toISOString();
    const assignedAt = clean(input.assignedAt) || now.slice(0, 10);
    const expectedReturnAt = clean(input.expectedReturnAt);
    if (expectedReturnAt && expectedReturnAt.slice(0, 10) < assignedAt.slice(0, 10))
      throw new AssetManagementError("Expected return date cannot be before the assignment date.");
    // The allocation trigger requires Available. Release the reservation within the assignment transaction.
    if (reserved) database.prepare("update assets set status = 'Available' where id = ? and company_id = ?").run(assetId, companyId);
    database
      .prepare(
        `insert into asset_allocations
      (id,company_id,employee_id,asset_id,assigned_at,expected_return_at,condition_at_assignment,accessories_issued,handover_notes,assigned_by,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        companyId,
        employeeId,
        assetId,
        assignedAt,
        expectedReturnAt || null,
        assignedCondition,
        clean(input.accessoriesIssued) || null,
        clean(input.handoverNotes) || null,
        actor.id,
        now,
        now,
      );
    database
      .prepare(
        "update assets set status = 'Assigned', owner = ?, health = ?, updated_by = ?, updated_at = ?, version = version + 1 where id = ? and company_id = ?",
      )
      .run(employee.fullName, assignedCondition, actor.id, now, assetId, companyId);
    audit(actor, "asset_assigned", "allocation", id, null, {
      assetId,
      assetTag: asset.name,
      employeeId,
      employeeName: employee.fullName,
      condition: assignedCondition,
    });
    // The caller groups allocations into one handover (src/lib/operations/handovers.ts).
    return { id, employeeId, assetTag: asset.name };
  })();
}

export async function notifyReportingManager(
  employeeId: string,
  event: "onboarding" | "assignment",
  assetTag: string,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  const employee = getDb()
    .prepare(
      `select employees.full_name as employeeName, employees.employee_id as employeeNumber,
      coalesce(managers.full_name, legacy_managers.full_name) as managerName,
      coalesce(managers.email, legacy_managers.work_email) as managerEmail
    from asset_employees employees
    left join asset_reporting_managers managers on managers.id = employees.reporting_manager_id and managers.company_id = employees.company_id
    left join asset_employees legacy_managers on legacy_managers.id = employees.manager_employee_id and legacy_managers.company_id = employees.company_id
    where employees.id = ? and employees.company_id = ?`,
    )
    .get(employeeId, companyId) as Record<string, string> | undefined;
  if (!employee?.managerEmail) return false;
  try {
    await sendManagerLifecycleEmail({
      companyId: requireCompany(actor),
      to: employee.managerEmail,
      managerName: employee.managerName,
      employeeName: employee.employeeName,
      employeeId: employee.employeeNumber,
      event,
      assetTag,
    });
    return true;
  } catch {
    return false;
  }
}

export function returnAsset(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canAllocate)
    throw new AssetManagementError("You do not have permission to return assets.");
  const allocationId = clean(input.allocationId);
  const returnedLocation = clean(input.returnedLocation);
  const database = getDb();
  return database.transaction(() => {
    const allocation = database
      .prepare(
        "select * from asset_allocations where id = ? and company_id = ? and returned_at is null",
      )
      .get(allocationId, companyId) as Record<string, unknown> | undefined;
    if (!allocation) throw new AssetManagementError("Active allocation not found.");
    const device = database.prepare("select health from assets where id=? and company_id=?")
      .get(allocation.asset_id, companyId) as { health: string } | undefined;
    const condition = clean(input.conditionAtReturn) || device?.health || clean(allocation.condition_at_assignment);
    if (!assetConditions.has(condition as AssetCondition))
      throw new AssetManagementError("Choose a valid return condition.");
    const resultingStatus = clean(input.resultingStatus) || (blocksAssignment(condition) ? "In Repair" : "Available");
    if (resultingStatus === "Available" && blocksAssignment(condition))
      throw new AssetManagementError("This device cannot be returned to available stock. Choose In Repair or Lost.");
    if (!["Available", "In Repair", "Lost"].includes(resultingStatus))
      throw new AssetManagementError("Choose a valid resulting status.");
    if (["Available", "In Repair"].includes(resultingStatus) && !returnedLocation)
      throw new AssetManagementError("Choose the inventory location receiving this device.");
    const now = new Date().toISOString();
    const returnedAt = clean(input.returnedAt) || now.slice(0, 10);
    if (returnedAt < String(allocation.assigned_at))
      throw new AssetManagementError("Return date cannot be before the assignment date.");
    database
      .prepare(
        `update asset_allocations set returned_at=?,condition_at_return=?,return_notes=?,returned_location=?,received_by=?,resulting_status=?,updated_at=? where id=? and company_id=?`,
      )
      .run(
        returnedAt,
        condition,
        clean(input.returnNotes) || null,
        returnedLocation || null,
        actor.id,
        resultingStatus,
        now,
        allocationId,
        companyId,
      );
    database
      .prepare(
        "update assets set status=?,health=?,owner=null,location=coalesce(?,location),updated_by=?,updated_at=? where id=? and company_id=?",
      )
      .run(
        resultingStatus,
        condition,
        returnedLocation || null,
        actor.id,
        now,
        allocation.asset_id,
        companyId,
      );
    audit(actor, "asset_returned", "allocation", allocationId, allocation, {
      resultingStatus,
      condition,
      returnedLocation,
    });
    return { id: allocationId, resultingStatus, condition };
  })();
}

export function decommissionAsset(
  input: Record<string, unknown>,
  actor: SessionUser,
) {
  migrateAssetManagementSchema();
  const companyId = requireCompany(actor);
  if (!assetPermissions(actor).canDecommission)
    throw new AssetManagementError("You do not have permission to decommission assets.");
  const assetId = clean(input.assetId);
  const decommissionedAt = clean(input.decommissionedAt);
  const reason = clean(input.reason);
  const details = clean(input.details);
  const outcome = clean(input.outcome);
  const recipientEmployeeId = clean(input.recipientEmployeeId);
  const suppliedRecipientName = clean(input.recipientName);
  const disposalMethod = clean(input.disposalMethod) || outcome;
  const disposalCurrency = (clean(input.disposalCurrency) || "AUD").toUpperCase();
  const disposalValue = clean(input.disposalValue);
  if (disposalValue && !assetPermissions(actor).canManageFinancials)
    throw new AssetManagementError("Financial permission is required to record disposal value.");
  if (!/^[A-Z]{3}$/.test(disposalCurrency)) throw new AssetManagementError("Disposal currency must be a three-letter ISO code.");
  const disposalValueMinor = disposalValue ? priceMinor(disposalValue) : null;
  if (!validDate(decommissionedAt))
    throw new AssetManagementError("Choose a valid decommission date.");
  if (!decommissionReasons.has(reason))
    throw new AssetManagementError("Choose a valid decommission reason.");
  if (!details) throw new AssetManagementError("Issue details are required.");
  if (!decommissionOutcomes.has(outcome))
    throw new AssetManagementError("Choose a valid final outcome.");
  const database = getDb();
  return database.transaction(() => {
    const asset = database
      .prepare(
        "select id, name, status, purchase_date as purchaseDate from assets where id = ? and company_id = ?",
      )
      .get(assetId, companyId) as
      | {
          id: string;
          name: string;
          status: string;
          purchaseDate: string | null;
        }
      | undefined;
    if (!asset) throw new AssetManagementNotFoundError("Asset not found.");
    if (["Decommissioned", "Disposed"].includes(asset.status))
      throw new AssetManagementError("This asset is already in a terminal state.");
    if (database.prepare("select 1 from asset_decommissions where company_id = ? and asset_id = ?").get(companyId, assetId))
      throw new AssetManagementError("This asset already has a decommission record.");
    if (
      database
        .prepare(
          "select 1 from asset_allocations where company_id = ? and asset_id = ? and returned_at is null",
        )
        .get(companyId, assetId)
    )
      throw new AssetManagementError(
        "Return the active assignment before decommissioning this asset.",
      );
    const latestReturn = database
      .prepare(
        "select max(returned_at) as returnedAt from asset_allocations where company_id = ? and asset_id = ?",
      )
      .get(companyId, assetId) as { returnedAt: string | null };
    if (asset.purchaseDate && decommissionedAt < asset.purchaseDate)
      throw new AssetManagementError("Decommission date cannot be before the invoice date.");
    if (latestReturn.returnedAt && decommissionedAt < latestReturn.returnedAt)
      throw new AssetManagementError(
        "Decommission date cannot be before the latest return date.",
      );
    let recipientName = suppliedRecipientName;
    if (recipientEmployeeId) {
      const recipient = database
        .prepare(
          "select full_name as fullName from asset_employees where id = ? and company_id = ?",
        )
        .get(recipientEmployeeId, companyId) as
        | { fullName: string }
        | undefined;
      if (!recipient)
        throw new AssetManagementError("Choose an employee from this organisation.");
      recipientName = recipient.fullName;
    }
    if (recipientOutcomes.has(outcome) && !recipientName)
      throw new AssetManagementError(
        "Choose an employee or enter the recipient name for this outcome.",
      );
    if (!recipientOutcomes.has(outcome)) recipientName = "";
    const id = randomId("decommission");
    const now = new Date().toISOString();
    database
      .prepare(
        `insert into asset_decommissions
      (id,company_id,asset_id,decommissioned_at,reason,details,outcome,recipient_employee_id,recipient_name,disposal_method,disposal_value_minor,disposal_currency,created_by,created_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        companyId,
        assetId,
        decommissionedAt,
        reason,
        details,
        outcome,
        recipientEmployeeId || null,
        recipientName || null,
        disposalMethod,
        disposalValueMinor,
        disposalValueMinor == null ? null : disposalCurrency,
        actor.id,
        now,
      );
    database
      .prepare(
        "update assets set status='Decommissioned',owner=null,updated_by=?,updated_at=? where id=? and company_id=?",
      )
      .run(actor.id, now, assetId, companyId);
    audit(
      actor,
      "asset_decommissioned",
      "asset",
      assetId,
      { status: asset.status },
      {
        status: "Decommissioned",
        decommissionedAt,
        reason,
        details,
        outcome,
        recipientEmployeeId: recipientEmployeeId || null,
        recipientName: recipientName || null,
        disposalMethod,
        disposalValueMinor,
        disposalCurrency: disposalValueMinor == null ? null : disposalCurrency,
      },
      details,
    );
    return { id, assetId };
  })();
}
