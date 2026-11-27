"use client";

import { useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { workforceSummary, type WorkforceCount, type WorkforceType } from "@/lib/dashboard/workforce-summary";
import type { OverviewData, Scope } from "@/lib/dashboard/location-summary";
import "./workforce-overview.css";

const number = (value: number) => value.toLocaleString();
const share = (value: number, total: number) => `${(total ? value / total * 100 : 0).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;

function Donut({ rows, title, selected, small = false, onSelect }: { rows: WorkforceCount[]; title: string; selected?: string; small?: boolean; onSelect?: (label: string) => void }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  let offset = 0;
  const slices = [];
  for (const row of rows) {
    const length = total ? row.count / total * 100 : 0;
    slices.push({ row, length, start: offset }); offset += length;
  }
  const selectWithKeyboard = (event: KeyboardEvent<SVGCircleElement>, label: string) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect?.(label); }
  };
  return <figure className={`eo-wf-chart${small ? " eo-wf-chart-small" : ""}`}>
    <svg viewBox="0 0 312 312" role={onSelect ? "group" : "img"} aria-label={`${title}: ${number(total)} active employees`}>
      <circle className="eo-wf-track" cx="156" cy="156" r="110" fill="none" strokeWidth="38" />
      {slices.map(({ row, length, start }, index) => {
        return row.count > 0 ? <circle key={row.label} className={`eo-wf-slice eo-wf-series-${index % 6}${selected && selected !== row.label ? " eo-wf-dim" : ""}`} cx="156" cy="156" r="110" fill="none" strokeWidth="38" pathLength="100" strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={-start} transform="rotate(-90 156 156)" role={onSelect ? "button" : undefined} tabIndex={onSelect ? 0 : undefined} aria-label={`${row.label}: ${number(row.count)} active employees, ${share(row.count, total)}`} aria-pressed={onSelect && selected ? selected === row.label : undefined} onClick={onSelect ? () => onSelect(row.label) : undefined} onKeyDown={onSelect ? event => selectWithKeyboard(event, row.label) : undefined}>
          <title>{row.label}: {number(row.count)} ({share(row.count, total)})</title>
        </circle> : null;
      })}
      <g className="eo-wf-center" aria-hidden="true"><text x="156" y="145" className="eo-wf-chart-label">{small ? "Countries" : title}</text><text x="156" y="185" className="eo-wf-chart-number">{number(total)}</text><text x="156" y="207" className="eo-wf-chart-subtitle">Active employees</text></g>
    </svg>
    <figcaption>{title} · {number(total)} active {total === 1 ? "employee" : "employees"}</figcaption>
  </figure>;
}

function Legend({ rows, selected, onSelect, buttonRefs }: { rows: WorkforceCount[]; selected?: string; onSelect?: (label: string) => void; buttonRefs?: RefObject<Map<string, HTMLButtonElement>> }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return <ul className="eo-wf-legend">{rows.map((row, index) => <li key={row.label}>
    {onSelect ? <button type="button" ref={element => { if (element) buttonRefs?.current.set(row.label, element); else buttonRefs?.current.delete(row.label); }} disabled={!row.count} aria-pressed={selected ? selected === row.label : undefined} aria-label={`Explore ${row.label}: ${number(row.count)} active employees`} onClick={() => onSelect(row.label)}>
      <span className={`eo-wf-dot eo-wf-series-${index % 6}`} aria-hidden="true" /><span>{row.label}</span><strong>{number(row.count)}</strong><small>{share(row.count, total)}</small><span aria-hidden="true">›</span>
    </button> : <div className="eo-wf-country-row"><span className={`eo-wf-dot eo-wf-series-${index % 6}`} aria-hidden="true" /><span>{row.label}</span><strong>{number(row.count)}</strong><small>{share(row.count, total)}</small></div>}
  </li>)}</ul>;
}

export function WorkforceOverview({ data, scope }: { data: OverviewData; scope: Scope }) {
  const summary = workforceSummary(data, scope);
  const [employment, setEmployment] = useState<WorkforceType | null>(null);
  const [regionName, setRegionName] = useState<string | null>(null);
  const type = summary.groups.find(group => group.label === employment);
  const region = type?.regions.find(region => region.label === regionName);
  const currentCrumb = useRef<HTMLButtonElement>(null);
  const countryHeading = useRef<HTMLHeadingElement>(null);
  const legendButtons = useRef(new Map<string, HTMLButtonElement>());
  const focusAfterRender = (country = false) => requestAnimationFrame(() => (country ? countryHeading.current : currentCrumb.current)?.focus({ preventScroll: true }));
  const select = (label: string) => {
    if (!employment) { setEmployment(label as WorkforceType); setRegionName(null); focusAfterRender(); }
    else { setRegionName(label); focusAfterRender(true); }
  };
  const reset = () => { setEmployment(null); setRegionName(null); focusAfterRender(); };
  const closeCountry = () => { const previous = regionName; setRegionName(null); requestAnimationFrame(() => { if (previous) legendButtons.current.get(previous)?.focus({ preventScroll: true }); }); };
  const rows = type ? type.regions : summary.groups;
  return <div className="eo-panel eo-workforce" aria-labelledby="eo-workforce-title">
    <header><div><h3 id="eo-workforce-title">People, across your organisation</h3><p>Full-time and contractor headcount. Explore employment type, region and country.</p></div><span className="eo-wf-scope">Active employees only</span></header>
    <nav className="eo-wf-breadcrumbs" aria-label="Workforce drill-down">
      <button type="button" ref={!employment ? currentCrumb : undefined} aria-current={!employment ? "step" : undefined} onClick={reset}>All people</button>
      {type && <><span aria-hidden="true">›</span><button type="button" ref={!region ? currentCrumb : undefined} aria-current={!region ? "step" : undefined} onClick={() => { setRegionName(null); focusAfterRender(); }}>{type.label}</button></>}
      {region && <><span aria-hidden="true">›</span><button type="button" ref={currentCrumb} aria-current="step">{region.label}</button></>}
    </nav>
    <div className="eo-wf-toolbar"><p>{!summary.total ? "No active Full-time or Contractor employees match these filters." : !type ? "Choose an employment type to explore its regions." : !type.count ? `No active ${type.label.toLowerCase()} employees match these filters.` : region ? "The selected region stays highlighted. Compare its countries alongside it." : "Choose a region to see its countries."}</p>{employment && <button type="button" onClick={() => { if (region) { setRegionName(null); focusAfterRender(); } else reset(); }}>← Back one level</button>}</div>
    <div className="eo-wf-grid">
      <div className="eo-wf-main"><Donut rows={rows} title={type?.label || "All people"} selected={region?.label} onSelect={select} /><Legend rows={rows} selected={region?.label} onSelect={select} buttonRefs={legendButtons} /></div>
      <aside className="eo-wf-detail" aria-label="Country breakdown">
        {region ? <><div className="eo-wf-detail-header"><span>Country breakdown</span><button type="button" onClick={closeCountry} aria-label="Close country breakdown">Close ×</button></div><h4 ref={countryHeading} tabIndex={-1}>{region.label}</h4><p>{type?.label} · {number(region.count)} active {region.count === 1 ? "employee" : "employees"}</p><div className="eo-wf-country"><Donut rows={region.countries} title={`${region.label} countries`} small /><Legend rows={region.countries} /></div>{!region.count && <p className="eo-empty">No active employees in this region for the selected employment type.</p>}</> : <><p className="eo-wf-kicker">A clearer view, one level at a time</p><h4>{type ? "Now choose a region." : "Start with your people."}</h4><p>Keep the regional picture visible while comparing its countries.</p><ol><li>Employment type<small>Full-time or Contractor</small></li><li>Regional split<small>Across the selected geographic scope</small></li><li>Country detail<small>A smaller chart appears here</small></li></ol></>}
      </aside>
    </div>
    <footer><span>Each active employee is counted once. Equipment allocation does not change headcount.</span><span>{number(summary.excluded)} active {summary.excluded === 1 ? "employee in another classification is" : "employees in other classifications are"} excluded. Unrecorded countries appear as Unclassified.</span></footer>
  </div>;
}
