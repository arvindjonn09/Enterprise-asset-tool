"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Download, FileText, RotateCcw } from "lucide-react";
import Link from "next/link";
import { ReportCharts } from "../reporting/report-charts";
import type { Data } from "./assets-page";
import { assetUsesPlace } from "@/lib/assets/desktop-register";
import { assetReportColumns, assetReportGeography, assetReportSheet, assetStatusLabel, buildAssetReportRows } from "@/lib/reporting/asset-report";
import { filterPeopleReport, peopleReportEmploymentTypes, peopleReportSheets, type PeopleReportRow } from "@/lib/reporting/people-report";
import type { SummaryType } from "@/lib/reporting/summary-report";

const empty = {
  region: "", country: "", state: "", location: "", assetType: "", brand: "", model: "", status: "",
  employmentType: "", deviceStatus: "", deviceCount: "",
};
type Selection = { filters: typeof empty; hidden: string[]; devices: boolean };
const initial: Selection = { filters: empty, hidden: [], devices: true };
function useSelections() {
  return useState({ assets: initial, people: initial });
}
const Choices = createContext<ReturnType<typeof useSelections> | null>(null);

// Keep choices while navigating within Reports. Never store results or personal details in browser storage.
export function ReportSelections({ children }: {children: ReactNode}) {
  return <Choices.Provider value={useSelections()}>{children}</Choices.Provider>;
}

const fields = {
  region: "Region", country: "Country", state: "State", location: "Location",
  assetType: "Asset type", brand: "Brand", model: "Model", status: "Status",
  employmentType: "Employment type", deviceStatus: "Device status", deviceCount: "Current device count",
};
const geography = ["region","country","state","location"] as const;
const assetKeys = ["assetType","brand","model","status"] as const;
const peopleKeys = ["employmentType","deviceStatus","deviceCount"] as const;
const unique = (items: string[]) => [...new Set(items.filter(Boolean))].sort((a,b)=>a.localeCompare(b, "en", {numeric:true}));

