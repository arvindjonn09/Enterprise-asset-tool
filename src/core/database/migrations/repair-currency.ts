import type Database from "better-sqlite3";

// A repair with no stored currency predates the field, or has had no cost saved yet:
// it reads as its asset's purchase currency, then AUD. Those rows are never rewritten.
// ponytail: editing the asset's purchase currency relabels such rows, closed repairs included. Upgrade path: snapshot the currency when a repair opens.
export const repairCurrencySql = (repairs: string) =>
  `coalesce(${repairs}.currency,(select nullif(purchase_currency,'') from assets where assets.id=${repairs}.asset_id and assets.company_id=${repairs}.company_id),'AUD')`;

export const repairsReportingView = `create view if not exists reporting_fact_repairs as
      select id as repair_id, company_id, asset_id, opened_at, resolved_at, status, vendor, cost_minor,
        ${repairCurrencySql("asset_repairs")} as currency
      from asset_repairs;`;

// Additive migration: adds the column and republishes the reporting view with it.
export function migrateRepairCurrency(db: Database.Database) {
  if (db.prepare("select 1 from pragma_table_info('asset_repairs') where name = 'currency'").get()) return;
  db.transaction(() => db.exec(`alter table asset_repairs add column currency text;
    drop view if exists reporting_fact_repairs;
    ${repairsReportingView}`))();
}
