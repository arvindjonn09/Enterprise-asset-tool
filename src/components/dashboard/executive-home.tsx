"use client";

import Link from "next/link";
import {usePathname,useRouter,useSearchParams} from "next/navigation";
import {useEffect,useState,type DragEvent,type ReactNode} from "react";
import {Printer,Archive,ArrowDown,ArrowUp,ArrowUpRight,Download,EyeOff,GripVertical,Package,PackageCheck,RefreshCw,RotateCcw,Settings2,UserRound} from "lucide-react";
import {DashboardConfidence} from "./dashboard-confidence";
import {CountryOverview} from "./country-overview";
import {UserOverview} from "./user-overview";
import {overviewQuery,readOverviewScope,type OverviewMode} from "@/lib/dashboard/user-priorities";
import {laptopDemand,laptopGaps,equipmentReadiness,overviewSnapshot,geographyFor,inScope,type OverviewData,type Scope} from "./executive-overview";
import {matchesOverviewScope,overviewAssetTypes,overviewGeographies,overviewLocationSummary,overviewRegions,overviewCountry,overviewGeography,overviewOptions,overviewState,type LocationSummaryType} from "@/lib/dashboard/location-summary";
import {warrantyDue,getWarrantySummary,sydneyDate} from "./warranty-summary";
import {regionSummary} from "@/lib/dashboard/region-summary";
import "./executive-home.css";

type Onboarding={id:string;employeeId:string;employeeName:string;joiningDate:string;laptopType:string;location:string;status:string;missingFields:string;assetTag:string};
type Offboarding={id:string;data:{employeeName:string;location:string};endDate:string;status:string;reminderDue:boolean;items:Array<{received:number|null}>};
type Movement={onboardings:Onboarding[];offboardings:Offboarding[];onFailed:boolean;offFailed:boolean};
type SectionId="today"|"people"|"fleet"|"laptops";
type Layout={order:SectionId[];hidden:SectionId[]};

const whole=(n:number)=>Math.round(n).toLocaleString();
const sentence=(value:string)=>{const text=value.replaceAll("_"," ").toLowerCase();return text.charAt(0).toUpperCase()+text.slice(1);};
const percent=(n:number)=>`${Math.round(n)}%`;
const dayMs=86400000;
const addDays=(date:string,days:number)=>new Date(Date.parse(`${date.slice(0,10)}T00:00:00Z`)+days*dayMs).toISOString().slice(0,10);
const daysBetween=(from:string,to:string)=>Math.round((Date.parse(`${to.slice(0,10)}T00:00:00Z`)-Date.parse(`${from.slice(0,10)}T00:00:00Z`))/dayMs);
const shortDate=(date:string)=>/^\d{4}-\d{2}-\d{2}/.test(date)?new Intl.DateTimeFormat("en-AU",{day:"numeric",month:"short",timeZone:"UTC"}).format(new Date(`${date.slice(0,10)}T00:00:00Z`)):"date not recorded";
const activityTone=(action:string)=>/return/i.test(action)?"st-available":/repair/i.test(action)?"st-repair":/lost|stolen|decommission|dispos/i.test(action)?"st-loss":"st-assigned";
const sectionNames:Record<SectionId,string>={today:"Today",people:"Inventory & readiness",fleet:"Global distribution",laptops:"Assets and users by location"};
const defaultLayout:Layout={order:["today","people","fleet","laptops"],hidden:[]};
const defaultScope:Scope={region:"",country:"",area:"",site:""};
const defaultLocationScope:Scope={region:"",country:"",area:"",site:""};
// missingFields is stored as a JSON array of field keys, e.g. ["managerEmail"].
const missingList=(value:string)=>{try{const list=JSON.parse(value||"[]");return Array.isArray(list)?list.map(item=>sentence(String(item).replace(/([a-z])([A-Z])/g,"$1 $2"))):[];}catch{return value?[value]:[];}};
const onboardingSteps=["received","asset_assigned","ready","dispatched"];
// ponytail: layout and scope live in this browser's localStorage, not the user's account. Move to a user preference API if people need them across devices.
const layoutKey="igt-home-layout",scopeKey="igt-home-scope";
function stored<T>(key:string,valid:(value:unknown)=>value is T):T|null{try{const value=JSON.parse(localStorage.getItem(key)||"null");return valid(value)?value:null;}catch{return null;}}
function store(key:string,value:unknown){try{localStorage.setItem(key,JSON.stringify(value));}catch{}}
const isLayout=(value:unknown):value is Layout=>{const v=value as Layout;return Array.isArray(v?.order)&&Array.isArray(v?.hidden)&&(v.order.length===3||v.order.length===defaultLayout.order.length)&&new Set(v.order).size===v.order.length&&new Set(v.hidden).size===v.hidden.length&&defaultLayout.order.slice(0,3).every(id=>v.order.includes(id))&&v.order.every(id=>defaultLayout.order.includes(id))&&v.hidden.every(id=>v.order.includes(id));};
const isScope=(value:unknown):value is Scope=>{const v=value as Scope;return !!v&&["region","country","area","site"].every(key=>typeof (v as Record<string,unknown>)[key]==="string");};

