import { geographyFor, type Geography } from "@/lib/dashboard/location-summary";
import type { PeopleReportRow } from "./people-report";

// Count records grouped by row fields and split by column fields.
// Shared by the Reports page preview and the summary-xlsx export so both always match.
export const summaryFields = {
  region: "Region",
  country: "Country",
  state: "State",
  place: "Place",
  assetType: "Asset type",
  statusGroup: "Status group",
  status: "Status",
  brand: "Brand",
  model: "Model",
  condition: "Condition",
  employmentType: "Employment type",
} as const;
export type SummaryField = keyof typeof summaryFields;
export type SummaryType = "assets" | "people";
const summaryFieldKeys = Object.keys(summaryFields) as SummaryField[];
const assetFields = summaryFieldKeys.filter(field => field !== "employmentType");
const peopleFields: SummaryField[] = ["region", "country", "state", "place", "employmentType"];
export const summaryFieldsFor = (type: SummaryType) => type === "people" ? peopleFields : assetFields;
type SummaryValues = Partial<Record<SummaryField, string>>;

export type SummaryAsset = { assetType: string; status: string; location: string; brand?: string; model?: string; condition?: string };
export type SummaryOptions = { rows: SummaryField[]; columns: SummaryField[]; filters: Partial<Record<SummaryField, string[]>> };
export type SummaryReport = {
  rowHeaders: string[];
  columnHeaders: string[];
  rows: Array<{ labels: string[]; counts: number[]; total: number }>;
  columnTotals: number[];
  total: number;
};

// ponytail: no cap on distinct column combinations; Place × Brand × Model can get wide (Excel max 16,384 columns). Add a cap here if users hit it.
export const summaryLimits = { rows: 4, columns: 3 };
const LIMIT = summaryLimits;

export function statusGroup(status: string) {
  if (status === "Assigned") return "Assigned (users)";
  if (status === "Available") return "In stock";
  if (["Retired", "Decommissioned", "Disposed"].includes(status)) return "Retired";
  return "Other (repair, reserved, lost)";
}

function summaryValues(asset: SummaryAsset, hierarchy: Geography[]) {
  const geo = geographyFor(asset.location, hierarchy);
  return {
    region: geo.region || "Unclassified",
    country: geo.country || "Unclassified",
    state: geo.area || "Unclassified",
    place: geo.location || "Location not recorded",
    assetType: asset.assetType || "Not recorded",
    statusGroup: statusGroup(asset.status),
    status: asset.status === "Available" ? "In stock" : asset.status || "Not recorded",
    brand: asset.brand || "Not recorded",
    model: asset.model || "Not recorded",
    condition: asset.condition || "Not recorded",
  };
}

const peopleValues = (row: PeopleReportRow) => ({
  region: row.region, country: row.country, state: row.state, place: row.location, employmentType: row.employmentType,
});

/** Filter choices per field, narrowed by every *other* active filter (Country=Australia → only Australian states). Selected values stay listed. */
export function summaryFieldOptions(assets: SummaryAsset[], hierarchy: Geography[], filters: SummaryOptions["filters"] = {}) {
  return fieldOptions(assets.map(asset => summaryValues(asset, hierarchy)), assetFields, filters);
}

export function peopleSummaryFieldOptions(people: PeopleReportRow[], filters: SummaryOptions["filters"] = {}) {
  return fieldOptions(people.map(peopleValues), peopleFields, filters);
}

const summaryValue = (values: SummaryValues, field: SummaryField) => values[field] ?? "Not recorded";

function fieldOptions(records: SummaryValues[], fields: SummaryField[], filters: SummaryOptions["filters"]) {
  const active = Object.entries(filters).filter(([, values]) => values?.length) as Array<[SummaryField, string[]]>;
  const options = Object.fromEntries(fields.map((field) => [field, new Set<string>(filters[field] || [])])) as Record<SummaryField, Set<string>>;
  for (const values of records) {
    const failed = active.filter(([field, allowed]) => !allowed.includes(summaryValue(values, field)));
    if (failed.length > 1) continue;
    for (const field of fields) if (!failed.length || failed[0][0] === field) options[field].add(summaryValue(values, field));
  }
  return Object.fromEntries(fields.map((field) => [field, [...options[field]].sort((a, b) => a.localeCompare(b))])) as Partial<Record<SummaryField, string[]>>;
}

const compareLabels = (a: string[], b: string[]) => a.reduce((result, value, index) => result || value.localeCompare(b[index]), 0);

export function buildSummaryReport(assets: SummaryAsset[], hierarchy: Geography[], options: SummaryOptions): SummaryReport {
  return buildPivot(assets.map(asset => summaryValues(asset, hierarchy)), options);
}

