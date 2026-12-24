"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Download, RefreshCw, RotateCcw, Star } from "lucide-react";
import { exportLimit, initialOptions, pageSize, periods, reports, validOptions,
  type Options, type ReportId, type Result } from "@/lib/reporting/operational-options";
import { ReportBars } from "./report-charts";
import "./operational-reports.css";

type Preset = {name:string; config:Options};
function saved(key:string):Preset[] {
  const entries=JSON.parse(localStorage.getItem(key) || "[]");
  if (!Array.isArray(entries) || !entries.every(item=>typeof item?.name==="string" && validOptions(item.config)))
    throw new Error("Invalid saved reports");
  return entries;
}

async function requestReport(config:Options,page:number,download:boolean,signal?:AbortSignal) {
  const response=await fetch("/api/operational-reports",{method:"POST",cache:"no-store",signal,
    headers:{"Content-Type":"application/json"},body:JSON.stringify({config,page,download})});
  if (!response.ok) throw new Error((await response.json()).error || "Report unavailable.");
  return response;
}

export function OperationalReports({canExport,report}:{canExport:boolean;report:ReportId}) {
  const [config,setConfig]=useState(()=>initialOptions(report));
  const [page,setPage]=useState(1);
  const [version,refresh]=useState(0);
  const [preview,setPreview]=useState<{key:string;report:ReportId;data?:Result;error?:string}>();
  const [views,setViews]=useState<{owner:string;list:Preset[]}>();
  const [name,setName]=useState("");
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const key=JSON.stringify([config,page,version]);
  const def=reports[config.report];
  const invalid=config.to && config.from>config.to;
  const current=preview?.key===key && !invalid;
  const data=current?preview?.data:undefined;
  const choices=preview?.report===config.report?preview.data:undefined;
  const owner=preview?.data?.owner;
  const storageKey=owner?"igt.operational-reports.v1."+owner:"";
  const presets=views?.owner===storageKey && storageKey ? views.list.filter(item=>item.config.report===report) : [];
  useEffect(()=>{
    if (!storageKey) return;
    const timer=setTimeout(()=>{
      try { setViews({owner:storageKey,list:saved(storageKey)}); }
      catch { setViews(undefined); setMessage("Saved reports are unavailable in this browser."); }
    },0);
    return ()=>clearTimeout(timer);
  },[storageKey]);

  useEffect(()=>{
    if (invalid) return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try {
        const response=await requestReport(config,page,false,controller.signal);
        const data:Result=await response.json();
        if (!controller.signal.aborted) setPreview({key,report:config.report,data});
      } catch (error) {
        if (!controller.signal.aborted) setPreview({key,report:config.report,error:error instanceof Error?error.message:"Report unavailable."});
      }
    },200);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[config,key,page,invalid]);

  function update(next:Partial<Options>) {
    setConfig({...config,...next});setPage(1);setMessage("");
  }
  function store(remove?:string) {
    if (!storageKey) return;
    try {
      const list=saved(storageKey);
      const label=name.trim();
      if (!remove && (!label || list.some(item=>item.config.report===report && item.name.toLowerCase()===label.toLowerCase()))) {
        setMessage("Enter a unique name for this view.");return;
      }
      const next=remove?list.filter(item=>item.config.report!==report || item.name!==remove):[...list,{name:label,config:{...config,query:""}}];
      localStorage.setItem(storageKey,JSON.stringify(next));
      setViews({owner:storageKey,list:next});setName("");setMessage(remove?"Saved view removed.":"View saved in this browser.");
    } catch {setMessage("Unable to update saved reports in this browser.");}
  }
  async function download() {
    setBusy(true);setMessage("");
    try {
      const response=await requestReport(config,1,true);
      const href=URL.createObjectURL(await response.blob());
      const link=document.createElement("a");
      link.href=href;link.download=config.report+"-"+data?.today+".xlsx";link.click();
      setTimeout(()=>URL.revokeObjectURL(href),30000);
    } catch (error) {setMessage(error instanceof Error?error.message:"Unable to download report.");}
    finally {setBusy(false);}
  }

  const columns=config.columns.length?config.columns:choices?.available || def.columns;
  function move(index:number,offset:number) {
    const next=[...columns];
    next.splice(index+offset,0,...next.splice(index,1));
    update({columns:next});
  }
  const filterCount=Object.values(config.filters).flat().length;
  return <section className="op-reports card" aria-label="Operational reports">
    <header>
      <div><h2>Report options</h2><p>Preview matching records and choose which columns to include.</p></div>
      {canExport && <button type="button" className="primary" onClick={download} disabled={busy || !data?.total || data.total>exportLimit}>
        <Download size={16}/>{busy?"Preparing…":"Export Excel"}</button>}
    </header>
    <div className="op-controls">
      {def.date && <label>{def.date}<select value={config.period} onChange={e=>update({period:e.target.value,from:"",to:""})}>
        {periods.map(p=><option key={p}>{p}</option>)}
      </select></label>}
      {config.period==="Custom dates" && <>
        <label>From<input type="date" value={config.from} onChange={e=>update({from:e.target.value})}/></label>
        <label>To<input type="date" value={config.to} onChange={e=>update({to:e.target.value})}/></label>
      </>}
      <label>Search records<input type="search" value={config.query} maxLength={200} placeholder="Search this report…" onChange={e=>update({query:e.target.value})}/></label>
      <button type="button" onClick={()=>update(initialOptions(config.report))}><RotateCcw size={15}/>Reset</button>
      <button type="button" onClick={()=>{setPage(1);refresh(v=>v+1);}}><RefreshCw size={15}/>Refresh</button>
    </div>
    <p>{def.note}</p>
    <div className="op-options">
      <details key={"filters"+config.report}><summary>Filters{filterCount?" · "+filterCount:""}</summary>
        <div className="op-fields">{Object.entries(choices?.options || {}).map(([field,values])=>{
          const selected=config.filters[field] || [];
          const options=[...new Set([...selected,...values])];
          if (!options.length) return null;
          return <fieldset key={field}><legend>{field}</legend><div>{options.map(value=>
            <label key={value}><input type="checkbox" checked={selected.includes(value)}
              onChange={e=>update({filters:{...config.filters,[field]:e.target.checked?[...selected,value]:selected.filter(v=>v!==value)}})}/>{value}</label>
          )}</div></fieldset>;
        })}</div>
        <button type="button" onClick={()=>update({filters:{}})}>Clear filters</button>
      </details>
      <details key={"columns"+config.report}><summary>Columns · {columns.length}</summary>
        <div className="op-columns">{[...columns,...(choices?.available || def.columns).filter(c=>!columns.includes(c))].map((c,index)=>
          <div key={c}>
            <label><input type="checkbox" checked={columns.includes(c)} disabled={columns.length===1 && columns[0]===c}
              onChange={e=>update({columns:e.target.checked?[...columns,c]:columns.filter(col=>col!==c)})}/>{c}</label>
            {columns.includes(c) && <>
              <button type="button" aria-label={"Move "+c+" earlier"} disabled={!index} onClick={()=>move(index,-1)}><ArrowUp size={14}/></button>
              <button type="button" aria-label={"Move "+c+" later"} disabled={index===columns.length-1} onClick={()=>move(index,1)}><ArrowDown size={14}/></button>
            </>}
          </div>)}</div>
        <button type="button" onClick={()=>update({columns:[]})}>Restore columns</button>
      </details>
      <details><summary>Saved reports · {presets.length}</summary>
        <p>Save the report type, dates, filters and columns for this account in this browser. Search text and results are excluded.</p>
        <div className="op-save">
          <input value={name} aria-label="Saved report name" maxLength={60} placeholder="Name this view" onChange={e=>setName(e.target.value)}/>
          <button type="button" disabled={!data || !name.trim()} onClick={()=>store()}><Star size={15}/>Save view</button>
        </div>
        {presets.map(item=><div className="op-save" key={item.name}>
          <button type="button" onClick={()=>update(item.config)}>{item.name} · {reports[item.config.report].title}</button>
          <button type="button" aria-label={"Remove "+item.name} onClick={()=>store(item.name)}>Remove</button>
        </div>)}
      </details>
    </div>
    {message && <p role="status">{message}</p>}
    {invalid?<p role="alert">The start date must be on or before the end date.</p>:!current?<p role="status">Updating preview…</p>:
      !data?<p role="alert">{preview?.error} <button type="button" onClick={()=>{setPage(1);refresh(v=>v+1);}}>Retry</button></p>:<>
        <div className="op-meta" role="status"><strong>{data.total.toLocaleString()} matching {data.total===1?"row":"rows"}</strong>
          <span>{data.range} · Sydney date {data.today}</span></div>
        {canExport && data.total>exportLimit && <p>Narrow the report to 10,000 rows or fewer to export.</p>}
        {data.total>0 && <ReportBars title={"Matching rows by "+data.breakdown.field.toLowerCase()}
          counts={data.breakdown.counts} total={data.total} />}
        {!data.rows.length?<p>{data.total?"Refresh or return to the first page.":"No records match this report and its filters."}</p>:
          <div className="op-scroll" tabIndex={0} role="region" aria-label="Report preview">
            <table><thead><tr>{data.columns.map(c=><th scope="col" key={c}>{c}</th>)}</tr></thead>
              <tbody>{data.rows.map((row,i)=><tr key={i}>{row.map((value,j)=><td key={j}>{value===""?"—":value}</td>)}</tr>)}</tbody>
            </table>
          </div>}
        {(page>1 || data.total>pageSize) && <nav className="pagination" aria-label="Report preview pages">
          <button type="button" disabled={page===1} onClick={()=>setPage(page-1)}>Previous</button>
          <span>Page {page} of {Math.max(page,Math.ceil(data.total/pageSize))}</span>
          <button type="button" disabled={page*pageSize>=data.total} onClick={()=>setPage(page+1)}>Next</button>
        </nav>}
      </>}
  </section>;
}
