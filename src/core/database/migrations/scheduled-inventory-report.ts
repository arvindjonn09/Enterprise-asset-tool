import type Database from "better-sqlite3";
import { migrateLocationHierarchy } from "./location-hierarchy";

export function migrateScheduledInventoryReport(db: Database.Database) {
  migrateLocationHierarchy(db);
  db.exec(`
    create table if not exists scheduled_inventory_reports (
      company_id text primary key references companies(id) on delete cascade,
      revision integer not null,
      delivery_json text not null,
      report_json text not null,
      updated_at text not null
    );
    create table if not exists scheduled_inventory_deliveries (
      company_id text not null references scheduled_inventory_reports(company_id) on delete cascade,
      slot text not null,
      recipient_email text not null,
      status text not null,
      attempted_at text not null,
      primary key (company_id, slot, recipient_email)
    );
    create index if not exists idx_scheduled_inventory_delivery_latest
      on scheduled_inventory_deliveries(company_id, attempted_at desc);
  `);
}
