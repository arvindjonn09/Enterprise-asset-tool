/** Conversion only: the application still uploads the standard Assets sheet. */
import { normaliseRegisterHeader, parseDisks, storageLabel } from "./desktop-register";

const text = (value: unknown) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "").trim();
const optional = (value: unknown) => /^(na|n\/a)$/i.test(text(value)) ? "" : text(value);
const statuses: Record<string, string> = {
  "RETIRED": "Decommissioned", "RETIRED(MAC)": "Decommissioned",
  "USING": "Reserved", "USING(MAC)": "Reserved",
  "NEW STOCK": "Instock", "MAC STOCK": "Instock", "NEW": "Instock", "MISSING": "Lost",
};

export function mapLaptopRegister(table: unknown[][]) {
  const headers = table[0]?.map(value => normaliseRegisterHeader(text(value))) || [];
  if (["laptopmodel", "laptopserialnumber", "location", "status"].some(header => !headers.includes(header)))
    throw new Error("The laptop register is missing required column headings.");
  return table.slice(1).flatMap((row, index) => {
    if (!row.some(value => text(value))) return [];
    const get = (name: string) => optional(row[headers.indexOf(normaliseRegisterHeader(name))]);
    const raw = (name: string) => text(row[headers.indexOf(normaliseRegisterHeader(name))]);
    const issues: string[] = [];
    const date = (name: string) => {
      const value = get(name);
      if (!value) return "";
      const iso = value.slice(0, 10);
      const parsed = new Date(`${iso}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso) {
        issues.push(`Review ${name}: ${value}`); return "";
      }
      return iso;
    };
    const rawModel = get("LAPTOP MODEL").replace(/\s+/g, " ");
    const brand = /^hp\b/i.test(rawModel) ? "HP" : /^dell\b/i.test(rawModel) ? "DELL" : /^lenovo/i.test(rawModel) ? "LENOVO" : /^(mac\s?book|apple)\b/i.test(rawModel) ? "Apple" : /^microsoft\b/i.test(rawModel) ? "Microsoft" : "";
    const model = rawModel.replace(/^(HP|DELL|LENOVO|APPLE|MICROSOFT)\s*/i, "").trim();
    const sourceStatus = get("Status").toUpperCase();
    const status = statuses[sourceStatus] || "";
    const assetOwner = get("Asset Owner");
    if (!brand) issues.push(`Brand requires review: ${rawModel}`);
    if (!status) issues.push(`Status requires review: ${raw("Status")}`);
    const storage = parseDisks(get("Hard disk"));
    if (!storage.known) issues.push(`Storage requires review: ${raw("Hard disk") || "not recorded"}`);
    const processor = get("Processor");
    const ram = get("Ram").replace(/^(\d+)\s*(GB|TB)$/i, (_, n: string, unit: string) => `${n} ${unit.toUpperCase()}`);
    if (!processor || !ram) issues.push("Processor or RAM is not recorded; review hardware details.");
    const remarks = get("REMARKS");
    const condition = /not\s*(working|turning|truning)|no display/i.test(remarks) ? "Not working" : /^(updated\/)?working$/i.test(remarks) ? "Good" : "";
    const purchaseDate = date("Invoice Date"), warrantyStartDate = date("Warranty Start"), warrantyEndDate = date("Warranty Expires");
    if (warrantyStartDate && warrantyEndDate && warrantyEndDate < warrantyStartDate) issues.push("Warranty expiry precedes warranty start; review dates.");
    const notes = [
      `Source: Laptop List.xlsx; Excel row ${index + 2}; S.NO ${raw("S.NO")}`,
      status === "Decommissioned" ? "Retired; historical retirement date and disposal outcome are unknown." : "",
      status === "Reserved" ? "Assignment pending; match the source user to a verified employee." : "",
      `Original status: ${raw("Status")}`, `Source user/stock: ${raw("USER/STOCK")}`,
      `Adapter serial: ${raw("Adapter Serial Number")}`, `Issue date: ${raw("Issue Date")}`,
      `Remarks: ${raw("REMARKS")}`, `Original model: ${rawModel}`,
      `Original asset owner: ${raw("Asset Owner") || "blank"}`,
      `Purchase Value: ${raw("Purchase Value") || "blank"}; price pending currency confirmation.`,
      ...issues,
    ].filter(Boolean).join("\n");
    return [{sourceRow: index + 2, issues, asset: {
      assetType: "Laptop", serialNumber: get("LAPTOP SERIAL NUMBER").toUpperCase(),
      barcode: "", brand, model, assetOwner, place: "", processor, ram,
      ssd: storageLabel(storage.disks, storage.known), storageDisks: JSON.stringify(storage.disks), storageKnown: String(storage.known),
      invoiceNumber: get("Invoice No"), purchaseDate, warrantyStartDate, warrantyEndDate,
      description: "", location: get("Location"), status, condition, vendor: "", poNumber: "",
      purchasePrice: "", purchaseCurrency: "", ownershipType: "", notes,
    }}];
  });
}
