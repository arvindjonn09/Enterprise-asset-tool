"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, ArrowRightLeft, ArrowUpRight, Boxes, CalendarClock, ChartColumn, ChevronRight, Download,
  FileClock, FileSpreadsheet, History, Hourglass, Laptop, ListChecks, Mail, Monitor, PackageCheck, Search, ShieldCheck,
  TriangleAlert, UserPlus, UserRoundSearch, Users, Wrench } from "lucide-react";
import type { Data } from "../assets/assets-page";
import { ReportBuilder } from "../assets/report-builder";
import { SummaryReportBuilder } from "../assets/summary-report-builder";
import { buildPeopleReportRows } from "@/lib/reporting/people-report";
import type { SummaryType } from "@/lib/reporting/summary-report";
import { reports, reportIds, type ReportId } from "@/lib/reporting/operational-options";
import { LifecycleReport } from "./lifecycle-report";
import { OperationalReports } from "./operational-reports";
import { ScheduledInventoryReport } from "./scheduled-inventory-report";
import "./reports-centre.css";

const builders = [
  ["assets", Laptop, "Asset report", "Filter by location, type, brand or model. View one row per device.", "Excel · PDF"],
  ["people", Users, "People report", "Check device counts and see which laptops each employee holds.", "Excel · PDF"],
  ["lifecycle", Hourglass, "Lifecycle & warranty", "See asset age, warranty cover and missing dates in charts.", "Charts"],
  ["summary", ChartColumn, "Summary report", "Compare asset and employee totals across locations.", "Pivot table · Excel"],
  ["scheduled", CalendarClock, "Scheduled inventory", "Choose recipients, workbook contents and a delivery time.", "Email · Excel"],
] as const;
const operations: Record<ReportId, [typeof Laptop, string]> = {
  warranty: [ShieldCheck, "Expired and upcoming coverage"],
  age: [History, "Years since purchase"],
  stock: [Boxes, "Available stock and starter demand"],
  quality: [ListChecks, "Missing dates, serial numbers or locations"],
  exceptions: [UserRoundSearch, "Missing devices or multiple laptops"],
  onboarding: [UserPlus, "Equipment for new starters"],
  recovery: [PackageCheck, "Outstanding returns"],
  repairs: [Wrench, "Repair history and resolution times"],
};
const registers = [
  ["/assets", Laptop, "Complete asset register", "All recorded assets"],
  ["/allocations?focus=active", Monitor, "Current holdings", "Devices by employee"],
  ["/allocations", ArrowRightLeft, "Assignment & return history", "Device movements"],
  ["/assets?focus=attention", TriangleAlert, "Lost, stolen & repair", "Assets needing attention"],
  ["/assets?focus=warranty", ShieldCheck, "Upcoming warranties", "Assets due within 90 days"],
  ["/activity?focus=audit", FileClock, "Activity & audit", "Recent changes and audit history"],
] as const;

