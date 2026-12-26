import "server-only";

import type Database from "better-sqlite3";
import { repairsReportingView } from "@/core/database/migrations/repair-currency";

function ensureColumn(database: Database.Database, table: string, column: string, sql: string) {
  const columns = database.prepare(`pragma table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) database.exec(sql);
}

export function migrateFinancialSchema(database: Database.Database) {
  for (const [table, column, sql] of [
    ["assets", "invoice_number", "alter table assets add column invoice_number text"],
    ["assets", "cost_centre_code", "alter table assets add column cost_centre_code text"],
    ["assets", "warranty_start_date", "alter table assets add column warranty_start_date text"],
    ["assets", "warranty_cost_minor", "alter table assets add column warranty_cost_minor integer check(warranty_cost_minor >= 0)"],
    ["assets", "expected_lifecycle_months", "alter table assets add column expected_lifecycle_months integer check(expected_lifecycle_months > 0)"],
    ["assets", "expected_replacement_date", "alter table assets add column expected_replacement_date text"],
    ["assets", "replacement_cost_minor", "alter table assets add column replacement_cost_minor integer check(replacement_cost_minor >= 0)"],
    ["assets", "residual_value_minor", "alter table assets add column residual_value_minor integer check(residual_value_minor >= 0)"],
    ["assets", "estimated_current_value_minor", "alter table assets add column estimated_current_value_minor integer check(estimated_current_value_minor >= 0)"],
    ["asset_decommissions", "disposal_method", "alter table asset_decommissions add column disposal_method text"],
    ["asset_decommissions", "disposal_value_minor", "alter table asset_decommissions add column disposal_value_minor integer check(disposal_value_minor >= 0)"],
    ["asset_decommissions", "disposal_currency", "alter table asset_decommissions add column disposal_currency text"],
  ] as const) ensureColumn(database, table, column, sql);

  database.exec(`
    create table if not exists asset_cost_centres (
      id text primary key,
      company_id text not null,
      code text not null,
      name text not null,
      active integer not null default 1 check(active in (0,1)),
      created_by text not null,
      created_at text not null,
      updated_at text not null,
      version integer not null default 1,
      unique(company_id, code)
    );

    create table if not exists asset_purchases (
      id text primary key,
      company_id text not null,
      vendor_reference_id text,
      vendor_name text,
      purchase_order_number text,
      invoice_number text,
      cost_centre_id text,
      purchase_date text not null,
      currency text not null check(length(currency) = 3),
      status text not null default 'received' check(status in ('ordered','received','cancelled')),
      created_by text not null,
      created_at text not null,
      updated_by text not null,
      updated_at text not null,
      version integer not null default 1,
      foreign key(vendor_reference_id) references company_reference_items(id),
      foreign key(cost_centre_id) references asset_cost_centres(id)
    );
    create index if not exists idx_asset_purchases_scope on asset_purchases(company_id, purchase_date, vendor_name);

    create table if not exists asset_purchase_items (
      id text primary key,
      company_id text not null,
      purchase_id text not null,
      asset_id text not null,
      description text,
      amount_minor integer not null check(amount_minor >= 0),
      created_at text not null,
      unique(company_id, purchase_id, asset_id),
      foreign key(purchase_id) references asset_purchases(id),
      foreign key(asset_id) references assets(id)
    );
    create index if not exists idx_asset_purchase_items_asset on asset_purchase_items(company_id, asset_id);

    create table if not exists asset_warranties (
      id text primary key,
      company_id text not null,
      asset_id text not null,
      vendor_name text,
      warranty_start_date text,
      warranty_expiry_date text,
      cost_minor integer not null default 0 check(cost_minor >= 0),
      currency text not null default 'AUD' check(length(currency) = 3),
      created_by text not null,
      created_at text not null,
      foreign key(asset_id) references assets(id)
    );
    create index if not exists idx_asset_warranties_asset on asset_warranties(company_id, asset_id);

    create table if not exists asset_financial_events (
      id text primary key,
      company_id text not null,
      asset_id text not null,
      event_type text not null check(event_type in ('maintenance','support','adjustment','repair_quote','actual_saving','avoided_future_cost')),
      classification text not null check(classification in ('actual','calculated','estimated','forecast')),
      event_date text not null,
      amount_minor integer not null check(amount_minor >= 0),
      currency text not null check(length(currency) = 3),
      vendor_name text,
      reference_number text,
      notes text,
      created_by text not null,
      created_at text not null,
      foreign key(asset_id) references assets(id)
    );
    create index if not exists idx_asset_financial_events_scope on asset_financial_events(company_id, event_date, event_type);
    create trigger if not exists asset_financial_events_no_update before update on asset_financial_events
      begin select raise(abort, 'Financial events are immutable; create a correcting event'); end;
    create trigger if not exists asset_financial_events_no_delete before delete on asset_financial_events
      begin select raise(abort, 'Financial events are immutable; create a correcting event'); end;

    create table if not exists asset_lifecycle_events (
      id text primary key,
      company_id text not null,
      asset_id text not null,
      from_status text,
      to_status text not null,
      occurred_at text not null,
      actor_user_id text,
      reason text,
      created_at text not null,
      foreign key(asset_id) references assets(id)
    );
    create index if not exists idx_asset_lifecycle_events_asset on asset_lifecycle_events(company_id, asset_id, occurred_at);
    create trigger if not exists asset_lifecycle_events_no_update before update on asset_lifecycle_events
      begin select raise(abort, 'Lifecycle history is immutable'); end;
    create trigger if not exists asset_lifecycle_events_no_delete before delete on asset_lifecycle_events
      begin select raise(abort, 'Lifecycle history is immutable'); end;
    create trigger if not exists asset_lifecycle_created after insert on assets
      begin
        insert into asset_lifecycle_events(id,company_id,asset_id,from_status,to_status,occurred_at,actor_user_id,reason,created_at)
        values('lifecycle_' || lower(hex(randomblob(16))),new.company_id,new.id,null,new.status,new.created_at,new.created_by,'Asset created',new.created_at);
      end;
    create trigger if not exists asset_lifecycle_status_changed after update of status on assets
      when old.status != new.status
      begin
        insert into asset_lifecycle_events(id,company_id,asset_id,from_status,to_status,occurred_at,actor_user_id,reason,created_at)
        values('lifecycle_' || lower(hex(randomblob(16))),new.company_id,new.id,old.status,new.status,new.updated_at,new.updated_by,'Status changed',new.updated_at);
      end;

    create table if not exists asset_financial_rules (
      company_id text primary key,
      repair_replace_ratio_bps integer not null default 5000 check(repair_replace_ratio_bps between 1 and 10000),
      minimum_replacement_age_months integer not null default 36 check(minimum_replacement_age_months > 0),
      unused_asset_days integer not null default 30 check(unused_asset_days >= 0),
      replacement_warning_months integer not null default 12 check(replacement_warning_months >= 0),
      updated_by text,
      updated_at text not null
    );

    create view if not exists reporting_dim_asset as
      select id as asset_id, company_id, name as asset_tag, type as category, coalesce(brand,'') as manufacturer,
        coalesce(model,'') as model, status, coalesce(location,'') as location,
        coalesce(purchase_currency,'AUD') as currency
      from assets;
    create view if not exists reporting_dim_vendor as
      select id as vendor_id, company_id, name as vendor_name, coalesce(vendor_company,'') as company_name,
        coalesce(vendor_location,'') as location
      from company_reference_items where type='vendor';
    create view if not exists reporting_fact_purchases as
      select items.id as purchase_item_id, items.company_id, items.asset_id, purchases.id as purchase_id,
        purchases.purchase_date, purchases.vendor_name, purchases.currency, items.amount_minor
      from asset_purchase_items items join asset_purchases purchases
        on purchases.id=items.purchase_id and purchases.company_id=items.company_id;
    ${repairsReportingView}
    create view if not exists reporting_fact_assignments as
      select id as assignment_id, company_id, asset_id, employee_id, assigned_at, returned_at
      from asset_allocations;
    create view if not exists reporting_fact_financial_events as
      select id as financial_event_id, company_id, asset_id, event_type, classification, event_date,
        amount_minor, currency, vendor_name
      from asset_financial_events;

    insert or ignore into asset_purchases
      (id,company_id,vendor_reference_id,vendor_name,purchase_order_number,invoice_number,cost_centre_id,purchase_date,currency,status,created_by,created_at,updated_by,updated_at)
    select 'purchase_legacy_' || assets.id, assets.company_id,
      (select refs.id from company_reference_items refs where refs.company_id=assets.company_id and refs.type='vendor' and lower(refs.name)=lower(assets.vendor) limit 1),
      assets.vendor, assets.po_number, assets.invoice_number,
      (select centres.id from asset_cost_centres centres where centres.company_id=assets.company_id and lower(centres.code)=lower(assets.cost_centre_code) limit 1),
      assets.purchase_date, coalesce(assets.purchase_currency,'AUD'),'received',coalesce(assets.created_by,''),assets.created_at,
      coalesce(assets.updated_by,assets.created_by,''),assets.updated_at
    from assets where assets.purchase_date is not null and assets.purchase_date != '';
    insert or ignore into asset_purchase_items(id,company_id,purchase_id,asset_id,description,amount_minor,created_at)
      select 'purchase_item_legacy_' || assets.id,assets.company_id,'purchase_legacy_' || assets.id,assets.id,assets.name,
        assets.purchase_price_minor,assets.created_at
      from assets where assets.purchase_price_minor is not null and assets.purchase_date is not null and assets.purchase_date != '';
    insert or ignore into asset_warranties
      (id,company_id,asset_id,vendor_name,warranty_start_date,warranty_expiry_date,cost_minor,currency,created_by,created_at)
      select 'warranty_legacy_' || id,company_id,id,vendor,warranty_start_date,warranty_end_date,
        coalesce(warranty_cost_minor,0),coalesce(purchase_currency,'AUD'),coalesce(created_by,''),created_at
      from assets where warranty_end_date is not null and warranty_end_date != '';
    insert or ignore into asset_lifecycle_events
      (id,company_id,asset_id,from_status,to_status,occurred_at,actor_user_id,reason,created_at)
      select 'lifecycle_initial_' || id,company_id,id,null,status,created_at,created_by,'Imported current state',created_at from assets;
  `);

  for (const table of ["asset_cost_centres", "asset_purchases", "asset_purchase_items", "asset_warranties", "asset_financial_events", "asset_lifecycle_events"]) {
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
