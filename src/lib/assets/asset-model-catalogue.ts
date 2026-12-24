import type Database from "better-sqlite3";
import { displayAssetModel, peripheralModelTypes, type AssetModelCategory, type AssetModelEntry } from "./asset-model-name.ts";

// Keep the general category readable by older builds and store the specific type separately.
export const modelCategorySql = "case when model_category='Peripheral' then coalesce(model_device_type, model_category) else model_category end";

export function modelCategoryColumns(category: AssetModelCategory | null) {
  const deviceType = peripheralModelTypes.find(type => type === category);
  return [deviceType ? "Peripheral" : category, deviceType ?? null] as const;
}

export const normalizeCatalogueText = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

export function catalogueModelKey(brand: string, name: string) {
  const normalizedBrand = normalizeCatalogueText(brand);
  const model = displayAssetModel(normalizeCatalogueText(name), normalizedBrand);
  return JSON.stringify([normalizedBrand, model]);
}

function assetKeys(brand: string, name: string) {
  const normalizedBrand = normalizeCatalogueText(brand);
  const normalizedName = normalizeCatalogueText(name);
  const model = displayAssetModel(normalizedName, normalizedBrand);
  // Legacy unbranded entries may store either the model name or the full hardware label.
  return new Set([
    catalogueModelKey(brand, name),
    catalogueModelKey("", model),
    catalogueModelKey("", normalizedName),
    catalogueModelKey("", [normalizedBrand, model].filter(Boolean).join(" ")),
  ]);
}

export function indexAssetModelUsage(db: Database.Database, companyId: string) {
  const usage = new Map<string, { count: number; types: Set<string> }>();
  const assets = db.prepare(`select coalesce(brand, '') as brand, model, type
    from assets where company_id=? and trim(coalesce(model, ''))<>''`).iterate(companyId) as Iterable<{
    brand: string; model: string; type: string;
  }>;
  for (const asset of assets) {
    for (const key of assetKeys(asset.brand, asset.model)) {
      const entry = usage.get(key);
      if (entry) {
        entry.count++;
        entry.types.add(asset.type);
      } else usage.set(key, { count: 1, types: new Set([asset.type]) });
    }
  }
  return usage;
}

export function listAssetModelCatalogue(db: Database.Database, companyId: string) {
  const usage = indexAssetModelUsage(db, companyId);
  const models = db.prepare(`select id, name, coalesce(parent_name, '') as brand, coalesce(${modelCategorySql}, '') as category
    from company_reference_items where company_id=? and type='model'`).all(companyId) as Omit<AssetModelEntry, "assetsInUse">[];
  return models.map(model => ({ ...model, assetsInUse: usage.get(catalogueModelKey(model.brand, model.name))?.count ?? 0 }));
}

export function assetModelIsReferenced(db: Database.Database, companyId: string, id: string) {
  const model = db.prepare(`select name, coalesce(parent_name, '') as brand from company_reference_items
    where company_id=? and id=? and type='model'`).get(companyId, id) as { name: string; brand: string } | undefined;
  return !!model && indexAssetModelUsage(db, companyId).has(catalogueModelKey(model.brand, model.name));
}
