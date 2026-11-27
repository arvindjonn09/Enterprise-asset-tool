import { useId, useState } from "react";
import { Filter, Search } from "lucide-react";
import "./asset-filters.css";

export const assetFilterFields = {
  assetType: "Type", status: "Status", condition: "Condition", location: "Location",
} as const;
export type AssetFilters = Partial<Record<keyof typeof assetFilterFields, string>>;

export function filterAssetRows<T extends Record<string, unknown>>(rows: T[], filters: AssetFilters): T[] {
  return rows.filter(row => Object.entries(filters).every(([field, value]) => !value || String(row[field] || "Unknown") === value));
}

export function AssetFiltersBar({ rows, filters, onChange, query, setQuery }: {
  rows: Record<string, unknown>[]; filters: AssetFilters; onChange: (filters: AssetFilters) => void;
  query: string; setQuery: (query: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const count = Object.values(filters).filter(Boolean).length;
  return <div className="asset-filter-controls">
    <div className="filter">
      <Search size={18} aria-hidden="true" />
      <input aria-label="Search assets" placeholder="Search assets…" value={query} onChange={event => setQuery(event.target.value)} />
      <button type="button" className="asset-filter-toggle" aria-label={`Filter assets${count ? ` (${count} active)` : ""}`} aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(!expanded)}>
        <Filter size={17} aria-hidden="true" />{count > 0 && <span>{count}</span>}
      </button>
    </div>
    {expanded && <div id={panelId} className="asset-filter-panel">
      {Object.entries(assetFilterFields).map(([field, label]) => <label key={field}>{label}
        <select aria-label={label} value={filters[field as keyof AssetFilters] || ""} onChange={event => onChange({ ...filters, [field]: event.target.value })}>
          <option value="">{field === "status" ? "All statuses" : `All ${label.toLowerCase()}s`}</option>
          {[...new Set(rows.map(row => String(row[field] || "Unknown")))].sort().map(value => <option key={value} value={value}>{value === "Available" ? "Instock" : value}</option>)}
        </select>
      </label>)}
      <button type="button" onClick={() => onChange({})} disabled={!count}>Clear filters</button>
    </div>}
  </div>;
}
