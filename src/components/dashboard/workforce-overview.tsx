import { useRef } from "react";
import { ChevronRight, Globe } from "lucide-react";
import type { OverviewData, Scope } from "@/lib/dashboard/location-summary";
import { workforceSummary } from "@/lib/dashboard/workforce-summary";
import { Ring } from "./country-overview";
import "./workforce-overview.css";

const world = { region: "", country: "", area: "", site: "" };

export function WorkforceOverview({ data, scope, onScope }: {
  data: OverviewData; scope: Scope; onScope: (next: Scope) => void;
}) {
  const { field, totals, groups } = workforceSummary(data, scope);
  const level = field === "area" ? "state" : field;
  const max = Math.max(1, ...groups.map(row => row.total));
  const heading = useRef<HTMLHeadingElement>(null);
  const navigate = (next: Scope) => {
    heading.current?.focus({ preventScroll: true });
    onScope(next);
  };
  const region = { ...world, region: scope.region };
  const country = { ...region, country: scope.country };
  const back = scope.area || scope.site ? country : scope.country ? region : world;
  const series = [
    { label: "Full-time", count: totals.full },
    { label: "Contractors", count: totals.contractors },
    ...(totals.other ? [{ label: "Other / unknown", count: totals.other }] : []),
  ];
  return <div className="eo-panel eo-workforce">
    <header><div><h3 tabIndex={-1} ref={heading} aria-live="polite">Users by {level}</h3>
      <p>Active employees only. Each person counts once, regardless of devices assigned.</p></div></header>
    <nav className="eo-path" aria-label="Workforce drill-down">
      <button onClick={()=>navigate(world)}><Globe size={15}/>Worldwide</button>
      {scope.region && <button onClick={()=>navigate(region)}>{scope.region}</button>}
      {scope.country && <button onClick={()=>navigate(country)}>{scope.country}</button>}
      {scope.area && <span>{scope.area}</span>}{scope.site && <span>{scope.site}</span>}
      {Object.values(scope).some(Boolean) && <button onClick={()=>navigate(back)}>← Back</button>}
    </nav>
    <div className="eo-work-grid">
      <Ring series={series} total={totals.total} label="Active users"/>
      <div className="eo-barlist">
        <div className="eo-bars eo-bars-head"><span>{level === "state" ? "State" : field === "country" ? "Country" : "Region"}</span><span/>
          <span>Full-time</span><span>Contractors</span><span>Other</span><span>Total</span></div>
        {groups.map(row=>{
          const content = <>
            <span>{row.label}</span>
            <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
              <rect width={100*row.full/max} height="10" className="eo-series-0"/>
              <rect x={100*row.full/max} width={100*row.contractors/max} height="10" className="eo-series-1"/>
              <rect x={100*(row.full+row.contractors)/max} width={100*row.other/max} height="10" className="eo-series-2"/>
            </svg>
            <b>{row.full.toLocaleString()}</b><b>{row.contractors.toLocaleString()}</b><span>{row.other.toLocaleString()}</span>
            <strong>{row.total.toLocaleString()}</strong>
          </>;
          return field==="area" ? <div key={row.label} className="eo-bars">{content}</div> :
            <button key={row.label} className="eo-bars" disabled={!row.total}
              aria-label={`${row.label}, ${row.full} full-time, ${row.contractors} contractors, ${row.other} other, ${row.total} total`}
              onClick={()=>navigate({...scope,[field]:row.label})}>{content}<ChevronRight size={15}/></button>;
        })}
        {!totals.total && <p className="eo-empty">No active employees match these filters.</p>}
      </div>
    </div>
    <p className="eo-footnote">{field!=="area" && `Select a ${level} to compare ${field==="region"?"countries":"states"}. `}
      Bars compare headcount with the largest group. Other includes missing or different employment types.</p>
  </div>;
}
