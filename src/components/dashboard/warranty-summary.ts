type WarrantyAsset = { assetType: string; status: string; warrantyEndDate: string };

export function getWarrantyStatus(expiry: string, today = sydneyDate(new Date())) {
  const end = Date.parse(`${expiry}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || !Number.isFinite(end) || new Date(end).toISOString().slice(0, 10) !== expiry) return "unknown";
  const start = new Date(`${today}T00:00:00Z`);
  if (end - start.getTime() < 60 * 86400000) return "danger";
  start.setUTCFullYear(start.getUTCFullYear() + 1);
  return end > start.getTime() ? "success" : "warning";
}

const deviceTypes = ["Desktop", "Laptop", "Monitor", "Dock", "Keyboard", "Mouse"] as const;

export function getWarrantySummary(assets: WarrantyAsset[], today: string) {
  const rows = deviceTypes.map((type) => ({ type, under: 0, out: 0, unknown: 0 }));
  const byType = new Map(rows.map((row) => [row.type.toLowerCase(), row]));
  for (const asset of assets) {
    if (["retired", "disposed", "decommissioned"].includes(asset.status.toLowerCase())) continue;
    const row = byType.get(asset.assetType.trim().toLowerCase());
    if (!row) continue;
    const expiry = asset.warrantyEndDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) row.unknown++;
    else if (expiry >= today) row.under++;
    else row.out++;
  }
  return {
    rows,
    under: rows.reduce((total, row) => total + row.under, 0),
    out: rows.reduce((total, row) => total + row.out, 0),
    unknown: rows.reduce((total, row) => total + row.unknown, 0),
  };
}

export function sydneyDate(now: Date) {
  const parts = new Intl.DateTimeFormat("en-AU", {
    year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Australia/Sydney",
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function warrantyDue(asset: Pick<WarrantyAsset, "status" | "warrantyEndDate">, today: string) {
  if (!today || ["Retired", "Disposed", "Decommissioned"].includes(asset.status)) return false;
  const days = (Date.parse(asset.warrantyEndDate) - Date.parse(today)) / 86400000;
  return days >= 0 && days <= 90;
}
