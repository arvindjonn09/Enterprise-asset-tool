export const assetTypes = [
  "Laptop",
  "Monitor",
  "Desktop",
  "Server",
  "Mobile phone",
  "Tablet",
  "Printer",
  "Network equipment",
  "Dock",
  "Headset",
  "Charger",
  "Keyboard",
  "Mouse",
  "Other accessory",
  "Other",
] as const;

export function assetModelOptional(assetType: string) {
  return assetSerialRequired(assetType) || assetType === "Keyboard" || assetType === "Mouse";
}

export function assetSerialRequired(assetType: string) {
  return assetType.trim().toLowerCase() === "monitor";
}

export function assetShowsComputerSpecs(assetType: string) {
  return ["laptop", "desktop"].includes(assetType.trim().toLowerCase());
}

export function assetUsesAdapterSerial(assetType: string) {
  return ["laptop", "dock"].includes(assetType.trim().toLowerCase());
}

export function modelsForBrand(modelsByBrand: Record<string, string[]>, brand: string) {
  const selected = brand.trim().toLowerCase();
  return [...new Set(Object.entries(modelsByBrand)
    .filter(([key]) => !key.trim() || key.trim().toLowerCase() === selected)
    .flatMap(([, models]) => models))].sort((a, b) => a.localeCompare(b));
}

export function adapterSerialFromNotes(notes: string) {
  // The historical laptop CLI separated note fields with a middle dot.
  for (const field of notes.split(/\r?\n| · /).reverse()) {
    const value = field.match(/^\s*Adapter(?: serial(?: number)?)?:\s*(.*)$/i)?.[1].trim();
    if (value && !/^(?:N\/?A|[-—]|Not recorded)$/i.test(value)) return value;
  }
  return "";
}

export const specRequiredAssetTypes = [
  "Laptop",
  "Desktop",
  "Server",
  "Mobile phone",
  "Tablet",
];

const specRequiredLookup = new Set([
  ...specRequiredAssetTypes.map((type) => type.toLowerCase()),
  "mobile",
]);

export function assetTypeRequiresSpecs(assetType: unknown) {
  return (
    typeof assetType === "string" &&
    specRequiredLookup.has(assetType.trim().toLowerCase())
  );
}

export const specRequiredAssetTypesLabel = "laptops, desktops, servers, mobile phones and tablets";

export const purchaseCurrencies: readonly string[] = ["AUD", "NZD", "USD", "INR", "GBP", "EUR", "SGD", "AED"];

export const repairCurrencies = [
  { code: "AUD", label: "Australia" },
  { code: "INR", label: "India" },
  { code: "SGD", label: "Singapore" },
  { code: "MYR", label: "Malaysia" },
  { code: "PHP", label: "Philippines" },
  { code: "MOP", label: "Macau" },
  { code: "CNY", label: "China (Beijing)" },
] as const;
