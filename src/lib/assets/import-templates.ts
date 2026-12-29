import { assetModelOptional, assetSerialRequired, assetShowsComputerSpecs, assetUsesAdapterSerial } from "./asset-specs.ts";

export type ImportColumn = {
  header: string;
  key: string;
  required?: boolean;
  requiredNote?: string;
  allowed?: string;
  example: string;
};
export const employeeImportLimit = 2_000;
export const employeeImportColumns: ImportColumn[] = [
  { header: "Employee Name", key: "employeeName", required: true, allowed: "Enter the employee's full name.", example: "" },
  { header: "Email", key: "email", required: true, allowed: "Enter the work email. The importer uses it to match existing employees.", example: "" },
  { header: "Employee Status", key: "employeeStatus", allowed: "Choose Active, On Leave or Inactive. Blank defaults to Active. New inactive employees are skipped. Start offboarding separately for existing inactive employees.", example: "" },
  { header: "Employee Class", key: "employeeClass", allowed: "Choose the employment class. Blank defaults to Full-time.", example: "" },
  { header: "Job Title", key: "jobTitle", allowed: "Enter the job title from the HR record.", example: "" },
  { header: "Company Code", key: "companyCode", allowed: "Enter the company code from the HR record.", example: "" },
  { header: "Supervisor Name", key: "supervisorName", requiredNote: "Conditional", allowed: "From 11 January 2027 (Sydney time), contractors without a saved manager require a supervisor. Enter the full name of one matching employee with a work email.", example: "" },
  { header: "Work Location Code", key: "workLocationCode", allowed: "Enter the work location code from the HR record.", example: "" },
  { header: "Work Location", key: "workLocation", required: true, requiredNote: "Heading required", allowed: "Choose a registered location. A blank or unknown location produces a warning in the import preview.", example: "" },
  { header: "Corp State", key: "corpState", allowed: "Choose the state or province after selecting Corp Country. If no listed choice applies, use the value from the HR record.", example: "" },
  { header: "Corp Country", key: "corpCountry", allowed: "Choose the country recorded by HR. Leave blank if unknown.", example: "" },
];

