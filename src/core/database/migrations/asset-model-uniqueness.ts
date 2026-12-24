import type Database from "better-sqlite3";

const legacyUnique = /,\s*unique\s*\(\s*company_id\s*,\s*type\s*,\s*name\s*\)/i;
const referenceIndexes = `
  create unique index if not exists idx_reference_non_model_name
    on company_reference_items(company_id, type, name) where type <> 'model';
  create unique index if not exists idx_reference_model_brand_name
    on company_reference_items(company_id, lower(trim(coalesce(parent_name, ''))), lower(trim(name))) where type = 'model';
`;
export const modelCollisionMessage = "Existing same-brand asset model duplicates must be reconciled before applying the model uniqueness constraint.";

export function hasAssetModelDuplicates(db: Database.Database) {
  const columns = db.pragma("table_info(company_reference_items)") as { name: string }[];
  if (!columns.length) return false;
  const brand = columns.some(column => column.name === "parent_name") ? "lower(trim(coalesce(parent_name, '')))" : "''";
  return Boolean(db.prepare(`select 1 from company_reference_items where type = 'model'
    group by company_id, ${brand}, lower(trim(name)) having count(*) > 1 limit 1`).get());
}

export function migrateAssetModelUniqueness(db: Database.Database) {
  const foreignKeys = db.pragma("foreign_keys", { simple: true });
  const legacyAlterTable = db.pragma("legacy_alter_table", { simple: true });
  db.pragma("foreign_keys = OFF");
  db.pragma("legacy_alter_table = ON");
  try {
    db.transaction(() => {
      const { sql } = db.prepare("select sql from sqlite_master where name='company_reference_items'").get() as { sql: string };
      if (!sql.includes("'asset_owner'") || legacyUnique.test(sql)) {
        // Rebuild in place so financial foreign keys still target the same table.
        const objects = db.prepare(`select sql from sqlite_master where tbl_name='company_reference_items'
          and type in ('index','trigger') and sql is not null`).all() as { sql: string }[];
        const columns = (db.pragma("table_info(company_reference_items)") as { name: string }[])
          .map(({ name }) => '"' + name.replaceAll('"', '""') + '"').join(",");
        const table = sql
          .replace(/CREATE TABLE(?: IF NOT EXISTS)?\s+["`]?company_reference_items["`]?/i, "CREATE TABLE company_reference_items_new")
          .replace(legacyUnique, "");
        db.exec(table.includes("'asset_owner'") ? table : table.replace("'vendor_employee'", "'vendor_employee','asset_owner'"));
        db.exec(`insert into company_reference_items_new (${columns}) select ${columns} from company_reference_items;
          drop table company_reference_items;
          alter table company_reference_items_new rename to company_reference_items;`);
        for (const object of objects) db.exec(object.sql);
        if ((db.pragma("foreign_key_check") as unknown[]).length)
          throw new Error("Reference migration would break a foreign key.");
      }
      db.exec(referenceIndexes);
    }).immediate();
  } catch (error) {
    if (error instanceof Error && error.message.includes("idx_reference_model_brand_name"))
      throw new Error(modelCollisionMessage, { cause: error });
    throw error;
  } finally {
    db.pragma(`legacy_alter_table = ${legacyAlterTable ? "ON" : "OFF"}`);
    db.pragma(`foreign_keys = ${foreignKeys ? "ON" : "OFF"}`);
  }
}
