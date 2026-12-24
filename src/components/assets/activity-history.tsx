"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronDown, Download, RefreshCw, Search } from "lucide-react";
import { activityTimestamp } from "@/lib/assets/activity-time";
import { activityExportLimit, categories, emptyFilters, type ActivityFilters, type ActivityResult, type ActivityRow } from "@/lib/assets/activity-filters";
import { sydneyDate } from "@/components/dashboard/warranty-summary";
import "./activity-history.css";

type Props = {
  query:string; setQuery:(query:string)=>void; open:(kind:string)=>void;
  audit:boolean; canAudit:boolean; canExport:boolean;
};
const periods = ["All dates","Today","Last 7 days","Last 30 days","This month","Custom dates"];
function range(period:string) {
  if (period === "All dates" || period === "Custom dates") return {from:"",to:""};
  const to = sydneyDate(new Date());
  const days = period === "Last 7 days" ? 6 : period === "Last 30 days" ? 29 : 0;
  const from = period === "This month" ? to.slice(0,8)+"01" : new Date(Date.parse(to)-days*86400000).toISOString().slice(0,10);
  return {from,to};
}

export function ActivityHistory({query,setQuery,open,audit,canAudit,canExport}:Props) {
  const [filters,setFilters] = useState(emptyFilters);
  const [period,setPeriod] = useState(periods[0]);
  const [attempt,refresh] = useState(0);
  const [position,setPosition] = useState({query,page:1});
  if (position.query !== query) setPosition({query,page:1});
  const page = position.page;
  const [response,setResponse] = useState<{key:string; data?:ActivityResult}>({key:""});
  const [exporting,setExporting] = useState(false);
  const [exportError,setExportError] = useState("");
  const encoded = encodeURIComponent(JSON.stringify(filters));
  const key = JSON.stringify([query,encoded,page,attempt,audit]);
  const invalid = query.length > 256 ? "Use up to 256 characters." :
    filters.to && filters.from > filters.to ? "The start date must be on or before the end date." : "";
  const current = response.key === key && !invalid;
  const result = current ? response.data : undefined;
  const url = "/api/assets?audit="+Number(audit)+"&format=";

  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(url+"activity&page="+page, {
          cache:"no-store",signal:controller.signal,
          headers:{"X-Activity-Search":encodeURIComponent(query),"X-Activity-Filters":encoded},
        });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!controller.signal.aborted) setResponse({key,data});
      } catch {
        if (!controller.signal.aborted) setResponse(old => ({...old,key,data:undefined}));
      }
    }, query ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key,query,encoded,url,page,invalid]);

  function update(next:Partial<ActivityFilters>) {
    setFilters({...filters,...next});
    setPosition({query,page:1});
    setExportError("");
  }
  async function download() {
    setExporting(true);
    setExportError("");
    try {
      const res = await fetch(url+"activity-xlsx", {cache:"no-store",
        headers:{"X-Activity-Search":encodeURIComponent(query),"X-Activity-Filters":encoded}});
      if (!res.ok) throw new Error();
      const href = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = href;
      link.download = "activity.xlsx";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(href),30000);
    } catch { setExportError("Export failed. Refresh and try again."); }
    finally { setExporting(false); }
  }
  const sites = response.data?.sites || [];
  const region = sites.filter(s=>!filters.region || filters.region === s.region);
  const country = region.filter(s=>!filters.country || filters.country === s.country);
  const state = country.filter(s=>!filters.area || filters.area === s.area);
  function select(label:string,field:keyof ActivityFilters,values:string[],reset:Partial<ActivityFilters> = {}) {
    const options = [...new Set([...values,filters[field]].filter(Boolean))].sort((a,b)=>a.localeCompare(b));
    return <label>{label}<select aria-label={label} value={filters[field]} onChange={e=>update({...reset,[field]:e.target.value})}>
      <option value="">All</option>{options.map(value=><option key={value}>{value}</option>)}
    </select></label>;
  }

  return <div className="activity-history">
    <div className="ah-tools">
      <div className="ah-tabs" role="group" aria-label="Activity categories">
        {categories.filter(c=>canAudit || (c!=="Employees" && c!=="Other")).map(category=>
          <button key={category} aria-pressed={filters.category===category}
            onClick={()=>update({category,action:""})}>{category}</button>)}
      </div>
      {canAudit && <Link className="row-link" href={audit?"/activity":"/activity?focus=audit"}>{audit?"Show all activity":"Audit log"}</Link>}
    </div>
    <div className="ah-panel">
      <div className="ah-search">
        <label className="filter"><Search size={18}/><input aria-label="Search activity" placeholder="Search activity…" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <button onClick={()=>{setQuery("");setPeriod(periods[0]);update(emptyFilters);}}>Clear all filters</button>
        <button onClick={()=>{refresh(attempt+1);setExportError("");}}><RefreshCw size={15}/>Refresh</button>
        {canExport && <button className="primary" disabled={!result?.total || result.total>activityExportLimit || exporting} onClick={download}><Download size={15}/>{exporting?"Exporting…":"Export Excel"}</button>}
      </div>
      <div className="ah-filters">
        <label>Period<select aria-label="Period" value={period} onChange={e=>{setPeriod(e.target.value);update(range(e.target.value));}}>
          {periods.map(p=><option key={p}>{p}</option>)}
        </select></label>
        {period==="Custom dates" && <>
          <label>From<input type="date" value={filters.from} onChange={e=>update({from:e.target.value})}/></label>
          <label>To<input type="date" value={filters.to} onChange={e=>update({to:e.target.value})}/></label>
        </>}
        {select("Action","action",response.data?.actions || [])}
        {select("Performed by","actor",response.data?.actors || [])}
        {select("Region","region",sites.map(s=>s.region),{country:"",area:"",site:""})}
        {select("Country","country",region.map(s=>s.country),{area:"",site:""})}
        {select("State","area",country.map(s=>s.area),{site:""})}
        {select("Site","site",state.map(s=>s.location))}
      </div>
      <small>Search by asset tag, serial number, employee, actor, date or notes.{canExport && " Excel includes all matching pages."}</small>
    </div>
    {exportError && <p role="alert">{exportError}</p>}
    {invalid ? <p role="alert">{invalid}</p> : !current ? <p role="status">Loading activity…</p> :
      !result ? <p role="alert">Activity unavailable. <button onClick={()=>refresh(attempt+1)}>Retry</button></p> : <>
        <div className="ah-counts" role="group" aria-label="Filtered activity totals">
          {Object.entries({"Matching events":result.total,Assigned:result.assigned,Returned:result.returned,Decommissioned:result.decommissioned})
            .map(([label,count])=><div key={label}><span>{label}</span><strong>{count.toLocaleString()}</strong></div>)}
        </div>
        {canExport && result.total>activityExportLimit && <p role="status">Narrow the filters to 10,000 events or fewer to export.</p>}
        {!result.rows.length ? <p role="status">No matching events.</p> :
          <div className="ah-list">
            <div className="ah-row ah-head">{["Action","Asset / record","Employee","Performed by","When (Sydney)","Site"].map(title=><strong key={title}>{title}</strong>)}</div>
            {result.rows.map(row=><EventDetails key={row.id} row={row} open={open}/>)}
          </div>}
        {(page>1 || result.more) && <nav className="pagination" aria-label="Activity pages">
          <button disabled={page===1} onClick={()=>setPosition({query,page:page-1})}>Previous</button>
          <strong>Page {page} of {Math.max(page,Math.ceil(result.total/25))}</strong>
          <button disabled={!result.more} onClick={()=>setPosition({query,page:page+1})}>Next</button>
        </nav>}
      </>}
  </div>;
}

