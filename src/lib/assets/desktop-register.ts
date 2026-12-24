/** Shared, side-effect-free rules for the desktop register and asset editor. */
import { assetUsesPlace } from "./place-policy.mjs";
export { assetUsesPlace } from "./place-policy.mjs";
export type StorageDisk = { capacity: string; technology: "Unknown" | "SSD" | "HDD"; notes: string };
export type AssetWarning = { field: string; message: string };
export const assetPlaces = ["Instock", "Office", "Home"] as const;
export const conditionChoices = ["New", "Good", "Fair", "Damaged", "Unusable", "Not working"] as const;

export function blocksAssignment(condition: string) {
  return ["unusable", "not working"].includes(condition.trim().toLowerCase());
}

export function fixedAssetTag(location: string, brand: string, serial: string) {
  return `${location.trim().replace(/[^\p{L}]/gu, "").slice(0, 3)}-${brand.trim()}-${serial.trim()}`.toUpperCase();
}

export function hardwareLabel(brand: string, model: string) {
  return model.toLowerCase().startsWith(`${brand.toLowerCase()} `) ? model : [brand,model].filter(Boolean).join(" ");
}

export function registeredAssetModelCheck(catalog: { brand: string; model: string }[]) {
  const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  const withoutBrand = (brand: string, model: string) =>
    brand && model.startsWith(`${brand} `) ? model.slice(brand.length + 1) : model;
  const key = (brand: string, model: string) => JSON.stringify([brand, model]);
  const registered = new Set(catalog.map(item => {
    const brand = normalize(item.brand);
    return key(brand, withoutBrand(brand, normalize(item.model)));
  }));
  return (assetBrand: string, assetModel: string) => {
    const brand = normalize(assetBrand);
    const name = normalize(assetModel);
    const model = withoutBrand(brand, name);
    return Boolean(model) && (
      registered.has(key(brand, model)) || registered.has(key("", model)) ||
      registered.has(key("", hardwareLabel(brand, name)))
    );
  };
}

