import { useState, type ReactNode } from "react";
import { ChartNoAxesColumn, Laptop, Users } from "lucide-react";
import { assetStatusLabel, type AssetReportRow } from "@/lib/reporting/asset-report";
import type { PeopleReportRow } from "@/lib/reporting/people-report";

const percent = new Intl.NumberFormat("en-AU", { style: "percent", maximumFractionDigits: 1 });
function share(value: number, total: number) {
  if (value > 0 && value / total < 0.001) return "<0.1%";
  if (value < total && value / total > 0.999) return ">99.9%";
  return percent.format(value / total);
}

export function ReportBars({ title, counts, total, onPick, selected, keepOrder, children }: {
  title: string;
  counts: [string, number][];
  total: number;
  onPick?: (value: string) => void;
  selected?: string;
  keepOrder?: boolean;
  children?: ReactNode;
}) {
  const [expanded,setExpanded] = useState(false);
  const ranked = keepOrder ? [...counts] : [...counts].sort((a,b) => b[1] - a[1]);
  return <section className="rc-chart" aria-label={title}>
    <div className="rc-head"><h3><ChartNoAxesColumn size={18} aria-hidden/>{title}</h3>{children}</div>
    {!ranked.length && <p>None to show.</p>}
    {ranked.length > 6 && <button type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {expanded ? "Show top 6" : "Show all "+ranked.length.toLocaleString()+" groups"}
    </button>}
    {ranked.slice(0,expanded ? ranked.length : 6).map(([label, n], i) => {
      const content = <>
        <span>{label || "Not recorded"}</span><strong>{n.toLocaleString()}</strong><small>{share(n,total)}</small>
        <svg viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true">
          <rect width={100*n/total} height="5"/>
        </svg>
      </>;
      return onPick && label
        ? <button type="button" className="rc-bar" key={label} aria-pressed={selected===label} onClick={()=>onPick(label)}>{content}</button>
        : <div className="rc-bar" key={i}>{content}</div>;
    })}
  </section>;
}

function group(labels: string[]) {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) || 0) + 1);
  return [...counts.entries()];
}

const dimensions = { region: "Region", country: "Country", location: "Location" };
type Dimension = keyof typeof dimensions | "assetType" | "brand" | "deviceCount";
type Field = Dimension | "status" | "deviceStatus";

export function ReportCharts({ assets, people, filters, onFilter }: {
  filters: Record<Field,string>;
  onFilter: (field: Field, value: string) => void;
} & ({ assets: AssetReportRow[]; people?: never } | { people: PeopleReportRow[]; assets?: never })) {
  const [by, setBy] = useState<Dimension>(people ? "deviceCount" : "assetType");
  const choices = people ? { deviceCount: "Device count", ...dimensions } : { assetType: "Asset type", brand: "Brand", ...dimensions };
  const statuses = group(people ? people.map(row=>row.deviceStatus) : assets.map(row=>row.status));
  const status = people ? "deviceStatus" : "status";
  const assigned = statuses.find(([name])=>name==="Assigned")?.[1] ?? 0;
  const total = (people || assets).length;
  const groups = group(people
    ? people.map(row=>String(by==="brand" || by==="assetType" ? row.deviceCount : row[by]))
    : assets.map(row=>row[by==="deviceCount" ? "assetType" : by] ?? ""));
  const Icon = people ? Users : Laptop;
  const pick = (field: Field, value: string) => onFilter(field, filters[field]===value ? "" : value);
  return <div className="rc-dashboard">
    <section className="rc-chart rc-metric" aria-live="polite">
      <h3><Icon size={18} aria-hidden/>{people ? "People" : "Assets"} in selection</h3>
      <strong>{total.toLocaleString()}</strong>
      <div className="rc-ring">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="52"/>
          <circle cx="60" cy="60" r="52" pathLength="100" strokeDasharray={100*assigned/total+" 100"} transform="rotate(-90 60 60)"/>
        </svg>
        <b>{share(assigned,total)}</b>
      </div>
      <p>{assigned.toLocaleString()} {people ? "with devices" : "assigned"}</p>
    </section>
    <ReportBars title={people ? "Device assignment" : "Asset status"} total={total}
      counts={statuses.map(([name,n])=>[assetStatusLabel(name),n])} selected={assetStatusLabel(filters[status])}
      onPick={label=>pick(status,label==="Instock" ? "Available" : label)}/>
    <ReportBars title="Breakdown" total={total} counts={groups} selected={filters[by]} onPick={label=>pick(by,label)}>
      <select aria-label="Group by" value={by} onChange={e=>setBy(e.target.value as Dimension)}>
        {Object.entries(choices).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
    </ReportBars>
  </div>;
}