export const assetImportColumns: ImportColumn[] = [
  { header: "S.NO", key: "rowNumber", allowed: "Enter a row number for your own reference, or leave it blank. The importer ignores this column.", example: "1" },
  { header: "Asset Type", key: "assetType", requiredNote: "Defaults to the selected device type", example: "Laptop" },
  {
    header: "Manufacturer Serial Number",
    key: "serialNumber",
    requiredNote: "Yes, unless Barcode is supplied",
    allowed: "Enter the serial printed on the device. For an existing device, use its saved serial or barcode. If you supply both, they must match the same device.",
    example: "SN-12345",
  },
  { header: "Barcode", key: "barcode", requiredNote: "Yes, unless a serial number is supplied", allowed: "Enter the code printed on the asset barcode label. Keep any leading zeros.", example: "000123" },
  { header: "Brand", key: "brand", required: true, allowed: "Choose a registered brand.", example: "" },
  { header: "Model Number", key: "model", required: true, allowed: "Choose a model after selecting its brand.", example: "" },
  { header: "Asset Owner", key: "assetOwner", allowed: "Choose the registered team or organisation that owns the asset.", example: "" },
  { header: "Adapter Serial Number", key: "adapterSerialNumber", allowed: "Serial printed on the power adapter. Leave blank if unavailable. Saved in asset Notes.", example: "" },
  { header: "Storage Disks", key: "storageDisks", allowed: "Advanced. A JSON list of individual drives. Leave blank for routine entry and use Storage instead.", example: '[{"capacity":"500 GB","technology":"SSD","notes":""}]' },
  { header: "Storage Known", key: "storageKnown", allowed: "With Storage Disks, choose TRUE if the drive list was verified, including a confirmed empty list. Choose FALSE if unknown. Leave blank when using Storage.", example: "" },
  { header:"Warranty Start Date",key:"warrantyStartDate",allowed:"Enter the date warranty coverage starts in YYYY-MM-DD format.",example:"2026-03-18" },
  { header:"Invoice Number",key:"invoiceNumber",allowed:"Enter the reference number printed on the supplier invoice.",example:"INV-001" },
  {
    header: "Processor",
    key: "processor",
    allowed: "Enter the processor name and model from the device specifications.",
    example: "Intel Core i7-1365U",
  },
  {
    header: "RAM",
    key: "ram",
    allowed: "Enter the installed memory capacity, including the unit.",
    example: "16 GB",
  },
  {
    header: "Storage",
    key: "ssd",
    allowed: "Enter drive capacity. Separate multiple drives with /.",
    example: "512 GB / 1 TB",
  },
  { header: "Description", key: "description", allowed: "Enter a short description that helps identify the device or its configuration.", example: "14-inch laptop" },
  { header: "Location", key: "location", required: true, allowed: "Choose the registered site where the asset is held or assigned.", example: "" },
  {
    header: "Status",
    key: "status",
    required: true,
    allowed: "Use Retired to register a retired device or to retire an unassigned Instock device in update mode. Leave Employee Email blank when retiring. Use the manual Decommission action for decommissioning.",
    example: "Instock",
  },
  {
    header: "Condition",
    key: "condition",
    required: false,
    allowed: "Choose the device’s physical condition from the dropdown. Leave it blank if the condition is unknown.",
    example: "Good",
  },
  {
    header: "Vendor",
    key: "vendor",
    allowed: "Enter the approved supplier name as listed in Administration under Approved Vendors.",
    example: "",
  },
  { header: "PO Number", key: "poNumber", allowed: "Enter the purchase order reference for the device.", example: "PO-2026-0184" },
  {
    header: "Invoice Date",
    key: "purchaseDate",
    allowed: "Enter the date printed on the invoice in YYYY-MM-DD format.",
    example: "2026-03-18",
  },
  {
    header: "Purchase Price",
    key: "purchasePrice",
    allowed: "Enter the purchase amount with up to two decimal places. Use the Purchase Currency column for the currency code.",
    example: "2149.00",
  },
  {
    header: "Purchase Currency",
    key: "purchaseCurrency",
    allowed: "Choose the currency shown on the invoice. A blank currency defaults to AUD.",
    example: "AUD",
  },
  {
    header: "Warranty End Date",
    key: "warrantyEndDate",
    allowed: "Enter the date warranty coverage ends in YYYY-MM-DD format.",
    example: "2029-03-18",
  },
  {
    header: "Ownership Type",
    key: "ownershipType",
    allowed: "Enter Company Owned, Leased, Rented or Employee Owned, according to who owns the device or how it was obtained.",
    example: "Company Owned",
  },
  { header: "Notes", key: "notes", allowed: "Enter other details to keep with the asset record.", example: "Charger included" },
  { header: "Employee Email", key: "employeeEmail", allowed: "Enter an active employee’s work email to assign an unallocated Instock or Reserved device. For an already assigned device in update mode, use the current assignee’s email or leave it blank.", example: "" },
];

export const importAssetTypes = ["Desktop", "Laptop", "Monitor", "Keyboard", "Dock", "Headset", "Mouse"] as const;
export type ImportAssetType = typeof importAssetTypes[number];
export const assetImportStatuses = ["Instock", "Reserved", "In Repair", "Lost", "Stolen", "Retired"] as const;

export function columnsForAssetType(type: ImportAssetType) {
  return assetImportColumns.filter(({ key }) => {
    if (key === "adapterSerialNumber") return assetUsesAdapterSerial(type);
    if (["storageDisks", "storageKnown", "processor", "ram", "ssd"].includes(key)) return assetShowsComputerSpecs(type);
    return true;
  }).map((column) => {
    switch (column.key) {
      case "serialNumber":
        return assetSerialRequired(type)
          ? { ...column, requiredNote: "Yes", allowed: "Enter the manufacturer's serial number for a new monitor. Use the saved serial number or barcode to identify an existing monitor." }
          : column;
      case "barcode":
        return assetSerialRequired(type) ? { ...column, requiredNote: "Optional" } : column;
      case "assetType":
        return { ...column, allowed: type, example: type };
      case "model":
        return assetModelOptional(type)
          ? { ...column, required: false, allowed: "Leave blank or choose a model after selecting its brand." }
          : column;
      case "description":
        return { ...column, example: { Desktop: "Office desktop", Laptop: column.example, Monitor: "24-inch monitor", Keyboard: "USB keyboard", Dock: "USB-C docking station", Headset: "USB headset", Mouse: "Wireless mouse" }[type] };
      case "processor":
      case "ram":
      case "ssd":
        return { ...column, requiredNote: "Recommended" };
      default:
        return column;
    }
  });
}
