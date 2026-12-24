import type Database from "better-sqlite3";
import { repairCurrencySql } from "../../core/database/migrations/repair-currency.ts";
import { employeeGeography, type Geography } from "../dashboard/location-summary.ts";
import { sydneyDate } from "../../components/dashboard/warranty-summary.ts";
import { dateRange, filterFields, reports, validDate, type Options, type ReportId } from "./operational-options.ts";

type Row = Record<string,string|number>;
const days = (from:string,to:string)=>Math.round((Date.parse(to)-Date.parse(from))/86400000);
const siteKey = (site:string)=>site.trim().toLowerCase();
const laptop = (type:string)=>/laptop|notebook/i.test(type);
const missing = "Not recorded";
const assetColumns = `a.name as "Asset tag", a.type as Type, coalesce(a.brand,'') as Brand,
  coalesce(a.model,'') as Model, coalesce(a.serial_number,'') as "Serial number", coalesce(a.location,'') as Site`;

function reportRows(db:Database.Database, company:string, report:ReportId, today:string, financial:boolean, hierarchy:Geography[]):Row[] {
  const sites = new Map(hierarchy.map(s=>[siteKey(s.location),s]));
  const geo = (site:string) => {
    const g = sites.get(siteKey(site));
    return {Region:g?.region || missing,Country:g?.country || missing,State:g?.area || missing,Site:g?.location || site || missing};
  };
  if (report==="repairs") {
    const costs = financial ? ",r.cost_minor/100.0 as Cost,"+repairCurrencySql("r")+" as Currency" : "";
    const rows = db.prepare(`select ${assetColumns},r.title as Repair,r.status as Status,r.opened_at as Opened,
      coalesce(r.resolved_at,'') as Resolved,coalesce(r.vendor,'') as Vendor,
      count(*) over (partition by r.asset_id) as "Repairs on asset" ${costs}
      from asset_repairs r join assets a on a.id=r.asset_id and a.company_id=r.company_id
      where r.company_id=? order by r.opened_at desc,r.id`).all(company) as Row[];
    const calendar = (d:string)=>validDate(d)?d:Number.isFinite(Date.parse(d))?sydneyDate(new Date(d)):"";
    return rows.map(row=>{
      const Opened=calendar(String(row.Opened)), Resolved=calendar(String(row.Resolved));
      const end=Resolved || (["repaired","not_repairable"].includes(String(row.Status))?"":today);
      return {...row,...geo(String(row.Site)),Opened,Resolved,Days:Opened && end && end>=Opened?days(Opened,end):""};
    });
  }
  if (report==="recovery") {
    // Reproduce the offboarding item selection without invoking the alert generator.
    const rows=db.prepare(`with links as (
      select o.company_id,o.id,a.id as allocation from asset_offboardings o
      join asset_allocations a on a.company_id=o.company_id and a.employee_id=o.employee_id and a.returned_at is null
      where o.company_id=? and o.status='received'
      union select company_id,request_id,allocation_id from asset_offboarding_items where company_id=?
    ), devices as (
      select l.company_id,l.id,l.allocation,s.name as tag,case when a.returned_at is not null or i.received=1 then 1 else 0 end as back
      from links l join asset_allocations a on a.company_id=l.company_id and a.id=l.allocation
      join assets s on s.id=a.asset_id and s.company_id=a.company_id
      left join asset_offboarding_items i on i.request_id=l.id and i.company_id=l.company_id and i.allocation_id=l.allocation
    ) select o.ticket_number as Ticket, coalesce(json_extract(o.data,'$.employeeName'),'') as Employee,
      coalesce(json_extract(o.data,'$.location'),'') as Site,o.end_date as "Last day",o.status as Status,
      count(d.allocation) as Total, coalesce(sum(d.back),0) as Received,
      coalesce(group_concat(case when d.back=0 then d.tag end,', '),'') as "Outstanding tags"
      from asset_offboardings o left join devices d on d.id=o.id and d.company_id=o.company_id where o.company_id=?
      group by o.id order by o.end_date,o.id`).all(company,company,company) as Row[];
    return rows.map(row=>{
      const Outstanding=Number(row.Total)-Number(row.Received), end=String(row["Last day"]);
      const Recovery=!row.Total?"No items recorded":!Outstanding?"Recovered":!validDate(end)?"Undated":end<today?"Overdue":"Outstanding";
      return {...row,...geo(String(row.Site)),Outstanding,Recovery};
    });
  }
  const devices = new Map<string,{tags:string[];laptops:number}>();
  if (["exceptions","onboarding","stock"].includes(report)) {
    const active = db.prepare(`select x.employee_id as person,a.name as tag,a.type as type from asset_allocations x
      join assets a on a.company_id=x.company_id and a.id=x.asset_id
      where x.company_id=? and x.returned_at is null order by a.name`).all(company) as {person:string;tag:string;type:string}[];
    for (const d of active) {
      const group=devices.get(d.person) || {tags:[],laptops:0};
      group.tags.push(d.tag);
      if (laptop(d.type)) group.laptops++;
      devices.set(d.person,group);
    }
  }
  if (report==="exceptions") {
    const people=db.prepare(`select id,employee_id as number,full_name as name,coalesce(department,'') as department,status,
      coalesce(location,'') as location,corp_country as corpCountry,corp_state as corpState from asset_employees
      where company_id=? and coalesce(onboarding_pending,0)=0 order by full_name,id`).all(company) as Array<Record<string,string> & {id:string;status:string}>;
    const result:Row[]=[];
    for (const p of people) {
      const {tags,laptops}=devices.get(p.id) || {tags:[],laptops:0};
      const g=employeeGeography(p,hierarchy);
      const reasons = [p.status==="Active" && !tags.length && "No devices", laptops>1 && "Multiple laptops",
        p.status==="Inactive" && tags.length>0 && "Inactive with devices"];
      for (const Exception of reasons) if (Exception) result.push({Exception,Employee:p.name,"Employee ID":p.number,Department:p.department,
        Status:p.status,Devices:tags.length,Laptops:laptops,"Asset tags":tags.join(", "),Site:g.location,State:g.area||missing,
        Country:g.country||missing,Region:g.region||missing});
    }
    return result;
  }
  const demand=new Map<string,{site:string;count:number}>();
  if (report==="onboarding" || report==="stock") {
    const starters=db.prepare(`select o.ticket_number as Ticket,o.employee_name as Employee,o.location as Site,
      o.joining_date as "Joining date",o.laptop_type as "Requested laptop",o.status as Status,
      coalesce(o.employee_id,(select e.id from asset_employees e where e.company_id=o.company_id and trim(o.employee_email)!=''
        and lower(e.work_email)=lower(o.employee_email) order by e.created_at limit 1),'') as person
      from asset_onboardings o where o.company_id=? and o.status not in ('completed','transferred')
      order by o.joining_date,o.id`).all(company) as Record<string,string>[];
    const result:Row[]=[];
    for (const row of starters) {
      const group=devices.get(row.person);
      const joining=row["Joining date"];
      const Readiness=group?.laptops?"Laptop assigned":!validDate(joining)?"Undated":joining<today?"Overdue":"Needs laptop";
      result.push({...row,...geo(row.Site),Readiness,"Asset tags":group?.tags.join(", ") || ""});
      if (!group?.laptops && validDate(joining) && days(today,joining)<=30) {
        const key=siteKey(row.Site);
        demand.set(key,{site:row.Site,count:(demand.get(key)?.count || 0)+1});
      }
    }
    if (report==="onboarding") return result;
  }
  const assets=db.prepare(`select ${assetColumns},a.status as Status,coalesce(a.warranty_end_date,'') as "Warranty ends",
    coalesce(a.purchase_date,'') as Purchased from assets a where a.company_id=? order by a.name,a.id`).all(company) as Record<string,string>[];
  const result:Row[]=[];
  const stock=new Map<string,Row>();
  function stockRow(site:string,type:string) {
    const key=JSON.stringify([siteKey(site),type.trim().toLowerCase()]);
    let row=stock.get(key);
    if (!row) {
      row={...geo(site),Type:type,Available:0,Assigned:0,"In repair":0,Other:0,Total:0,Demand:"",Shortfall:"",Supply:""};
      stock.set(key,row);
    }
    return row;
  }
  for (const row of assets) {
    const retired=["Retired","Disposed","Decommissioned"].includes(row.Status);
    const purchase=row.Purchased, expiry=row["Warranty ends"];
    const dated=validDate(purchase) && purchase<=today;
    const base={...row,...geo(row.Site)};
    if (report==="stock" && !retired) {
      const group=stockRow(row.Site,laptop(row.Type)?"Laptop":row.Type);
      group.Total=Number(group.Total)+1;
      const field=row.Status==="In Repair"?"In repair":row.Status;
      if (["Available","Assigned","In repair"].includes(field)) group[field]=Number(group[field])+1;
      else group.Other=Number(group.Other)+1;
    } else if (report==="quality") {
      const issues=[!row["Serial number"].trim() && "Serial number", !row.Site.trim() && "Site",!dated && "Purchase date",!validDate(expiry) && "Warranty end"].filter(Boolean);
      if (issues.length) result.push({...base,"Missing or invalid":issues.join(", "),Issues:issues.length});
    } else if (report==="warranty" && !retired) {
      const left=validDate(expiry)?days(today,expiry):"";
      const Coverage=left===""?"Missing or invalid":left<0?"Expired":left<=30?"0–30 days":left<=60?"31–60 days":left<=90?"61–90 days":left<=180?"91–180 days":"Over 180 days";
      result.push({...base,Coverage,"Days left":left});
    } else if (report==="age") {
      const years=dated?Number(today.slice(0,4))-Number(purchase.slice(0,4))-Number(today.slice(5)<purchase.slice(5)):"";
      result.push({...base,Years:years,"Age band":years===""?"Missing or invalid":years<1?"Under 1 year":years<3?"1 to under 3 years":years<4?"3 to under 4 years":"4+ years"});
    }
  }
  if (report==="stock") {
    for (const {site} of demand.values()) stockRow(site,"Laptop");
    for (const row of stock.values()) {
      const key=row.Site===missing?"":siteKey(String(row.Site));
      if (row.Type==="Laptop") {
        row.Demand=demand.get(key)?.count || 0;
        if (key && sites.has(key)) row.Shortfall=Math.max(0,row.Demand-Number(row.Available));
      }
      row.Supply=!key || !sites.has(key)?"Unknown site":row.Shortfall?"Shortage":row.Available?"In stock":"No available stock";
      result.push(row);
    }
  }
  if (report==="warranty") result.sort((a,b)=>String(a["Warranty ends"]||"9999").localeCompare(String(b["Warranty ends"]||"9999")));
  return result;
}

