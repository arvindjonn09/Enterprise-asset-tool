import type Database from "better-sqlite3";
import { purchaseCurrencies } from "./asset-specs";
import { importAssetTypes } from "./import-templates";

const text = (value: unknown) => String(value ?? "").trim();
const key = (value: unknown) => text(value).toLowerCase();
const match = (choices: readonly string[], value: unknown) => choices.find(choice => key(choice) === key(value));

export function assetImportCatalog(db: Database.Database, companyId: string) {
  const items = db.prepare(`select type, name, coalesce(parent_name, '') as brand
    from company_reference_items where company_id = ? and type in ('brand', 'model', 'asset_owner', 'location')
    order by name collate nocase`).all(companyId) as { type: string; name: string; brand: string }[];
  const names = (type: string) => items.filter(item => item.type === type).map(item => item.name);
  return {
    brands: names("brand"),
    models: items.filter(item => item.type === "model"),
    owners: names("asset_owner"),
    locations: names("location"),
  };
}

export function importModelsForBrand(catalog: ReturnType<typeof assetImportCatalog>, brand: string) {
  const selectedBrand = key(brand);
  return catalog.models.filter(model => key(model.brand) === selectedBrand).map(model => model.name);
}

export function validateAssetImportChoices(row: Record<string, unknown>, catalog: ReturnType<typeof assetImportCatalog>) {
  const assetType = match(importAssetTypes, row.assetType);
  if (!assetType) return "Choose an Asset Type from the import list.";
  const brand = match(catalog.brands, row.brand);
  if (!brand) return "Choose a Brand registered in Administration.";
  const model = match(importModelsForBrand(catalog, brand), row.model);
  if (!model) return "Choose a Model Number registered for this Brand in Administration.";
  const owner = text(row.assetOwner);
  const assetOwner = match(catalog.owners, owner) || "";
  if (owner && !assetOwner) return "Choose an Asset Owner registered in Administration.";
  const location = match(catalog.locations, row.location);
  if (!location) return "Choose a Location registered in Administration.";
  const currency = text(row.purchaseCurrency);
  const purchaseCurrency = match(purchaseCurrencies, currency) || "";
  if (currency && !purchaseCurrency) return `Choose a Purchase Currency from ${purchaseCurrencies.join(", ")}.`;
  if (text(row.storageKnown) && !["true", "false"].includes(key(row.storageKnown))) return "Choose TRUE or FALSE for Storage Known.";
  const adapter = text(row.adapterSerialNumber);
  const notes = [text(row.notes), adapter && `Adapter serial number: ${adapter}`].filter(Boolean).join("\n");
  Object.assign(row, { assetType, brand, model, assetOwner, location, purchaseCurrency, notes });
}
