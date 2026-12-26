export const MODEL_NAME_LIMIT = 100;
export const peripheralModelTypes = ["Dock", "Keyboard", "Mouse", "Headset", "Printer", "Charger", "Other accessory"] as const;
export const assetModelCategories = ["Laptop", "Desktop", "Monitor", "Server", "Peripheral", ...peripheralModelTypes] as const;
export type AssetModelCategory = typeof assetModelCategories[number];
export type AssetModelEntry = {
  id: string;
  name: string;
  brand: string;
  category: AssetModelCategory | "";
  assetsInUse: number;
};

export function displayAssetModel(name: string, brand: string) {
  const model = name.trim();
  const prefix = brand.trim();
  if (prefix && assetModelKey(model.slice(0, prefix.length)) === assetModelKey(prefix)
    && /^[\s-]/.test(model.slice(prefix.length))) {
    return model.slice(prefix.length).replace(/^[\s-]+/, "") || model;
  }
  return model;
}

export function inferAssetModelCategory(name: string, brand: string): AssetModelCategory | null {
  const model = displayAssetModel(name, brand);
  if (/^power\s*edge\b/i.test(model)) return "Server";
  if (/^(latitude|thinkpad|elitebook|probook|macbook|surface laptop)\b/i.test(model)) return "Laptop";
  if (/^(optiplex|thinkcentre|elitedesk|prodesk|imac|mac mini)\b/i.test(model)) return "Desktop";
  if (/^(ultrasharp|thinkvision)\b/i.test(model) || (assetModelKey(brand) === "dell" && /^[EPSU]\d{4}[A-Z]{1,5}\b/i.test(model))) return "Monitor";
  return null;
}

// Match the catalogue's SQLite lower(trim(...)) expression.
export function assetModelKey(value: string) {
  return value.replace(/^ +| +$/g, "").replace(/[A-Z]/g, letter => letter.toLowerCase());
}

export type AssetModelOption = { brand: string; model: string; category: AssetModelCategory | null };

export function modelOptionsForBrand(options: AssetModelOption[], brand: string) {
  const selected = assetModelKey(brand);
  const matches = new Map<string, AssetModelOption>();
  for (const option of options) {
    const owner = assetModelKey(option.brand);
    if (owner && owner !== selected) continue;
    const key = assetModelKey(option.model);
    // A brand-specific entry takes precedence over an unbranded legacy entry.
    if (owner || !matches.has(key)) matches.set(key, option);
  }
  return [...matches.values()];
}

export function modelMatchesAssetType(option: AssetModelOption, brand: string, assetType: string) {
  const category = option.category || inferAssetModelCategory(option.model, brand);
  // Older catalogues and devices such as phones may have no category.
  if (!category) return true;
  const type = assetModelKey(assetType);
  return assetModelKey(category) === type ||
    (category === "Peripheral" && peripheralModelTypes.some(value => assetModelKey(value) === type));
}

export function compatibleModelNames(options: AssetModelOption[], brand: string, assetType: string) {
  if (!brand.trim() || !assetType.trim()) return [];
  return modelOptionsForBrand(options, brand)
    .filter(option => modelMatchesAssetType(option, brand, assetType))
    .map(option => option.model).sort((a, b) => a.localeCompare(b));
}

export function modelNameError(value: string) {
  if (/[\t\r\n\u2028\u2029]/.test(value)) return "Asset model names cannot contain tabs or newlines.";
  if (!value.trim()) return "Enter an asset model name.";
  if (value.trim().length > MODEL_NAME_LIMIT) return `Asset model names must be ${MODEL_NAME_LIMIT} characters or fewer.`;
  return "";
}
