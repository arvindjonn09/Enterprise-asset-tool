import { useState } from "react";
import { ArrowUpDown, Laptop, Users, UserRoundCheck, UserRoundX } from "lucide-react";
import { locationCountry } from "@/lib/assets/location-address";
import { overviewLocationSummary, type OverviewData, type Scope } from "@/lib/dashboard/location-summary";
import map from "./world-map.json";
import "./workforce-overview.css";

type Segment = { label: string; count: number };
const fmt = (n: number) => n.toLocaleString();
const percentage = (n: number, total: number) => total ? (n/total).toLocaleString("en-AU",{style:"percent",maximumFractionDigits:1}) : "—";

export function Ring({ series, total, label }: { series: Segment[]; total: number; label: string }) {
  return <div className="eo-ring">
    <div><svg viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r="49" fill="none" stroke="var(--border)" strokeWidth="15"/>
      {series.map(({label,count},i)=>count>0 && <circle key={label} cx="60" cy="60" r="49" fill="none"
        className={`eo-series-${i}`} stroke="currentColor" strokeWidth="15" pathLength="100"
        strokeDasharray={`${100*count/total} 100`} strokeDashoffset={-100*series.slice(0,i).reduce((sum,s)=>sum+s.count,0)/total}
        transform="rotate(-90 60 60)"/>)}
    </svg><strong>{fmt(total)}<small>{label}</small></strong></div>
    <dl>{series.map(({label,count},i)=><div key={label}><dt><i className={`eo-series-${i}`}/>{label}</dt><dd>{fmt(count)} <small>{percentage(count,total)}</small></dd></div>)}</dl>
  </div>;
}

