"use client";

import { useMemo, useState, type DragEvent } from "react";
import { Download, GripVertical, X } from "lucide-react";
import { ReportBars } from "../reporting/report-charts";
import type { Geography } from "@/lib/dashboard/location-summary";
import type { PeopleReportRow } from "@/lib/reporting/people-report";
import {
  buildPeopleSummaryReport, buildSummaryReport, peopleSummaryFieldOptions, summaryFieldsFor, summaryFieldOptions, summaryFields, summaryLimits, summaryQuery,
  type SummaryAsset, type SummaryField, type SummaryOptions, type SummaryType,
} from "@/lib/reporting/summary-report";

type Zone = "rows" | "columns";
const PREVIEW_ROWS = 200;
const presets: Array<{ label: string; options: SummaryOptions }> = [
  { label: "Asset type by place & status", options: { rows: ["assetType"], columns: ["place", "statusGroup"], filters: {} } },
  { label: "Laptops by country, state, place", options: { rows: ["country", "state", "place"], columns: ["statusGroup"], filters: { assetType: ["Laptop"] } } },
  { label: "Totals by region & asset type", options: { rows: ["region", "assetType"], columns: [], filters: {} } },
];
const peoplePresets: typeof presets = [
  { label: "People by region", options: { rows: ["region"], columns: [], filters: {} } },
  { label: "People by employment type", options: { rows: ["employmentType"], columns: ["region"], filters: {} } },
];