function Count({value,format=whole}:{value:number;format?:(n:number)=>string}){
  return <span>{format(value)}</span>;
}
function Card({title,subtitle,links,children,className="",newTab=false}:{title:ReactNode;subtitle?:string;links:Array<[string,string]>;children:ReactNode;className?:string;newTab?:boolean}){
  return <div className={`eo-panel ${className}`}><header><div><h3>{title}</h3>{subtitle&&<p>{subtitle}</p>}</div><nav>{links.map(([href,label])=><Link key={href} href={href} {...(newTab?{target:"_blank",rel:"noopener"}:{})} aria-label={`${label}: ${typeof title==="string"?title:""}`}>{label}<ArrowUpRight size={14}/></Link>)}</nav></header>{children}</div>;
}

export function ExecutiveHome({data,open,mode="asset"}:{data:OverviewData;open?:(value:string)=>void;isAdmin?:boolean;mode?:OverviewMode}){
  const router=useRouter();
  const pathname=usePathname();
  const searchParams=useSearchParams();
  const [now,setNow]=useState<Date|null>(null);
  const [savedScope,setScopeState]=useState<Scope>(defaultScope);
  const selected = readOverviewScope(searchParams) || savedScope;
  const scope = {...selected, country: overviewCountry(selected.country), area: overviewState(selected.country, selected.area)};
  const [layout,setLayoutState]=useState<Layout>(defaultLayout);
  const [customising,setCustomising]=useState(false);
  const [dragging,setDragging]=useState<SectionId|null>(null);
  const [tab,setTab]=useState<"onboarding"|"offboarding"|"notifications">("onboarding");
  const [attempt,retry]=useState(0);
  const [movement,setMovement]=useState<Movement|null>(null);
  useEffect(()=>{const timer=window.setTimeout(()=>{setNow(new Date());const savedLayout=stored(layoutKey,isLayout);setLayoutState(savedLayout?{...savedLayout,order:[...savedLayout.order,...defaultLayout.order.filter(id=>!savedLayout.order.includes(id))]}:defaultLayout);const saved=stored(scopeKey,isScope);if(saved&&overviewGeographies(data).some(geo=>matchesOverviewScope(geo,saved)))setScopeState(saved);},0);return()=>window.clearTimeout(timer);},[data]);
  useEffect(()=>{
    let live=true;
    const get=async(url:string)=>{const response=await fetch(url,{cache:"no-store"});if(!response.ok)throw new Error();return response.json();};
    Promise.allSettled([get("/api/onboarding"),get("/api/offboarding")]).then(([on,off])=>{if(!live)return;setMovement({
      onboardings:on.status==="fulfilled"&&Array.isArray(on.value?.onboardings)?on.value?.onboardings:[],
      offboardings:off.status==="fulfilled"&&Array.isArray(off.value?.requests)?off.value?.requests:[],
      onFailed:on.status==="rejected"||!Array.isArray(on.value?.onboardings),
      offFailed:off.status==="rejected"||!Array.isArray(off.value?.requests),
    });});
    return()=>{live=false;};
  },[attempt]);
  const setScope=(next:Scope)=>{store(scopeKey,next);router.replace(`${pathname}?${overviewQuery(new URLSearchParams(searchParams.toString()),next,mode)}`,{scroll:false});};
  const setMode=(next:OverviewMode)=>router.replace(`${pathname}?${overviewQuery(new URLSearchParams(searchParams.toString()),scope,next)}`,{scroll:false});
  useEffect(()=>{
    if(!readOverviewScope(searchParams)&&savedScope!==defaultScope){
      router.replace(`${pathname}?${overviewQuery(new URLSearchParams(searchParams.toString()),savedScope,mode)}`,{scroll:false});
    }
  },[searchParams,savedScope,pathname,router,mode]);
  const setLayout=(next:Layout)=>{setLayoutState(next);store(layoutKey,next);};
  const move=(id:SectionId,to:number)=>{const order=layout.order.filter(item=>item!==id);order.splice(Math.max(0,Math.min(order.length,to)),0,id);setLayout({...layout,order});};

  const today=now?sydneyDate(now):"";
  const s=overviewSnapshot(data,scope,today);
  const hierarchy=data.referenceData?.locationHierarchy||[];
  const allLocations=[...new Set([...(data.referenceData?.locations||[]),...data.assets.map(row=>row.location),...data.employees.map(row=>row.location||"")])];
  const geography=mode==="user"?overviewGeographies(data):allLocations.map(site=>overviewGeography(geographyFor(site,hierarchy)));
  const regions=overviewRegions([...geography.map(row=>row.region),"Unclassified"]);
  const countries = overviewOptions(geography.filter(row => matchesOverviewScope(row, {...defaultLocationScope, region: scope.region})), "country");
  const stateRows = geography.filter(row => matchesOverviewScope(row, {...scope, area: "", site: ""}));
  const areas = overviewOptions(stateRows, "area");
  const selectedCountry = countries.find(name => name.toLowerCase() === scope.country.toLowerCase()) || scope.country;
  const selectedArea = areas.find(name => name.toLowerCase() === scope.area.toLowerCase())
    || (scope.area && stateRows.find(row => matchesOverviewScope(row, {...scope, site: ""}))?.area) || scope.area;
  const sites=mode==="user"?[...new Map(geography.filter(row=>matchesOverviewScope(row,{...scope,site:""})).map(row=>[row.location,row])).values()]:geography.filter(row=>inScope(row.location,hierarchy,{...scope,site:""}));
  const warranty=getWarrantySummary(s.assets,today);
  const regionRows=regionSummary(data);
  const scoped=Boolean(scope.region||scope.country||scope.area||scope.site);
  const scopeName=scope.site||selectedArea||selectedCountry||scope.region||"All regions";
  const stamp=now?new Intl.DateTimeFormat("en-AU",{weekday:"long",day:"numeric",month:"long",year:"numeric",hour:"numeric",minute:"2-digit",timeZone:"Australia/Sydney",timeZoneName:"short"}).format(now):"Loading snapshot…";
  let aged=0,undated=0;
  for(const asset of s.assets){const date=Date.parse(asset.purchaseDate);if(!Number.isFinite(date))undated++;else if(now&&now.getTime()-date>=4*365.25*dayMs)aged++;}

  // Today's priorities: the three queues, then the individual records behind them, most urgent first.
  const tags=new Map(data.assets.map(row=>[row.id,row]));
  const priorityLink=(path:string,focus:string)=>path+"?"+new URLSearchParams({...scope,focus});
  const overdueRows=s.allocations.filter(row=>today&&row.expectedReturnAt&&row.expectedReturnAt.slice(0,10)<today).sort((a,b)=>a.expectedReturnAt!.localeCompare(b.expectedReturnAt!));
  const expiringRows=s.assets.filter(row=>warrantyDue(row,today)).sort((a,b)=>a.warrantyEndDate.localeCompare(b.warrantyEndDate));
  // Up to two records from each queue, so one busy queue cannot hide the others.
  const priorityRows=[
    ...overdueRows.slice(0,2).map(row=>({key:`o${row.assetId}`,href:priorityLink("/allocations","overdue"),title:[row.assetTag||tags.get(row.assetId||"")?.assetTag||"Asset",row.employeeName].filter(Boolean).join(" — "),detail:`${tags.get(row.assetId||"")?.location||"Location not recorded"} · due ${shortDate(row.expectedReturnAt!)} · ${daysBetween(row.expectedReturnAt!.slice(0,10),today)} days overdue`,pill:"Overdue",tone:"eo-pill-loss"})),
    ...s.dispatches.slice(0,2).map(row=>({key:`d${row.id}`,href:priorityLink("/dispatch","pending"),title:`Dispatch — ${row.employeeName||"Employee not recorded"}`,detail:row.sourceLocation||"Source not recorded",pill:"Pending",tone:"eo-pill-warn"})),
    ...expiringRows.slice(0,2).map(row=>({key:`w${row.id}`,href:priorityLink("/assets","warranty"),title:[row.assetTag||"Asset",row.assetType].filter(Boolean).join(" · "),detail:`${row.location||"Location not recorded"} · warranty ends ${shortDate(row.warrantyEndDate)}`,pill:`${daysBetween(today,row.warrantyEndDate)} days`,tone:"eo-pill-info"})),
  ];
  const priorities=[
    {label:"Overdue returns",value:s.overdue,href:priorityLink("/allocations","overdue"),tone:"st-loss",needsDate:true},
    {label:"Pending dispatches",value:s.dispatches.length,href:priorityLink("/dispatch","pending"),tone:"st-repair",needsDate:false},
    {label:"Warranties expire within 90 days",value:s.expiring,href:priorityLink("/assets","warranty"),tone:"st-assigned",needsDate:true},
  ];
  const overdueLaptops=overdueRows.filter(row=>/laptop|notebook/i.test(tags.get(row.assetId||"")?.assetType||"")).length;

  // People joining and leaving, filtered to the same geography as everything else.
  const joiners=(movement?.onboardings||[]).filter(row=>!["completed","transferred"].includes(row.status)&&inScope(row.location||"",hierarchy,scope)).sort((a,b)=>(a.joiningDate||"9").localeCompare(b.joiningDate||"9"));
  const leavers=(movement?.offboardings||[]).filter(row=>row.status!=="completed"&&inScope(row.data?.location||"",hierarchy,scope)).sort((a,b)=>(a.endDate||"9").localeCompare(b.endDate||"9"));
  const alerts=[
    ...joiners.filter(row=>today&&row.joiningDate&&row.joiningDate<today).map(row=>({key:`js${row.id}`,href:"/onboarding",title:row.employeeName,detail:`Started ${shortDate(row.joiningDate)} · onboarding still open`,pill:"Overdue",tone:"eo-pill-loss"})),
    ...joiners.map(row=>({row,missing:missingList(row.missingFields)})).filter(item=>item.missing.length).map(({row,missing})=>({key:`jm${row.id}`,href:"/onboarding",title:row.employeeName,detail:`Missing details: ${missing.join(", ")}`,pill:"Missing details",tone:"eo-pill-warn"})),
    ...leavers.filter(row=>row.reminderDue).map(row=>({key:`lr${row.id}`,href:"/offboarding",title:row.data?.employeeName||"Employee",detail:`Return instructions not yet sent · last day ${shortDate(row.endDate)}`,pill:"Reminder due",tone:"eo-pill-warn"})),
    ...leavers.filter(row=>today&&row.endDate&&row.endDate<today&&row.items?.some(item=>!item.received)).map(row=>({key:`lo${row.id}`,href:"/offboarding",title:row.data?.employeeName||"Employee",detail:`Left ${shortDate(row.endDate)} · assets not yet returned`,pill:"Overdue",tone:"eo-pill-loss"})),
  ];
  const joinerRows=joiners.map(row=>{const step=Math.max(0,onboardingSteps.indexOf(row.status==="handed_over"?"dispatched":row.status))+1;const late=Boolean(today&&row.joiningDate&&row.joiningDate<today);
    return {key:row.id,href:"/onboarding",title:row.employeeName||"Employee not recorded",detail:`${row.joiningDate?`${late?"Started":"Starts"} ${shortDate(row.joiningDate)}`:"Start date not recorded"} · ${row.location||"Location not recorded"} · ${row.assetTag?`assigned ${row.assetTag}`:"no asset assigned yet"}`,pill:late?"Overdue":`Step ${step} of 4`,tone:late?"eo-pill-loss":"eo-pill-info",step};});
  const leaverRows=leavers.map(row=>{const total=row.items?.length||0,back=row.items?.filter(item=>item.received).length||0;
    return {key:row.id,href:"/offboarding",title:row.data?.employeeName||"Employee not recorded",detail:`${row.endDate?`Last day ${shortDate(row.endDate)}`:"Last day not recorded"} · ${row.data?.location||"Location not recorded"} · ${back} of ${total} assets returned`,pill:row.status==="holding"?"Holding":row.reminderDue?"Reminder due":"Open",tone:row.reminderDue?"eo-pill-warn":"eo-pill-info",step:0};});
  const tabs=[{id:"onboarding" as const,label:"Onboarding",rows:joinerRows,empty:"No open onboarding in this scope."},{id:"offboarding" as const,label:"Offboarding",rows:leaverRows,empty:"No open offboarding in this scope."},{id:"notifications" as const,label:"Notifications",rows:alerts.map(row=>({...row,step:0})),empty:"Nothing needs follow-up."}];
  const failed=(id:string)=>Boolean((id!=="offboarding"&&movement?.onFailed)||(id!=="onboarding"&&movement?.offFailed));
  const current=tabs.find(item=>item.id===tab)!;

  // Equipment readiness: stock on hand against people starting in the next 30 days who have no laptop yet.
  const horizon=today?addDays(today,30):"";
  const unequipped=laptopDemand(data,joiners,horizon);
  const gaps=movement&&!movement.onFailed&&today ? laptopGaps(s.assets,unequipped,hierarchy) : null;
  const readiness=equipmentReadiness(s.assets,unequipped.length);
  const scale=Math.max(1,...readiness.map(row=>Math.max(row.n,row.needed)));
  const toRecover=leavers.reduce((sum,row)=>sum+(row.items?.filter(item=>!item.received).length||0),0);
  const reserved=s.assets.filter(a=>a.status==="Reserved").length;
  const inRepair=s.assets.filter(row=>row.status==="In Repair").length;

  const list=(rows:Array<{key:string;href:string;title:string;detail:string;pill:string;tone:string;step?:number}>,steps=false)=><ul className="eo-list">{rows.map(row=><li key={row.key}><Link href={row.href}><span><strong>{row.title}</strong><small>{row.detail}</small>{steps&&<span className="eo-steps" aria-hidden="true">{onboardingSteps.map((_,i)=><i key={i} className={i<(row.step||0)?"done":""}/>)}</span>}</span><b className={`eo-pill ${row.tone}`}>{row.pill}</b></Link></li>)}</ul>;

  const sections:Record<SectionId,ReactNode>={
    today:<>
      <Card title="Today’s priorities" subtitle={`${scopeName} · open a queue to review records`} links={[["/allocations","Allocations"]]}>
        <div className="eo-priorities">{priorities.map((item,i)=><Link key={item.label} href={item.href} className={item.tone}><strong>{!now&&item.needsDate?"…":whole(item.value)}</strong><span>{item.label}</span>
          {i===0&&now&&<small>{whole(overdueLaptops)} overdue laptops</small>}</Link>)}
          <Link className="st-repair" href="/reports/stock"><strong>{gaps?whole(gaps.total):movement?.onFailed?"Unavailable":"…"}</strong><span>Estimated laptop shortfall</span><small>Through 30 days · open all-site report</small></Link>
        </div>
        {gaps && gaps.sites.length>0 && <p className="eo-footnote">Check local stock before purchasing · {gaps.sites.map(g=>g.site+" ("+g.gap+")").join(", ")}</p>}
        {!!gaps?.unknown && <p className="eo-footnote">{gaps.unknown} starters without a recognised site excluded from the estimate.</p>}
        <details className="eo-extra"><summary>Priority records</summary>
        {priorityRows.length?list(priorityRows):<p className="eo-empty">{now?"Nothing overdue, pending or expiring in this scope.":"Loading…"}</p>}
        </details>
      </Card>
      <details className="eo-extra"><summary>Recent activity</summary><Card title="Recent activity" subtitle={`${scopeName} · latest events`} links={[["/activity","Full log"]]}>
        <ol className="eo-feed">{s.activity.slice(0,6).map(row=><li key={row.id}><i className={activityTone(row.action)} aria-hidden="true"/>
          <time>{Number.isFinite(Date.parse(row.occurredAt))?new Intl.DateTimeFormat("en-AU",{day:"numeric",month:"short",hour:"numeric",minute:"2-digit",timeZone:"Australia/Sydney"}).format(new Date(row.occurredAt)):"Not recorded"}</time>
          <span><strong>{sentence(row.action)}</strong>{(row.assetTag||row.employeeName)&&<> · {[row.assetTag,row.employeeName].filter(Boolean).join(" · ")}</>}<small>by {row.actorName||"System"}{row.result?` · ${row.result}`:""}</small></span>
          {row.location&&<b className="eo-flag">{row.location}</b>}
        </li>)}</ol>
        {!s.activity.length&&<p className="eo-empty">No matches among the latest 200 events. Open Full log to search older activity.</p>}
      </Card></details>
    </>,
    people:<>
      <div className="eo-kpis">{[["Total assets",whole(s.total)],["Assigned",s.total?percent(100*s.assigned/s.total):"—"],["In stock",whole(s.available)],["Reserved",whole(reserved)]].map(([name,value])=><article key={name}><span>{name}</span><strong>{value}</strong></article>)}</div>
      <details className="eo-extra" id="eo-readiness"><summary>Equipment readiness, onboarding &amp; offboarding</summary>
      <div className="eo-cols eo-cols-2">
      <Card title="Onboarding & offboarding" subtitle={`${scopeName} · not yet completed`} links={[["/onboarding","Onboarding"],["/offboarding","Offboarding"]]}>
        <div className="eo-tabs" role="group" aria-label="People list">{tabs.map(item=><button key={item.id} type="button" aria-pressed={tab===item.id} onClick={()=>setTab(item.id)}>{item.label} · {failed(item.id)?"Unavailable":movement?item.rows.length:"…"}</button>)}</div>
        {failed("notifications")&&<p className="eo-empty" role="status">Some records could not be loaded. <button type="button" onClick={()=>{setMovement(null);retry(value=>value+1);}}>Retry</button></p>}
        {!movement?<p className="eo-empty">Loading…</p>:failed(tab)?<p className="eo-empty">Unavailable</p>:current.rows.length?list(current.rows.slice(0,6),tab==="onboarding"):<p className="eo-empty">{current.empty}</p>}
      </Card>
      <Card title={<>Equipment readiness <span className="eo-suggested">Suggested</span></>} className="eo-suggested-panel" subtitle={`Stock for people starting in the next 30 days · ${scopeName}`} links={[["/assets","Assets"]]}>
        {movement?.onFailed&&<p className="eo-empty">Joiner demand unavailable.</p>}
        <div className="eo-ready">{readiness.map(row=><div key={row.type}><strong>{row.type}</strong>
          <svg className="eo-supply" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
            <rect width={row.n/scale*100} height="5" fill={row.needed>row.n?"var(--st-repair)":"var(--st-available)"}/>
            <rect y="7" width={row.needed/scale*100} height="5" fill="var(--brand-light-blue)"/>
          </svg>
          <small className={row.needed>row.n?"eo-short-text":""}>{row.n} in stock{row.needed?` · ${row.needed} needed`:""}</small></div>)}</div>
        {!readiness.length&&<p className="eo-empty">No available stock in this scope.</p>}
        <p className="eo-key"><span><i className="eo-stock-fill"/>Available stock</span><span><i className="eo-need"/>Needed by joiners without a laptop</span><span><i className="eo-short"/>Shortfall</span></p>
        <div className="eo-minis"><Link href="/offboarding"><strong>{movement?.offFailed?"Unavailable":movement?toRecover:"…"}</strong><span>Assets to recover from leavers</span></Link><Link href="/repairs"><strong>{inRepair.toLocaleString()}</strong><span>Assets in repair</span></Link></div>
      </Card>
    </div></details></>,
    fleet:<>
      <CountryOverview data={data} scope={scope} onScope={setScope} reserved={reserved}/>
      <details className="eo-extra"><summary>Fleet health, lifecycle &amp; warranty</summary><div className="eo-cols eo-cols-3">
      <Card title="Fleet at a glance" subtitle={scopeName} links={[["/assets","Assets"]]}>
        <div className="eo-minis"><Link href="/assets"><strong><Count value={s.total}/></strong><span>Total assets</span></Link><Link href="/allocations" className="eo-blue"><strong>{s.deployed===null?"—":<Count value={s.deployed} format={percent}/>}</strong><span>Deployment rate</span></Link>
          <Link href="/assets" className="eo-green"><strong><Count value={s.available}/></strong><span>Ready to allocate</span></Link><Link href="/repairs" className="eo-amber"><strong><Count value={s.attention}/></strong><span>Repair, lost or stolen</span></Link></div>
      </Card>
      <Card title="Lifecycle & warranty" subtitle="Replacement planning" newTab links={[["/reports/lifecycle","Reports"]]}>
        <div className="eo-minis"><Link href="/reports/lifecycle" target="_blank" rel="noopener"><strong>{now?aged.toLocaleString():"…"}</strong><span>Aged 4+ years</span></Link><Link href="/reports/lifecycle" target="_blank" rel="noopener"><strong>{now?warranty.out.toLocaleString():"…"}</strong><span>Out of warranty</span></Link><Link href="/reports/lifecycle" target="_blank" rel="noopener"><strong>{s.missingWarranty.toLocaleString()}</strong><span>No warranty date</span></Link><Link href="/reports/lifecycle" target="_blank" rel="noopener"><strong>{undated.toLocaleString()}</strong><span>No purchase date</span></Link></div>
      </Card>
      <Card title="Regions" subtitle="Users and devices by region" newTab links={[["/overview/regions","All regions"]]}>
        <ul className="eo-regions">{regionRows.regions.slice(0,6).map(region=><li key={region.name}><Link href="/overview/regions" target="_blank" rel="noopener">
          <span className="eo-region-top"><strong>{region.name}</strong><span><b>{region.devices.toLocaleString()}</b> devices</span></span>
          <small>{region.users.toLocaleString()} users · {region.fullTime.toLocaleString()} full-time · {region.contractor.toLocaleString()} contractors</small>
          <span className="eo-region-bar" aria-hidden="true"><span style={{width:`${region.devices?Math.round(100*region.assigned/region.devices):0}%`}}/></span>
          <span className="eo-region-key"><span><i className="eo-key-assigned"/>{region.assigned.toLocaleString()} assigned</span><span><i className="eo-key-stock"/>{region.inStock.toLocaleString()} in stock</span></span>
        </Link></li>)}</ul>
        {!regionRows.regions.length&&<p className="eo-empty">No employees or devices recorded yet.</p>}
      </Card>
    </div></details></>,
    laptops:<LocationReport key={JSON.stringify(scope)} data={data} scope={scope}/>,
  };
  const onDrop=(event:DragEvent,target:SectionId)=>{event.preventDefault();const from=event.dataTransfer.getData("text/plain") as SectionId;if(from in sectionNames&&from!==target)move(from,layout.order.indexOf(target));setDragging(null);};
  const visible=layout.order.filter(id=>!layout.hidden.includes(id));

  return <section className="home-dashboard executive-overview">
    <header className="eo-header">
      <div>
        <p className="eo-kicker">{stamp} <span aria-hidden="true">·</span> <span className="eo-live"><i aria-hidden="true"/>Live records</span></p>
        <h1>{mode==="user"?"User overview":"Asset overview"}</h1>
        <p className="eo-lede">Showing <strong>{scopeName}</strong> · {mode==="user"?"Active workforce and scheduled work":whole(s.total)+(s.total===1?" asset across ":" assets across ")+whole(s.sites.length)+(s.sites.length===1?" site":" sites")}</p>
      </div>
      <div className="eo-header-tools">
        <div className="eo-tabs eo-mode-tabs" role="group" aria-label="Overview mode"><button type="button" aria-pressed={mode==="asset"} onClick={()=>setMode("asset")}>Asset</button><button type="button" aria-pressed={mode==="user"} onClick={()=>setMode("user")}>User</button></div>
        <div className="eo-header-actions">
        <div className="eo-filters" role="group" aria-label="Geographic filters">
          <label><span>Region</span><select aria-label="Region" value={scope.region} onChange={event=>setScope({region:event.target.value,country:"",area:"",site:""})}><option value="">All regions</option>{regions.map(value=><option key={value}>{value}</option>)}</select></label>
          <label><span>Country</span><select aria-label="Country" value={selectedCountry} onChange={event=>setScope({...scope,country:event.target.value,area:"",site:""})}><option value="">All countries</option>{countries.map(value=><option key={value}>{value}</option>)}</select></label>
          <label><span>State</span><select aria-label="State / place" value={selectedArea} onChange={event=>setScope({...scope,area:event.target.value,site:""})}><option value="">All states</option>{areas.map(value=><option key={value}>{value}</option>)}</select></label>
          <label><span>Site</span><select aria-label="Site" value={scope.site} onChange={event=>setScope({...scope,site:event.target.value})}><option value="">All sites</option>{sites.map(row=><option key={row.location}>{row.location}</option>)}</select></label>
        </div>
        {scoped&&<button type="button" onClick={()=>setScope(defaultScope)}><RotateCcw size={13}/>Reset</button>}
        <button type="button" onClick={()=>window.print()}><Printer size={14}/>Print view</button>
        <button type="button" onClick={()=>window.location.reload()}><RefreshCw size={14}/>Refresh</button>
        <button type="button" className="eo-primary" aria-expanded={customising} onClick={()=>setCustomising(!customising)}><Settings2 size={14}/>Customise layout</button>
        </div>
      </div>
    </header>

    {mode==="asset"&&customising&&<div className="eo-customise" role="region" aria-label="Customise layout">
      <p>Drag a section by its handle, or use the arrows. Your layout is saved in this browser.</p>
      <div>{layout.hidden.map(id=><button key={id} type="button" onClick={()=>setLayout({...layout,hidden:layout.hidden.filter(item=>item!==id)})}>Show {sectionNames[id]}</button>)}
        <button type="button" onClick={()=>setLayout(defaultLayout)}><RotateCcw size={13}/>Reset layout</button><button type="button" onClick={()=>setCustomising(false)}>Done</button></div>
    </div>}

    {mode==="user"?<UserOverview onScope={setScope} data={data} scope={scope} customising={customising} onDone={()=>{setCustomising(false);requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>('.eo-header-tools button[aria-expanded]')?.focus({preventScroll:true}));}}/>:<>
    {visible.map((id,index)=><section key={id} className={`eo-section${dragging===id?" eo-dragging":""}`} aria-labelledby={`eo-section-${id}`} onDragOver={event=>{if(event.dataTransfer.types.includes("text/plain"))event.preventDefault();}} onDrop={event=>onDrop(event,id)}>
      <div className="eo-section-head">
        <span className="eo-grip" aria-hidden="true" draggable title="Drag to move" onDragStart={event=>{event.dataTransfer.effectAllowed="move";event.dataTransfer.setData("text/plain",id);const box=event.currentTarget.closest("section");if(box)event.dataTransfer.setDragImage(box,24,16);setDragging(id);}} onDragEnd={()=>setDragging(null)}><GripVertical size={15} aria-hidden="true"/></span>
        <h2 id={`eo-section-${id}`}>{sectionNames[id]}</h2>
        
        <span className="eo-move">
          <button type="button" aria-label={`Move ${sectionNames[id]} up`} disabled={index===0} onClick={()=>move(id,layout.order.indexOf(visible[index-1]))}><ArrowUp size={14}/></button>
          <button type="button" aria-label={`Move ${sectionNames[id]} down`} disabled={index===visible.length-1} onClick={()=>move(id,layout.order.indexOf(visible[index+1]))}><ArrowDown size={14}/></button>
          <button type="button" aria-label={`Hide ${sectionNames[id]}`} onClick={()=>setLayout({...layout,hidden:[...layout.hidden,id]})}><EyeOff size={14}/>Hide</button>
        </span>
      </div>
      {sections[id]}
    </section>)}
    {!visible.length&&<p className="eo-empty">All sections are hidden. Use Customise layout to show them again.</p>}

    {open&&(data.permissions.canManageRecords||data.permissions.canAllocate)&&<section className="eo-tools"><div><h2>Record work</h2><p>Keep inventory and employee records current.</p></div><div>{data.permissions.canManageRecords&&<><button type="button" onClick={()=>open("asset")}>Add asset</button><button type="button" onClick={()=>open("employee")}>Add employee</button><button type="button" onClick={()=>open("import-assets")}>Import assets</button></>}{data.permissions.canAllocate&&<><button type="button" onClick={()=>open("assign")}>Assign equipment</button><button type="button" onClick={()=>open("return")}>Return equipment</button></>}</div></section>}
    <details className="eo-confidence"><summary>Organisation-wide reports, record completeness, purchase value & source freshness</summary>
      <div className="eo-completeness">{([["Geography needing classification",s.unclassified],["Warranty dates not recorded",s.missingWarranty],["Purchase dates not recorded / invalid",undated]] as Array<[string,number]>).map(([label,n])=><p key={label}><span>{label}</span><strong className={n?"eo-risk":"eo-neutral"}>{n.toLocaleString()}</strong></p>)}</div>
      {data.permissions.canViewFinancials&&<PurchaseValue assets={s.assets}/>}
      <p className="eo-footnote">The reports below cover the whole organisation. The filters above apply to the sections on this page.</p>
      <DashboardConfidence fallback={data.metrics} roleLabel={data.permissions.roleLabel} canViewFinancials={data.permissions.canViewFinancials}/>
    </details>
    </>}
    <p className="eo-bottom-note">Based on current application records. All figures follow your organisation’s access permissions.</p>
  </section>;
}