const points: Record<string, number[]> = map.labels;
function stats(name: string) {
  return { name, total:0, assigned:0, stock:0, retired:0, devices:0, gap:0, rate:0 };
}
type Column = keyof ReturnType<typeof stats>;
export function CountryOverview({ data, scope, users=false, onScope, reserved=0 }: {
  data:OverviewData; scope:Scope; users?:boolean; onScope:(next:Scope)=>void; reserved?:number;
}) {
  const [sort,setSort]=useState<{key:Column;desc:boolean}>({key:"total",desc:true});
  const rows=overviewLocationSummary(data,scope,users?"users":"assets");
  const groups=new Map<string,ReturnType<typeof stats>>();
  const totals=stats("Total");
  const bySite=!!scope.country;
  for(const r of rows){
    const name=bySite ? [r.place,r.state].join(" · ") : r.country;
    const key=name.toLowerCase();
    const group=groups.get(key) || stats(name);
    for(const g of [group,totals]){
      g.total+=users?r.users:r.assets;
      g.assigned+=users?r.usersWithDevices:r.assignedAssets;
      g.stock+=r.availableAssets;
      g.retired+=r.retiredAssets;
      g.devices+=r.assignedDevices;
      g.gap=g.total-g.assigned;
      g.rate=g.total?g.assigned/g.total:-1;
    }
    groups.set(key,group);
  }
  const {total,assigned,stock,retired,devices,gap}=totals;
  const list=[...groups.values()].sort((a,b)=>{
    const k=sort.key;
    const diff=k==="name"?a.name.localeCompare(b.name):a[k]-b[k];
    return (sort.desc?-diff:diff)||a.name.localeCompare(b.name);
  });
  const columns:[Column,string][]=[[ "name",bySite?"Place · State":"Country"],["total",users?"Users":"Assets"],
    ["assigned",users?"With devices":"Assigned"],["rate",users?"Coverage":"Assigned %"]];
  if(users) columns.push(["gap","No device"],["devices","Devices"]);
  else columns.push(["stock","In stock"],["retired","Retired"]);
  const select=(country:string)=>onScope({...scope,country,area:"",site:""});
  const series=users ? [{label:"With devices",count:assigned},{label:"No device",count:gap}] :
    [{label:"Assigned",count:assigned},{label:"In stock",count:stock},{label:"Reserved",count:reserved},{label:"Retired",count:retired},
      {label:"Other",count:total-assigned-stock-reserved-retired}];
  const markers=(bySite?[{name:scope.country,total}]:list).flatMap(row=>{
    const code=locationCountry(row.name)?.code;
    if(!row.total || !code || !points[code]) return [];
    const radius=Math.max(14,6+4*String(row.total).length);
    const [x,y]=points[code];
    return [{...row,code,radius,x:Math.max(radius+2,Math.min(718-radius,x)),y}];
  });
  const cards = [
    {label:"Active users",value:fmt(total),Icon:Users},
    {label:"Device coverage",value:percentage(assigned,total),Icon:UserRoundCheck},
    {label:"No device",value:fmt(gap),Icon:UserRoundX},
    {label:"Devices assigned",value:fmt(devices),Icon:Laptop},
  ];
  return <div className="eo-global">
    {users && <div className="eo-kpis">{cards.map(({label,value,Icon})=><article key={label}>
      <Icon aria-hidden size={20}/><span>{label}</span><strong>{value}</strong></article>)}</div>}
    <div className="eo-country-charts">
      <div className="eo-panel">
        <header><div><h3>{users?"Users":"Assets"} by country</h3><p>{bySite?scope.country:"Select a marker or country to explore sites."}</p></div>
          {bySite && <button onClick={()=>select("")}>All countries</button>}</header>
        <svg className="eo-world" viewBox="0 0 720 310" role="group" aria-label="Country totals">
          <defs><pattern id="eo-dots" width="4" height="4" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.6" fill="currentColor"/></pattern></defs>
          <path fill="url(#eo-dots)" fillRule="evenodd" d={map.land}/>
          {markers.map(({name,total,x,y,radius,code})=>{
            const activate=()=>select(bySite?"":name);
            return <g key={name} transform={`translate(${x} ${y})`} tabIndex={0} role="button" aria-label={`${name}, ${fmt(total)}, ${bySite?"all countries":"view sites"}`}
              onClick={activate} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();activate();}}}>
              <title>{name} · {fmt(total)}</title>
              <circle r={radius}/><text y="4" textAnchor="middle">{total}</text>
              {markers.length<=12 && <text className="eo-map-code" y={radius+14} textAnchor="middle">{code}</text>}
            </g>;
          })}
        </svg>
        <p className="eo-footnote">Use the table for overlapping markers and unmapped countries. Map by Natural Earth.</p>
      </div>
      <div className="eo-panel"><header><h3>{users?"Device coverage":"Asset status"}</h3></header>
        <Ring series={series} total={total} label={users?"Users":"Assets"}/>
        <p className="eo-footnote">{users?"Coverage counts each active employee with at least one current assignment once.":"Assigned percentage uses all registered assets, including retired equipment."}</p>
      </div>
    </div>
    <div className="eo-panel"><header><h3>{bySite?"Sites in "+scope.country:"Country comparison"}</h3></header>
      <div className="eo-location-table-wrap" tabIndex={0} role="region" aria-label="Geographic comparison">
        <table className="eo-location-table"><thead><tr>{columns.map(([key,title])=>
          <th scope="col" key={key} aria-sort={key!==sort.key?"none":sort.desc?"descending":"ascending"}>
            <button onClick={()=>setSort({key,desc:key===sort.key?!sort.desc:key!=="name"})}>{title}<ArrowUpDown size={13}/></button>
          </th>)}</tr></thead>
          <tbody>{list.map(row=><tr key={row.name}>{columns.map(([k])=><td key={k}>
            {k==="name"?bySite?row.name:<button onClick={()=>select(row.name)}>{row.name}</button>:k==="rate"?
              <span className="eo-rate">{row.total>0 && <progress aria-hidden="true" value={row.assigned} max={row.total}/>}{percentage(row.assigned,row.total)}</span>:fmt(row[k])}
          </td>)}</tr>)}</tbody>
        </table>
        {!total&&<p className="eo-empty">No {users?"active users":"assets"} in this selection.</p>}
      </div>
    </div>
  </div>;
}