function EventDetails({row,open}:{row:ActivityRow;open:Props["open"]}) {
  return <details>
    <summary className="ah-row">
      <strong><ChevronDown size={15}/>{row.action}</strong>
      <span>{row.assetTag}<small>{[row.assetType,row.serialNumber].filter(Boolean).join(" · ")}</small></span>
      <span data-title="Employee">{row.employeeName || "—"}</span>
      <span data-title="Performed by">{row.actorName}</span>
      <time dateTime={row.occurredAt}>{activityTimestamp(row.occurredAt)}</time>
      <span>{row.location || "Site not recorded"}</span>
    </summary>
    <div className="ah-detail">
      <strong>{row.category}</strong>
      {row.result && <span>Result · {row.result}</span>}
      {row.notes && !row.changes.length && <span>Notes · {row.notes}</span>}
      {row.changes.length>0 && <table>
        <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
        <tbody>{row.changes.map(change=><tr key={change.field}><th scope="row">{change.field}</th><td>{change.before}</td><td>{change.after}</td></tr>)}</tbody>
      </table>}
      <div className="ah-tools">
        {row.assetId && <Link className="row-link" href={"/assets/"+encodeURIComponent(row.assetId)}>View asset</Link>}
        {row.employeeId && <button onClick={()=>open("employee-details:"+row.employeeId)}>View employee</button>}
      </div>
    </div>
  </details>;
}