export function buildPeopleSummaryReport(people: PeopleReportRow[], options: SummaryOptions): SummaryReport {
  return buildPivot(people.map(peopleValues), options);
}

function buildPivot(records: SummaryValues[], options: SummaryOptions): SummaryReport {
  const filters = Object.entries(options.filters).filter(([, values]) => values?.length) as Array<[SummaryField, string[]]>;
  const rowMap = new Map<string, { labels: string[]; counts: Map<string, number>; total: number }>();
  const columnMap = new Map<string, string[]>();
  for (const values of records) {
    if (!filters.every(([field, allowed]) => allowed.includes(summaryValue(values, field)))) continue;
    const labels = options.rows.map((field) => summaryValue(values, field));
    const columnLabels = options.columns.map((field) => summaryValue(values, field));
    const rowKey = JSON.stringify(labels), columnKey = JSON.stringify(columnLabels);
    columnMap.set(columnKey, columnLabels);
    const row = rowMap.get(rowKey) || { labels, counts: new Map<string, number>(), total: 0 };
    row.counts.set(columnKey, (row.counts.get(columnKey) || 0) + 1);
    row.total++;
    rowMap.set(rowKey, row);
  }
  const columns = [...columnMap.entries()].sort((a, b) => compareLabels(a[1], b[1]));
  const rows = [...rowMap.values()].sort((a, b) => compareLabels(a.labels, b.labels))
    .map((row) => ({ labels: row.labels, counts: columns.map(([key]) => row.counts.get(key) || 0), total: row.total }));
  return {
    rowHeaders: options.rows.map((field) => summaryFields[field]),
    columnHeaders: options.columns.length ? columns.map(([, labels]) => labels.join(" · ")) : [],
    rows: options.columns.length ? rows : rows.map((row) => ({ ...row, counts: [] })),
    columnTotals: options.columns.length ? columns.map((_, index) => rows.reduce((sum, row) => sum + row.counts[index], 0)) : [],
    total: rows.reduce((sum, row) => sum + row.total, 0),
  };
}

export function summaryQuery(options: SummaryOptions, type: SummaryType = "assets") {
  const query = new URLSearchParams({ format: "summary-xlsx", rows: options.rows.join(","), columns: options.columns.join(",") });
  if (type === "people") query.set("summaryType", type);
  for (const [field, values] of Object.entries(options.filters)) for (const value of values || []) query.append(`f_${field}`, value);
  return query;
}

/** Parses summaryQuery() output; returns null for unknown, duplicated, or too many fields. */
export function parseSummaryQuery(params: URLSearchParams, type: SummaryType = "assets"): SummaryOptions | null {
  const list = (name: string) => (params.get(name) || "").split(",").filter(Boolean);
  const rows = list("rows"), columns = list("columns"), used = [...rows, ...columns];
  const fields = summaryFieldsFor(type);
  if (rows.length > LIMIT.rows || columns.length > LIMIT.columns || new Set(used).size !== used.length
    || !used.every((field) => fields.includes(field as SummaryField))
    || summaryFieldKeys.some(field => !fields.includes(field) && params.has(`f_${field}`))) return null;
  const filters = Object.fromEntries(fields.map((field) => [field, params.getAll(`f_${field}`)]).filter(([, values]) => values.length));
  return { rows: rows as SummaryField[], columns: columns as SummaryField[], filters };
}

export function summaryFilterText(options: SummaryOptions, type: SummaryType = "assets") {
  const parts = Object.entries(options.filters).filter(([, values]) => values?.length)
    .map(([field, values]) => `${summaryFields[field as SummaryField]}: ${values!.join(", ")}`);
  return parts.length ? parts.join("; ") : type === "people" ? "All people" : "All assets";
}

/** Sheet rows for write-excel-file: filter line, blank line, header, body, totals. */
export function summarySheet(report: SummaryReport, options: SummaryOptions, type: SummaryType = "assets") {
  const bold = (value: string | number) => ({ value, fontWeight: "bold" as const });
  const pad = Math.max(report.rowHeaders.length, 1);
  return [
    [bold("Filters"), summaryFilterText(options, type)],
    [],
    ["S.No", ...(report.rowHeaders.length ? report.rowHeaders : [type === "people" ? "People" : "Assets"]), ...report.columnHeaders, "Total"].map(bold),
    ...report.rows.map((row, index) => [index + 1, ...(row.labels.length ? row.labels : ["All"]), ...row.counts, row.total]),
    [bold("Total"), ...Array(pad).fill(""), ...report.columnTotals.map(bold), bold(report.total)],
  ];
}

