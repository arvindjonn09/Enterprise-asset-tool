export function assetUsesPlace(assetType) {
  return !["laptop", "dock"].includes(String(assetType || "").trim().toLowerCase());
}