export function ReportBuilder({ type, data, people, overview }: { overview?: boolean; type: SummaryType; data: Data; people: PeopleReportRow[] }) {
  const local = useSelections();
  const [choices, setChoices] = useContext(Choices) || local;
  const {filters, hidden, devices} = choices[type];
  const update = (patch: Partial<Selection>) => setChoices(prev=>({...prev,[type]:{...prev[type],...patch}}));
  const isPeople = type === "people";
  const hierarchy = data.referenceData.locationHierarchy;
  const assets = useMemo(()=> {
    if (isPeople) return [];
    const sites = new Map([...new Set(data.assets.map(row=>row.location))].map(name=>[name,assetReportGeography(name, hierarchy || [])]));
    return data.assets.map(row=>({...sites.get(row.location)!, assetType:row.assetType, brand:row.brand, model:row.model, status:row.status}));
  }, [data.assets, hierarchy, isPeople]);

  const keys = isPeople ? [...geography, ...peopleKeys] : [...geography, ...assetKeys];
  const options: Partial<Record<keyof typeof fields, string[]>> = {};
  function narrow<K extends keyof typeof fields>(rows: Record<K, string | number>[], keys: readonly K[]) {
    for (const key of keys) {
      options[key] = unique(rows.map(row=>String(row[key] ?? "")).filter(value=>
        key!=="employmentType" || peopleReportEmploymentTypes.some(name=>name===value)));
      if (filters[key]) rows = rows.filter(row=>String(row[key])===filters[key]);
    }
  }
  if (isPeople) narrow(people, [...geography, ...peopleKeys]);
  else narrow(assets, [...geography, ...assetKeys]);
  const matches = useMemo(()=>isPeople
    ? { people: filterPeopleReport(people, filters) }
    : { assets: buildAssetReportRows(data.assets, filters, data, hierarchy) },
    [isPeople, data, filters, hierarchy, people]);
  const count = (matches.people || matches.assets).length;
  const active = keys.filter(key=>filters[key]);
  const fieldsPanel = (
      <div className="rc-fields">
        {keys.map(key=><label key={key}><span>{fields[key]}</span>
          <select name={key} value={filters[key]} onChange={e=>{
            const next = {...filters,[key]:e.target.value};
            // Clear dependent choices only. Keep independent restrictions even if they yield no matches.
            if (key==="region") next.country="";
            if (key==="region" || key==="country") next.state="";
            if (key==="region" || key==="country" || key==="state") next.location="";
            if (key==="assetType") next.brand="";
            if (key==="assetType" || key==="brand") next.model="";
            if (key==="deviceStatus") next.deviceCount="";
            update({filters:next});
          }}>
            <option value="">All</option>
            {unique([...(options[key] || []),filters[key]]).map(value=><option key={value} value={value}>
              {key==="status"?assetStatusLabel(value):value}
            </option>)}
          </select></label>)}
      </div>
  );
  const renderDashboard = (action?: ReactNode) => <section className="report-builder card">
    <div className="rc-head">
      <h2>{overview ? (isPeople ? "Device assignments" : "Inventory at a glance") : "Filters"}</h2>
      <div className="rc-actions">
        {!!active.length && <button type="button" onClick={()=>update({filters:empty})}><RotateCcw size={16}/>Clear filters</button>}
        {action}
        {overview && <Link className="button primary" href={"/reports/"+type}>View {isPeople ? "people" : "assets"}</Link>}
      </div>
    </div>
    {overview ? <details><summary>Filters ({active.length})</summary>{fieldsPanel}</details> : fieldsPanel}
    {!!active.length && <div className="rc-actions">{active.map(key=>
      <button key={key} type="button" aria-label={"Remove "+fields[key]+" filter, "+(key==="status"?assetStatusLabel(filters[key]):filters[key])} onClick={()=>update({filters:{...filters,[key]:""}})}>
        {fields[key]} · {key==="status"?assetStatusLabel(filters[key]):filters[key]} ×
      </button>)}</div>}
    {count ? <>
      <ReportCharts {...matches} filters={filters} onFilter={(field,value)=>update({filters:{...filters,[field]:value}})}/>
      <p>Select a bar to filter, or select it again to remove that filter. Percentages use all matching {isPeople?"people":"assets"}.</p>
    </> : overview && <p role="status">{active.length ? "No records match these filters." : "No records available."}</p>}
  </section>;
  if (overview) return renderDashboard();

  const sheet = matches.people ? peopleReportSheets(matches.people.slice(0,50), [], false)[0]
    : assetReportSheet(matches.assets.slice(0,50), matches.assets.some(row=>assetUsesPlace(row.assetType)) || (!count && assetUsesPlace(filters.assetType)));
  const [header, ...rows] = sheet.data;
  const headers = header.map(cell=>typeof cell === "object" ? cell.value : String(cell));
  const shown = headers.filter(name=>!hidden.includes(name));
  const params = new URLSearchParams({ reportType:type });
  for (const key of keys) if (filters[key]) params.set(key,filters[key]);
  const pdf = "/api/assets?format=pdf&"+params;
  if (shown.length !== headers.length) shown.forEach(name=>params.append("column",name));
  if (isPeople && !devices) params.set("devices","0");
  const excelAction = data.permissions.canExport && count > 0 && shown.length > 0 && (
    <a className="button primary" href={"/api/assets?format=xlsx&"+params} download><Download size={16}/>Download Excel</a>
  );

  return <>
    {renderDashboard(excelAction)}
    <section className="report-builder card">
      <div className="rc-head">
        <div className="rc-actions"><h2>Report preview</h2><strong className="rc-count" role="status">{count.toLocaleString()} matching {count===1?"record":"records"}</strong></div>
        {data.permissions.canExport && count>0 && <div className="rc-actions">
          <a className="button" href={pdf} download><FileText size={16}/>Standard PDF</a>
          {excelAction}
        </div>}
      </div>
      {!data.permissions.canExport && <p>You do not have permission to export reports.</p>}
      <details><summary>Choose Excel columns ({shown.length} of {headers.length})</summary>
        <div className="rc-checks">{headers.map(name=><label key={name}>
          <input type="checkbox" checked={shown.includes(name)} disabled={shown.length===1 && shown.includes(name)}
            onChange={e=>update({hidden:e.target.checked?hidden.filter(h=>h!==name):[...hidden,name]})}/>{name}</label>)}
        </div>
        <div className="rc-actions">
          <button onClick={()=>update({hidden:[]})}>Select all columns</button>
          {!isPeople && <button onClick={()=>update({hidden:assetReportColumns.filter(h=>!["Asset Type","Brand","Model","Serial Number"].includes(h))})}>Type, brand, model &amp; serial only</button>}
        </div>
        <p>Column choices apply to the preview and the first Excel worksheet. PDF uses the standard layout.</p>
      </details>
      {isPeople && <div className="rc-checks"><label><input type="checkbox" checked={devices} onChange={e=>update({devices:e.target.checked})}/>
        Include Current devices worksheet with employee names, IDs, emails and device details</label></div>}
      {!count ? <p>No records match these filters.</p> : !shown.length ? <p>Choose a column to preview this report.</p> :
        <div className="rc-scroll" role="region" aria-label="Report results" tabIndex={0}>
          <table><thead><tr>{shown.map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>{rows.map((row,i)=><tr key={i}>{row.map((cell,j)=>hidden.includes(headers[j])?null:
              <td key={j}>{typeof cell==="object"?cell.value:cell}</td>)}</tr>)}</tbody>
          </table>
        </div>}
      {count>50 && <p>Showing the first 50 records. Downloads include all matching records.</p>}
    </section>
  </>;
}
