import { assetUsesPlace } from "./place-policy.mjs";

export type ImportColumn = {
  header: string;
  key: string;
  required?: boolean;
  requiredNote?: string;
  allowed?: string;
  example: string;
};
export const assetImportColumns: ImportColumn[] = [
  { header: "S.NO", key: "rowNumber", allowed: "Optional row number for your reference", example: "" },
  { header: "Asset Type", key: "assetType", requiredNote: "Defaults to the selected device type", example: "Laptop" },
  {
    header: "Manufacturer Serial Number",
    key: "serialNumber",
    requiredNote: "Yes, unless Barcode is supplied",
    example: "SN-12345",
  },
  { header: "Barcode", key: "barcode", requiredNote: "Yes, unless a serial number is supplied", example: "BC-12345" },
  { header: "Brand", key: "brand", required: true, example: "Dell" },
  { header: "Model", key: "model", required: true, example: "Latitude 7450" },
  { header:"Asset Owner",key:"assetOwner",example:"Everi Chennai" },
  { header:"Place",key:"place",allowed:"Instock, Office, Home",example:"Office" },
  { header:"Storage Disks",key:"storageDisks",allowed:"JSON array of disks. Takes precedence over Storage.",example:'[{"capacity":"500 GB","technology":"Unknown","notes":""}]' },
  { header:"Storage Known",key:"storageKnown",allowed:"true, false",example:"true" },
  { header:"Warranty Start Date",key:"warrantyStartDate",allowed:"YYYY-MM-DD",example:"2026-03-18" },
  { header:"Invoice Number",key:"invoiceNumber",example:"INV-001" },
  {
    header: "Processor",
    key: "processor",
    example: "Intel Core i7-1365U",
  },
  {
    header: "RAM",
    key: "ram",
    example: "16 GB",
  },
  {
    header: "Storage",
    key: "ssd",
    example: "512 GB",
  },
  { header: "Description", key: "description", example: "14-inch laptop" },
  { header: "Location", key: "location", required: true, example: "Canberra" },
  {
    header: "Status",
    key: "status",
    required: true,
    allowed: "Instock, Reserved, In Repair, Lost, Stolen",
    example: "Instock",
  },
  {
    header: "Condition",
    key: "condition",
    required: false,
    allowed: "New, Good, Fair, Damaged, Unusable, Not working",
    example: "Good",
  },
  {
    header: "Vendor",
    key: "vendor",
    allowed: "An approved vendor from Organisation Lists",
    example: "TechSource Australia",
  },
  { header: "PO Number", key: "poNumber", example: "PO-2026-0184" },
  {
    header: "Invoice Date",
    key: "purchaseDate",
    allowed: "YYYY-MM-DD",
    example: "2026-03-18",
  },
  {
    header: "Purchase Price",
    key: "purchasePrice",
    allowed: "Amount with up to 2 decimal places",
    example: "2149.00",
  },
  {
    header: "Purchase Currency",
    key: "purchaseCurrency",
    allowed: "3-letter ISO code",
    example: "AUD",
  },
  {
    header: "Warranty End Date",
    key: "warrantyEndDate",
    allowed: "YYYY-MM-DD",
    example: "2029-03-18",
  },
  {
    header: "Ownership Type",
    key: "ownershipType",
    allowed: "Company Owned, Leased, Rented, Employee Owned",
    example: "Company Owned",
  },
  { header: "Notes", key: "notes", example: "Optional notes" },
];

export const importAssetTypes = ["Desktop", "Laptop", "Monitor", "Keyboard", "Dock"] as const;
export type ImportAssetType = typeof importAssetTypes[number];
export function columnsForAssetType(type: ImportAssetType) {
  return assetImportColumns.map((column) => {
    switch (column.key) {
      case "assetType":
        return { ...column, allowed: type, example: type };
      case "model":
        return { ...column, example: { Desktop: "ThinkCentre Tiny M73", Laptop: column.example, Monitor: "P2422H", Keyboard: "KB216", Dock: "ThinkPad USB-C Dock" }[type] };
      case "description":
        return { ...column, example: { Desktop: "Office desktop", Laptop: column.example, Monitor: "24-inch monitor", Keyboard: "USB keyboard", Dock: "USB-C docking station" }[type] };
      case "place":
        return assetUsesPlace(type) ? column : { ...column, allowed: "Leave blank for this device type", example: "" };
      case "processor":
      case "ram":
      case "ssd":
        return type === "Desktop" || type === "Laptop" ? { ...column, requiredNote: "Recommended" } : column;
      case "status":
        return type === "Laptop" ? { ...column, allowed: `${column.allowed}, Decommissioned` } : column;
      default:
        return column;
    }
  });
}