export function operationalReport(db:Database.Database,company:string,config:Options,today:string,financial:boolean,hierarchy:Geography[]) {
  const def=reports[config.report];
  const available=[...def.columns];
  if (config.report==="repairs" && financial) available.push("Cost","Currency");
  const columns=config.columns.length ? config.columns.filter(c=>available.includes(c)) : available;
  const [from,to]=dateRange(config,today);
  const range=from||to ? def.date+" · "+(from||"Any start")+" to "+(to||"Any end") : "All dates";
  const query=config.query.trim().toLowerCase();
  const choices=new Map(filterFields.filter(field=>available.includes(field)).map(field=>[field,new Set<string>()]));
  const selected=Object.entries(config.filters).filter(([,values])=>values.length).map(([field,values])=>({field,set:new Set(values)}));
  const field={
    warranty:"Coverage", age:"Age band", exceptions:"Exception", stock:"Supply",
    onboarding:"Readiness", recovery:"Recovery", repairs:"Status", quality:"Missing or invalid",
  }[config.report];
  const counts=new Map<string,number>();
  const rows:(string|number)[][]=[];
  for (const row of reportRows(db,company,config.report,today,financial,hierarchy)) {
    for (const [field,values] of choices) values.add(String(row[field]||missing));
    const date=String(row[def.date] || "");
    if ((from||to) && (!validDate(date) || date<from || (to && date>to))) continue;
    if (selected.some(({field,set})=>!set.has(String(row[field]||missing)))) continue;
    if (query && !available.some(c=>String(row[c]??"").toLowerCase().includes(query))) continue;
    const label=String(row[field] || missing);
    counts.set(label,(counts.get(label) || 0)+1);
    rows.push(columns.map(c=>row[c]??""));
  }
  const options=Object.fromEntries([...choices].map(([key,values])=>[key,[...values].sort()]));
  return {today,columns,available,rows,options,total:rows.length,range,breakdown:{field,counts:[...counts]}};
}