export function SummaryReportBuilder({ assets, peopleRows, type, locationHierarchy, canExport }: {
  assets: SummaryAsset[];
  peopleRows: PeopleReportRow[];
  type: SummaryType;
  locationHierarchy: Geography[];
  canExport: boolean;
}) {
  const [configurations, setConfigurations] = useState({ assets: presets[0].options, people: peoplePresets[0].options });
  const options = configurations[type];
  const setOptions = (update: (current: SummaryOptions) => SummaryOptions) =>
    setConfigurations(current => ({ ...current, [type]: update(current[type]) }));
  const [dragging, setDragging] = useState<SummaryField | null>(null);
  const isPeople = type === "people";
  const fields = summaryFieldsFor(type);
  const fieldOptions = useMemo(() => isPeople ? peopleSummaryFieldOptions(peopleRows, options.filters)
    : summaryFieldOptions(assets, locationHierarchy, options.filters), [isPeople, peopleRows, assets, locationHierarchy, options.filters]);
  const report = useMemo(() => isPeople ? buildPeopleSummaryReport(peopleRows, options)
    : buildSummaryReport(assets, locationHierarchy, options), [isPeople, peopleRows, assets, locationHierarchy, options]);
  const unused = fields.filter((field) => !options.rows.includes(field) && !options.columns.includes(field));
  const activeFilters = Object.values(options.filters).filter((values) => values?.length).length;

  const place = (field: SummaryField, zone: Zone | null) => setOptions((current) => {
    if (zone && !current[zone].includes(field) && current[zone].length >= summaryLimits[zone]) return current;
    const rows = current.rows.filter((value) => value !== field), columns = current.columns.filter((value) => value !== field);
    if (zone === "rows") rows.push(field);
    if (zone === "columns") columns.push(field);
    return { ...current, rows, columns };
  });
  const moveEarlier = (zone: Zone, index: number) => setOptions((current) => {
    const list = [...current[zone]];
    [list[index - 1], list[index]] = [list[index], list[index - 1]];
    return { ...current, [zone]: list };
  });
  const toggleFilter = (field: SummaryField, value: string) => setOptions((current) => {
    const values = current.filters[field] || [];
    return { ...current, filters: { ...current.filters, [field]: values.includes(value) ? values.filter((item) => item !== value) : [...values, value] } };
  });
  // Presets name values like "Laptop"; map them to this company's spelling ("Laptops", "laptop"). No match keeps the value, so the preview shows "No assets match".
  const applyPreset = (preset: SummaryOptions) => {
    const allOptions = isPeople ? peopleSummaryFieldOptions(peopleRows) : summaryFieldOptions(assets, locationHierarchy);
    setOptions(() => ({
      ...preset,
      filters: Object.fromEntries(Object.entries(preset.filters).map(([field, values]) => {
        const matches = (allOptions[field as SummaryField] || []).filter((option) => values!.some((value) => option.toLowerCase().startsWith(value.toLowerCase())));
        return [field, matches.length ? matches : values!];
      })),
    }));
  };
  const drop = (zone: Zone | null) => (event: DragEvent) => {
    event.preventDefault();
    const field = event.dataTransfer.getData("text/plain") as SummaryField;
    if (fields.includes(field)) place(field, zone);
    setDragging(null);
  };
  const dropTarget = (zone: Zone | null) => ({
    onDragOver: (event: DragEvent) => event.preventDefault(),
    onDrop: drop(zone),
    "data-dragging": dragging ? "true" : undefined,
  });
  const chip = (field: SummaryField, zone: Zone | null, index = 0) => (
    <li key={field} className="summary-chip" draggable
      onDragStart={(event) => { event.dataTransfer.setData("text/plain", field); setDragging(field); }}
      onDragEnd={() => setDragging(null)}>
      <GripVertical size={14} aria-hidden="true" />
      <span>{summaryFields[field]}</span>
      {zone === null ? <>
        <button type="button" onClick={() => place(field, "rows")} disabled={options.rows.length >= summaryLimits.rows} aria-label={`Add ${summaryFields[field]} to rows`}>+ Rows</button>
        <button type="button" onClick={() => place(field, "columns")} disabled={options.columns.length >= summaryLimits.columns} aria-label={`Add ${summaryFields[field]} to columns`}>+ Columns</button>
      </> : <>
        {index > 0 && <button type="button" onClick={() => moveEarlier(zone, index)} aria-label={`Move ${summaryFields[field]} earlier`}>↑</button>}
        <button type="button" onClick={() => place(field, null)} aria-label={`Remove ${summaryFields[field]}`}><X size={13} /></button>
      </>}
    </li>
  );

  return (
    <section className="report-builder summary-builder card" aria-labelledby="summary-report-title">
      <div>
        <h2 id="summary-report-title">Summary report (pivot)</h2>
        <p>Drag fields into <strong>Rows</strong> or <strong>Columns</strong> (or use the buttons), pick filters, check the preview, then download Excel.</p>
      </div>

      <div className="summary-presets" role="group" aria-label="Quick start">
        <span>Quick start:</span>
        {(isPeople ? peoplePresets : presets).map((preset) => <button key={preset.label} type="button" className="button" onClick={() => applyPreset(preset.options)}>{preset.label}</button>)}
      </div>

      <div className="summary-zones">
        <div className="summary-zone" {...dropTarget(null)}>
          <h3>Fields</h3>
          <ul>{unused.map((field) => chip(field, null))}</ul>
          {!unused.length && <small>All fields are in use.</small>}
        </div>
        {(["rows", "columns"] as const).map((zone) => (
          <div key={zone} className="summary-zone target" {...dropTarget(zone)}>
            <h3>{zone === "rows" ? "Rows" : "Columns"} <small>(up to {summaryLimits[zone]})</small></h3>
            <ul>{options[zone].map((field, index) => chip(field, zone, index))}</ul>
            {!options[zone].length && <small>{zone === "rows" ? "Drop a field here to group rows." : "Drop a field here to split counts into columns."}</small>}
          </div>
        ))}
      </div>

      <div className="summary-filters">
        <h3>Filters {activeFilters ? <button type="button" className="table-action" onClick={() => setOptions((current) => ({ ...current, filters: {} }))}>Clear all</button> : null}</h3>
        <div>
          {fields.map((field) => {
            const selected = options.filters[field] || [];
            const values = fieldOptions[field] || [];
            return (
              <details key={field}>
                <summary>{summaryFields[field]}: <strong>{selected.length ? `${selected.length} selected` : "All"}</strong></summary>
                <div role="group" aria-label={`${summaryFields[field]} filter`}>
                  {values.map((value) => (
                    <label key={value}>
                      <input type="checkbox" checked={selected.includes(value)} onChange={() => toggleFilter(field, value)} />
                      {value}
                    </label>
                  ))}
                  {!values.length && <small>No values recorded.</small>}
                </div>
              </details>
            );
          })}
        </div>
      </div>

      <div className="summary-result-head">
        <p aria-live="polite">
          <strong>{report.total}</strong> {isPeople ? "people" : "assets"} in {report.rows.length} rows
          {options.rows.length + options.columns.length ? ` · Rows: ${options.rows.map((field) => summaryFields[field]).join(", ") || "none"}; Columns: ${options.columns.map((field) => summaryFields[field]).join(", ") || "none"}` : ""}
        </p>
        {canExport
          ? <a className="button primary" href={`/api/assets?${summaryQuery(options, type)}`} download><Download size={16} />Download Excel</a>
          : <span className="error">You do not have permission to export reports.</span>}
      </div>

      {report.total>0 && (report.rowHeaders.length>0 || report.columnHeaders.length>0) && <div className="rc-plots">
        {!!report.rowHeaders.length && <ReportBars title={report.rowHeaders.join(" / ")} total={report.total}
          counts={report.rows.map(row=>[row.labels.join(" / "),row.total])}/>}
        {!!report.columnHeaders.length && <ReportBars title={options.columns.map(field=>summaryFields[field]).join(" / ")} total={report.total}
          counts={report.columnHeaders.map((label,i)=>[label,report.columnTotals[i]])}/>}
      </div>}
      {report.total ? (
        <div className="summary-table">
          <table>
            <thead>
              <tr>
                <th scope="col">S.No</th>
                {(report.rowHeaders.length ? report.rowHeaders : [isPeople ? "People" : "Assets"]).map((header) => <th key={header} scope="col">{header}</th>)}
                {report.columnHeaders.map((header) => <th key={header} scope="col" className="num">{header}</th>)}
                <th scope="col" className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.slice(0, PREVIEW_ROWS).map((row, index) => (
                <tr key={row.labels.join("\u0000") || "all"}>
                  <td>{index + 1}</td>
                  {(row.labels.length ? row.labels : ["All"]).map((label, cell) => <th key={cell} scope="row">{label}</th>)}
                  {row.counts.map((count, cell) => <td key={cell} className="num">{count}</td>)}
                  <td className="num"><strong>{row.total}</strong></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={1 + Math.max(report.rowHeaders.length, 1)}>Total</th>
                {report.columnTotals.map((count, cell) => <td key={cell} className="num">{count}</td>)}
                <td className="num">{report.total}</td>
              </tr>
            </tfoot>
          </table>
          {report.rows.length > PREVIEW_ROWS && <p className="activity-limit">Showing the first {PREVIEW_ROWS} of {report.rows.length} rows. The Excel download has all rows.</p>}
        </div>
      ) : <p className="detail-empty">{isPeople ? "No people match these filters." : "No assets match these filters."}</p>}
    </section>
  );
}