export function Reports({ data, query, setQuery, isAdmin }: {
  data: Data; query: string; setQuery: (value: string) => void; isAdmin: boolean;
}) {
  const { section } = useParams<{section?:string}>();
  const router = useRouter();
  const [source, setSource] = useState<SummaryType>("assets");
  const { canExport, canAudit } = data.permissions;
  const hierarchy = data.referenceData.locationHierarchy;
  const people = useMemo(() => (!section && source === "people") || section === "people" || section === "summary"
    ? buildPeopleReportRows(data.employees, data.allocations, hierarchy || []) : [], [section, source, data, hierarchy]);
  useEffect(() => {
    if (!section && window.location.hash === "#scheduled-inventory-report") router.replace("/reports/scheduled");
  }, [section, router]);

  if (section) {
    const operation = reportIds.find(key => key === (section === "ageing" ? "age" : section));
    const builder = builders.find(([key]) => key === section);
    return <section className="page rc" key={section}>
      <Link href="/reports" className="rc-back"><ArrowLeft size={17}/>All reports</Link>
      <h1>{operation ? reports[operation].title : builder?.[2]}</h1>
      {operation && <OperationalReports report={operation} canExport={canExport}/>}
      {section === "lifecycle" && <LifecycleReport assets={data.assets}/>}
      {section === "scheduled" && (isAdmin ? <ScheduledInventoryReport view="report"/> : <p>Administrator access required.</p>)}
      {(section === "assets" || section === "people") && <ReportBuilder type={section} data={data} people={people}/>}
      {section === "summary" && <>
        <div className="rc-actions" role="group" aria-label="Summary source">
          {(["assets","people"] as const).map(key => <button key={key} aria-pressed={source===key}
            className={source===key?"primary":""} onClick={()=>setSource(key)}>{key==="assets"?"Assets":"People"}</button>)}
        </div>
        <SummaryReportBuilder type={source} assets={data.assets} locationHierarchy={hierarchy || []} peopleRows={people} canExport={canExport}/>
      </>}
    </section>;
  }

  const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const cards = builders.filter(([key,,title,description,format]) =>
    (key !== "scheduled" || isAdmin) && matches([title,description,format].join(" ")));
  const ops = (Object.keys(operations) as ReportId[]).filter(key => matches(reports[key].title+" "+operations[key][1]));
  const links = registers.filter(([href,,title,detail]) => (canAudit || !href.includes("audit")) && matches(title+" "+detail));
  return <section className="page rc">
    <div className="rc-head">
      <div><h1>Reports</h1><p>Explore the dashboard or search the report library.</p></div>
      <label className="rc-search"><Search size={18}/><input type="search" placeholder="Search reports, e.g. warranty" aria-label="Search reports" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    </div>
    {!query.trim() && <>
      <div className="rc-head">
        <div className="rc-actions" role="group" aria-label="Dashboard source">
          {(["assets","people"] as const).map(key => <button key={key} aria-pressed={source===key}
            className={source===key?"primary":""} onClick={()=>setSource(key)}>{key==="assets"?"Assets":"People"}</button>)}
        </div>
        <a href="#report-library">Browse reports</a>
      </div>
      <ReportBuilder key={source} type={source} data={data} people={people} overview/>
    </>}
    <div id="report-library"><h2>Report library</h2><p>Dashboard filters carry over to the matching asset or people report only.</p></div>
    {!!cards.length && <div><h2>Build &amp; schedule</h2><div className="rc-cards">
      {cards.map(([key,Icon,title,description,format]) => <Link className="rc-tile" key={key} href={"/reports/"+key}>
        <span className="rc-head"><span className={"rc-icon rc-"+key}><Icon size={26}/></span><ArrowUpRight size={18}/></span>
        <h3>{title}</h3><p>{description}</p>
        <small>{key==="scheduled"?<Mail size={16}/>:<FileSpreadsheet size={16}/>}{format}</small>
      </Link>)}
    </div></div>}
    {!!ops.length && <div><h2>Operational reports</h2><div className="rc-list">
      {ops.map(key => {
        const [Icon, detail] = operations[key];
        return <Link href={"/reports/"+(key==="age"?"ageing":key)} key={key}><Icon/><span><strong>{reports[key].title}</strong><small>{detail}</small></span><ChevronRight/></Link>;
      })}
    </div></div>}
    {!!links.length && <div><h2>Registers &amp; activity</h2><div className="rc-list">
      {links.map(([href,Icon,title,detail]) => <Link href={href} key={href}><Icon/><span><strong>{title}</strong><small>{detail}</small></span><ChevronRight/></Link>)}
    </div></div>}
    {!cards.length && !ops.length && !links.length && <p role="status">No matching reports. Try another search.</p>}
    {canExport && <details><summary>Full data export</summary>
      <p>This workbook includes all data available to your role, regardless of report filters.</p>
      <a className="button" href="/api/assets?format=all-xlsx"><Download size={16}/>Download all data</a>
    </details>}
  </section>;
}
