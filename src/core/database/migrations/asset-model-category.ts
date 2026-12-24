import type Database from "better-sqlite3";
import { catalogueModelKey, indexAssetModelUsage } from "../../../lib/assets/asset-model-catalogue.ts";
import { inferAssetModelCategory, peripheralModelTypes } from "../../../lib/assets/asset-model-name.ts";

const peripherals = new Set<string>(peripheralModelTypes);

export function migrateAssetModelCategory(db: Database.Database) {
  db.transaction(() => {
    const columns = db.pragma("table_info(company_reference_items)") as { name: string }[];
    if (columns.some(column => column.name === "model_category")) {
      addSpecificModelType(db, columns);
      return;
    }
    db.exec(`alter table company_reference_items add column model_category text
      check (model_category in ('Laptop', 'Desktop', 'Monitor', 'Server', 'Peripheral'))`);
    const companies = db.prepare("select distinct company_id from company_reference_items where type='model'").pluck().all() as string[];
    const models = db.prepare(`select id, name, coalesce(parent_name, '') as brand
      from company_reference_items where company_id=? and type='model'`);
    const update = db.prepare("update company_reference_items set model_category=? where company_id=? and id=?");
    for (const companyId of companies) {
      const usage = indexAssetModelUsage(db, companyId);
      for (const model of models.all(companyId) as { id: string; name: string; brand: string }[]) {
        const reference = usage.get(catalogueModelKey(model.brand, model.name));
        const categories = reference && new Set([...reference.types].map(type => peripherals.has(type) ? "Peripheral" : type));
        const [assetCategory] = categories ?? [];
        const category = reference
          ? (categories?.size === 1 && ["Laptop", "Desktop", "Monitor", "Server", "Peripheral"].includes(assetCategory) ? assetCategory : null)
          : inferAssetModelCategory(model.name, model.brand);
        if (category) update.run(category, companyId, model.id);
      }
    }
    addSpecificModelType(db, columns);
  }).immediate();
}

function addSpecificModelType(db: Database.Database, columns: { name: string }[]) {
  if (!columns.some(column => column.name === "model_device_type")) {
    db.exec(`alter table company_reference_items add column model_device_type text
      check (model_device_type in (${peripheralModelTypes.map(type => `'${type}'`).join(", ")}))`);
  }
  // Older builds update only model_category. Clear the detail when they change it away from Peripheral.
  db.exec(`create trigger if not exists clear_legacy_model_device_type
    after update of model_category on company_reference_items
    when new.model_category is not 'Peripheral' and new.model_device_type is not null
    begin
      update company_reference_items set model_device_type=null where id=new.id and company_id=new.company_id;
    end`);
}