export function yearsOld(start: string, today = new Date(), timezone = "Australia/Sydney") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return "Unknown";
  const parsed = new Date(`${start}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== start) return "Unknown";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(today);
  const part = (name: string) => Number(parts.find(p => p.type === name)?.value);
  const [year, month, day] = start.split("-").map(Number);
  const lastDay = new Date(Date.UTC(part("year"), part("month"), 0)).getUTCDate();
  const months = (part("year") - year) * 12 + part("month") - month - (part("day") < Math.min(day, lastDay) ? 1 : 0);
  if (months < 0 || parsed.getTime() > Date.UTC(part("year"), part("month") - 1, part("day"))) return "Unknown";
  return `${Math.floor(months / 12)} years ${months % 12} months`;
}

export function parseDisks(value: string): { disks: StorageDisk[]; known: boolean } {
  const text = value.trim();
  if (/^(no\s*(disk|hdd)|none)$/i.test(text)) return { disks: [], known: true };
  if (!text) return { disks: [], known: false };
  const disks: StorageDisk[] = [];
  for (const token of text.split("/")) {
    const match = token.trim().match(/^(\d+(?:\.\d+)?)\s*(GB|TB)\s*(SSD|HDD)?\s*(?:\*\s*(\d+))?\s*(\([^)]*\))?$/i);
    if (!match) return { disks: [{ capacity: "", technology: "Unknown", notes: text }], known: false };
    const count = Number(match[4] || 1);
    if (Number(match[1]) <= 0 || count < 1 || count > 32 || disks.length + count > 32) return { disks: [], known: false };
    for (let i = 0; i < count; i++) disks.push({ capacity: `${match[1]} ${match[2].toUpperCase()}`, technology: (match[3]?.toUpperCase() || "Unknown") as StorageDisk["technology"], notes: match[5] || "" });
  }
  return { disks, known: true };
}

export function storageLabel(disks: StorageDisk[], known: boolean) {
  return disks.length ? disks.map(d => [d.capacity, d.technology === "Unknown" ? "" : d.technology, d.notes].filter(Boolean).join(" ")).join(" / ") : known ? "No disk" : "";
}

export function validateDisks(value: unknown): StorageDisk[] {
  if (!Array.isArray(value) || value.length > 32) throw new Error("Record up to 32 disks.");
  return value.map(raw => {
    if (!raw || typeof raw !== "object") throw new Error("Invalid disk entry.");
    const d = raw as Record<string, unknown>;
    const capacity = String(d.capacity || "").trim();
    const technology = String(d.technology || "Unknown");
    const notes = String(d.notes || "").trim();
    if (capacity && (!/^\d+(?:\.\d+)?\s*(GB|TB)$/i.test(capacity) || Number.parseFloat(capacity) <= 0)) throw new Error("Enter a positive disk capacity in GB or TB.");
    if (!capacity && !notes) throw new Error("Enter a disk capacity or a note explaining the unknown capacity.");
    if (!["Unknown", "SSD", "HDD"].includes(technology) || notes.length > 2000) throw new Error("Invalid disk technology or notes.");
    return { capacity, technology: technology as StorageDisk["technology"], notes };
  });
}

export function normaliseRegisterHeader(value: string) { return value.toLowerCase().replace(/[^a-z0-9]/g, ""); }
const text = (value: unknown) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "").trim();
const optional = (value: unknown) => /^(na|n\/a)$/i.test(text(value)) ? "" : text(value);
export function isDesktopRegister(headers: string[]) { return headers.map(normaliseRegisterHeader).includes("desktopserialnumber"); }

export function mapDesktopRegister(table: unknown[][]) {
  const headers = table[0].map(v => normaliseRegisterHeader(text(v)));
  const required = ["desktopmodel", "desktopserialnumber", "location", "status", "warrantystartdate", "warrantyenddate"];
  if (required.some(h => !headers.includes(h))) throw new Error("The desktop register is missing required column headings.");
  return table.slice(1).filter(row => row.some(v => text(v))).map((row, index) => {
    const get = (name: string) => optional(row[headers.indexOf(normaliseRegisterHeader(name))]);
    const source = Object.fromEntries(table[0].map((h, i) => [text(h), text(row[i])]));
    const rawModel = get("DESKTOP MODEL");
    const brand = /mac mini/i.test(rawModel) ? "APPLE" : /^(lenov[ao]|m710)/i.test(rawModel) ? "LENOVO" : /^(dell|optiplex)/i.test(rawModel) ? "DELL" : /^hp\b/i.test(rawModel) ? "HP" : "";
    const model = rawModel.replace(/^Lenova\s+ThinkCenter/i, "Lenovo ThinkCentre").replace(/^DELL\s+POWER\s*EDGE/i, "Dell PowerEdge").replace(/^HP\s+PRODESK/i, "HP ProDesk");
    const sourceStatus = get("STATUS");
    const status = /^instock$/i.test(sourceStatus) ? "Available" : /^assigned$/i.test(sourceStatus) ? "Reserved" : /^(retired|decommised|decommissioned)$/i.test(sourceStatus) ? "Retired" : "";
    const rawCondition = get("Condition");
    const condition = /not\s*(working|turning|truning)|no display/i.test(rawCondition) ? "Not working" : /^working$/i.test(rawCondition) || /returned\/working$/i.test(rawCondition) ? "Good" : "";
    const place = assetPlaces.find(p => p.toLowerCase() === get("PLACE").toLowerCase()) || "";
    const storage = parseDisks(get("Hard disk"));
    const warnings: AssetWarning[] = [];
    if (!condition) warnings.push({ field: "condition", message: `Condition needs confirmation${rawCondition ? `: ${rawCondition}` : "."}` });
    if (!place) warnings.push({ field: "place", message: "Place is unknown." });
    if (!storage.known) warnings.push({ field: "storage", message: "Disk details need confirmation." });
    if (/[/\*]/.test(get("Ram"))) warnings.push({ field: "ram", message: `Confirm RAM: ${get("Ram")}` });
    if (status === "Reserved") warnings.push({ field: "assignment", message: `Assignment pending: ${get("USER/ININSTOCK") || "unknown user"}` });
    if (status === "Retired") warnings.push({ field: "history", message: "Historical retirement date and disposal outcome are unknown." });
    if (status === "Available" && (/using|retired/i.test(rawCondition) || /^retired$/i.test(get("USER/ININSTOCK")))) warnings.push({ field: "sourceConflict", message: "Instock status conflicts with source usage or retirement notes; confirm status." });
    return { row: index + 2, assetTag: fixedAssetTag(get("Location"), brand, get("DESKTOP SERIAL NUMBER")), assetType: /power\s*edge/i.test(rawModel) ? "Server" : "Desktop", serialNumber: get("DESKTOP SERIAL NUMBER").toUpperCase(), brand, model, processor: get("Processor"), ram: get("Ram").replace(/^(\d+)\s*GB$/i, "$1 GB"), ssd: storageLabel(storage.disks, storage.known), storageDisks: storage.disks, storageKnown: storage.known, location: get("Location"), place, assetOwner: get("Asset Owner"), condition, status, invoiceNumber: get("Invoice No"), purchaseDate: get("Invoice Date"), warrantyStartDate: get("warranty start date"), warrantyEndDate: get("Warranty end date"), notes: [`Source user/destination: ${get("USER/ININSTOCK")}`, rawCondition && `Source condition: ${rawCondition}`, `Source status: ${sourceStatus}`].filter(Boolean).join("\n"), source, warnings };
  });
}

export function assetWarnings(asset: { assetType?: string; condition: string; place: string; assetOwner: string; storageKnown: boolean; warrantyStartDate: string; storageDisks: StorageDisk[]; reviewWarnings: AssetWarning[] }, modelRegistered = false) {
  const usesPlace = assetUsesPlace(asset.assetType);
  const warnings = asset.reviewWarnings.filter(w => (w.field !== "model" || !modelRegistered) && (w.field !== "place" || usesPlace));
  const add = (field: string, message: string) => { if (!warnings.some(w => w.field === field)) warnings.push({ field, message }); };
  if (!asset.condition) add("condition", "Condition is unknown.");
  if (usesPlace && !asset.place) add("place", "Place is unknown.");
  if (!asset.storageKnown) add("storage", "Storage details need confirmation.");
  if (!asset.warrantyStartDate || yearsOld(asset.warrantyStartDate) === "Unknown") add("age", "Warranty start date is missing or in the future; age is unknown.");
  if (asset.storageDisks.some(d => !d.capacity)) add("storage", "A disk capacity is unknown.");
  return warnings;
}