function LocationReport({data,scope}:{data:OverviewData;scope:Scope}){
  const [locationScope,setLocationScope]=useState<Scope>(scope);
  const [locationType,setLocationType]=useState<LocationSummaryType>("assets");
  const [locationAssetType,setLocationAssetType]=useState("");
  const locationGeographies=overviewGeographies(data).filter(row=>matchesOverviewScope(row,scope));
  const locationRegions=overviewRegions([...locationGeographies.map(row=>row.region),"Unclassified"]);
  const locationCountries = overviewOptions(locationGeographies.filter(row => matchesOverviewScope(row, {...defaultLocationScope, region: locationScope.region})), "country");
  const locationStates = overviewOptions(locationGeographies.filter(row => matchesOverviewScope(row, {...locationScope, area: "", site: ""})), "area");
  const locationPlaces=[...new Set(locationGeographies.filter(row=>matchesOverviewScope(row,{...locationScope,site:""})).map(row=>row.location))].sort();
  const locationAssetTypes=overviewAssetTypes(data);
  const locationRows=overviewLocationSummary(data,locationScope,locationType,locationAssetType);
  const locationTotals=locationRows.reduce((total,row)=>({assets:total.assets+row.assets,assignedAssets:total.assignedAssets+row.assignedAssets,availableAssets:total.availableAssets+row.availableAssets,retiredAssets:total.retiredAssets+row.retiredAssets,users:total.users+row.users,usersWithDevices:total.usersWithDevices+row.usersWithDevices,assignedDevices:total.assignedDevices+row.assignedDevices}),{assets:0,assignedAssets:0,availableAssets:0,retiredAssets:0,users:0,usersWithDevices:0,assignedDevices:0});
  const overviewExportQuery=new URLSearchParams({format:"overview-xlsx",type:locationType,assetType:locationType==="assets"?locationAssetType:"",region:locationScope.region,country:locationScope.country,state:locationScope.area,place:locationScope.site}).toString();
  return <Card title="Assets and users by location" subtitle="Filters narrow the current page selection." links={[["/assets","Assets"]]}>
      <div className="eo-location-filters" role="group" aria-label="Location report filters">
        <label><span>Region</span><select aria-label="Region" value={locationScope.region} disabled={!!scope.region} onChange={event=>setLocationScope({...scope,region:event.target.value})}><option value="">All regions</option>{locationRegions.map(value=><option key={value}>{value}</option>)}</select></label>
        <label><span>Country</span><select aria-label="Country" disabled={!!scope.country} value={locationScope.country} onChange={event=>setLocationScope({...locationScope,country:event.target.value,area:scope.area,site:scope.site})}><option value="">All countries</option>{locationCountries.map(value=><option key={value}>{value}</option>)}</select></label>
        <label><span>State</span><select aria-label="State" disabled={!!scope.area} value={locationScope.area} onChange={event=>setLocationScope({...locationScope,area:event.target.value,site:scope.site})}><option value="">All states</option>{locationStates.map(value=><option key={value}>{value}</option>)}</select></label>
        <label><span>Place</span><select aria-label="Place" disabled={!!scope.site} value={locationScope.site} onChange={event=>setLocationScope({...locationScope,site:event.target.value})}><option value="">All places</option>{locationPlaces.map(value=><option key={value}>{value}</option>)}</select></label>
        <label><span>Type</span><select aria-label="Show assets or users" value={locationType} onChange={event=>{setLocationType(event.target.value as LocationSummaryType);setLocationAssetType("");}}><option value="assets">Assets</option><option value="users">Users</option></select></label>
        {locationType==="assets"&&<label><span>Asset type</span><select aria-label="Asset type" value={locationAssetType} onChange={event=>setLocationAssetType(event.target.value)}><option value="">All asset types</option>{locationAssetTypes.map(value=><option key={value}>{value}</option>)}</select></label>}
        {(locationAssetType||JSON.stringify(locationScope)!==JSON.stringify(scope))&&<button type="button" onClick={()=>{setLocationScope(scope);setLocationAssetType("");}}><RotateCcw size={13}/>Reset filters</button>}
      </div>
      {data.permissions.canExport&&<a className="eo-location-export" href={`/api/assets?${overviewExportQuery}`} download><Download size={15}/>Download filtered Excel</a>}
      <div className="eo-location-metrics">
        {locationType==="assets"?<>
          <div className="eo-location-metric eo-location-total"><Package size={17} aria-hidden="true"/><strong><Count value={locationTotals.assets}/></strong><span>Total assets</span></div>
          <div className="eo-location-metric eo-location-assigned"><UserRound size={17} aria-hidden="true"/><strong><Count value={locationTotals.assignedAssets}/></strong><span>Assigned devices</span></div>
          <div className="eo-location-metric eo-location-stock"><PackageCheck size={17} aria-hidden="true"/><strong><Count value={locationTotals.availableAssets}/></strong><span>In stock</span></div>
          <div className="eo-location-metric eo-location-retired"><Archive size={17} aria-hidden="true"/><strong><Count value={locationTotals.retiredAssets}/></strong><span>Retired</span></div>
        </>:<>
          <div className="eo-location-metric eo-location-total"><UserRound size={17} aria-hidden="true"/><strong><Count value={locationTotals.users}/></strong><span>Active users</span></div>
          <div className="eo-location-metric eo-location-assigned"><UserRound size={17} aria-hidden="true"/><strong><Count value={locationTotals.usersWithDevices}/></strong><span>Users with devices</span></div>
          <div className="eo-location-metric eo-location-stock"><PackageCheck size={17} aria-hidden="true"/><strong><Count value={locationTotals.assignedDevices}/></strong><span>Devices assigned</span></div>
          <div className="eo-location-metric eo-location-retired"><Archive size={17} aria-hidden="true"/><strong><Count value={locationTotals.users-locationTotals.usersWithDevices}/></strong><span>Users without devices</span></div>
        </>}
      </div>
      <div className="eo-location-table-wrap">
        <table className="eo-location-table" aria-label={locationType==="assets"?"Asset totals by location":"Active users and device assignments by location"}>
          <thead><tr><th>Country</th><th>State</th><th>Place</th>{locationType==="assets"?<><th>Assets</th><th>Assigned</th><th>In stock</th><th>Retired</th></>:<><th>Active users</th><th>Users with devices</th><th>Devices assigned</th></>}</tr></thead>
          <tbody>{locationRows.map(row=><tr key={`${row.country}|${row.state}|${row.place}`}><td>{row.country}</td><td>{row.state}</td><td>{row.place}</td>{locationType==="assets"?<><td>{row.assets}</td><td>{row.assignedAssets}</td><td>{row.availableAssets}</td><td>{row.retiredAssets}</td></>:<><td>{row.users}</td><td>{row.usersWithDevices}</td><td>{row.assignedDevices}</td></>}</tr>)}</tbody>
        </table>
        {!locationRows.length&&<p className="eo-empty">No {locationType==="users"?"active users":"assets"} match these filters.</p>}
      </div>
      {locationType==="users"&&<p className="eo-footnote">User totals include active employees. Assigned device totals use unreturned allocations.</p>}
    </Card>;
}

function PurchaseValue({assets}:{assets:OverviewData["assets"]}){
  const money=new Map<string,{minor:number;recorded:number}>();
  for(const asset of assets){const minor=Number(asset.purchasePriceMinor);if(asset.purchasePriceMinor!=null&&asset.purchasePriceMinor!==""&&minor>=0&&Number.isFinite(minor)&&/^[A-Z]{3}$/.test(asset.purchaseCurrency||"")){const sum=money.get(asset.purchaseCurrency!)||{minor:0,recorded:0};sum.minor+=minor;sum.recorded++;money.set(asset.purchaseCurrency!,sum);}}
  return <div className="eo-money-block"><h4>Recorded purchase value</h4><div className="eo-money">{[...money].map(([currency,sum])=><div key={currency}><span>{currency}</span><strong>{new Intl.NumberFormat("en-AU",{style:"currency",currency,maximumFractionDigits:0}).format(sum.minor/100)}</strong><small>{sum.recorded} assets with a recorded cost</small></div>)}</div>
    <p className="eo-footnote">{money.size?"Currencies are kept separate. These are historical costs, not current value or a replacement budget.":"No purchase values with a recorded currency in this scope."}</p></div>;
}
