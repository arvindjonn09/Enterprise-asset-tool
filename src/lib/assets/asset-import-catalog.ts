import type Database from "better-sqlite3";
import { assetModelOptional, purchaseCurrencies } from "./asset-specs";
import { importAssetTypes } from "./import-templates";
import { modelCategorySql } from "./asset-model-catalogue";
import { modelMatchesAssetType, type AssetModelCategory } from "./asset-model-name";

const text = (value: unknown) => String(value ?? "").trim();
const key = (value: unknown) => text(value).toLowerCase();
const match = (choices: readonly string[], value: unknown) => choices.find(choice => key(choice) === key(value));

export function assetImportCatalog(db: Database.Database, companyId: string) {
  const items = db.prepare(`select type, name, coalesce(parent_name, '') as brand, ${modelCategorySql} as category
    from company_reference_items where company_id = ? and type in ('brand', 'model', 'asset_owner', 'location')
    order by name collate nocase`).all(companyId) as { type: string; name: string; brand: string; category: AssetModelCategory | null }[];
  const names = (type: string) => items.filter(item => item.type === type).map(item => item.name);
  return {
    brands: names("brand"),
    models: items.filter(item => item.type === "model"),
    owners: names("asset_owner"),
    locations: names("location"),
  };
}

export function importModelsForBrand(catalog: ReturnType<typeof assetImportCatalog>, brand: string, assetType: string) {
  const selectedBrand = key(brand);
  return catalog.models.filter(item => key(item.brand) === selectedBrand &&
    modelMatchesAssetType({ brand, model: item.name, category: item.category }, brand, assetType)).map(item => item.name);
}

export function validateAssetImportChoices(row: Record<string, unknown>, catalog: ReturnType<typeof assetImportCatalog>) {
  const assetType = match(importAssetTypes, row.assetType);
  if (!assetType) return "Choose an Asset Type from the import list.";
  const brand = match(catalog.brands, row.brand);
  if (!brand) return "Choose a Brand registered in Administration.";
  const model = match(importModelsForBrand(catalog, brand, assetType), row.model);
  if (!model && (!assetModelOptional(assetType) || text(row.model)))
    return "Choose a Model Number registered for this Brand and Asset Type in Administration.";
  const owner = text(row.assetOwner);
  const assetOwner = match(catalog.owners, owner) || "";
  if (owner && !assetOwner) return "Choose an Asset Owner registered in Administration.";
  const location = match(catalog.locations, row.location);
  if (!location) return "Choose a Location registered in Administration.";
  const currency = text(row.purchaseCurrency);
  const purchaseCurrency = match(purchaseCurrencies, currency) || "";
  if (currency && !purchaseCurrency) return `Choose a Purchase Currency from ${purchaseCurrencies.join(", ")}.`;
  if (text(row.storageKnown) && !["true", "false"].includes(key(row.storageKnown))) return "Choose TRUE or FALSE for Storage Known.";
  Object.assign(row, { assetType, brand, model: model ?? "", assetOwner, location, purchaseCurrency });
}
