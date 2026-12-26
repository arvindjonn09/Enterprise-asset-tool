"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import type { OverviewData } from "@/lib/dashboard/location-summary";
import { regionSummary, type RegionCounts } from "@/lib/dashboard/region-summary";
import "./regions-overview.css";

const share = (part: number, whole: number) => whole ? Math.round(100 * part / whole) : 0;

function Share({ part, whole }: { part: number; whole: number }) {
  const pct = share(part, whole);
  return <div className="ro-share"><div className="ro-track" aria-hidden="true"><div style={{ width: pct + "%" }}/></div><span>{whole ? pct + "%" : "—"}</span></div>;
}

function Cells({ row }: { row: RegionCounts }) {
  return <>
    <td className="ro-num">{row.fullTime.toLocaleString()}</td>
    <td className="ro-num">{row.contractor.toLocaleString()}</td>
    <td className="ro-num ro-strong">{row.users.toLocaleString()}</td>
    <td className="ro-num ro-strong">{row.devices.toLocaleString()}</td>
    <td className="ro-num">{row.assigned.toLocaleString()}</td>
    <td className="ro-num">{row.inStock.toLocaleString()}</td>
  </>;
}

const columns = ["Full-time", "Contractor", "Total users", "Devices", "Assigned", "In stock"];

function downloadCsv(rows: ReturnType<typeof regionSummary>) {
  const line = (cells: (string | number)[]) => cells.map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(",");
  const lines = [line(["Region", "Country", ...columns, "Sites"])];
  for (const region of rows.regions) {
    lines.push(line([region.name, "All countries", region.fullTime, region.contractor, region.users, region.devices, region.assigned, region.inStock, ""]));
    for (const c of region.countries) lines.push(line([region.name, c.name, c.fullTime, c.contractor, c.users, c.devices, c.assigned, c.inStock, c.sites.join("; ")]));
  }
  const t = rows.total;
  lines.push(line(["All regions", "", t.fullTime, t.contractor, t.users, t.devices, t.assigned, t.inStock, ""]));
  const url = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: "regions-overview.csv" });
  link.click();
  URL.revokeObjectURL(url);
}

export function RegionsOverview({ data }: { data: OverviewData }) {
  const summary = useMemo(() => regionSummary(data), [data]);
  const { regions, total } = summary;
  const [picked, setPicked] = useState("");
  const selected = regions.find(row => row.name === picked) || regions[0];
  return <section className="page ro">
    <Link href="/overview" className="ro-back"><ArrowLeft size={17} aria-hidden/>Overview</Link>
    <div className="ro-head">
      <div><h1>All regions</h1><p>Users by employment type, and devices by status, for every region.</p></div>
      {regions.length > 0 && <button type="button" onClick={() => downloadCsv(summary)}><Download size={16} aria-hidden/>Download for Excel</button>}
    </div>
    {!regions.length ? <p role="status">No employees or devices recorded yet.</p> : <>
      <div className="ro-kpis">
        <div><span>Users</span><strong>{total.users.toLocaleString()}</strong><small>{total.fullTime.toLocaleString()} full-time · {total.contractor.toLocaleString()} contractors</small></div>
        <div><span>Devices</span><strong>{total.devices.toLocaleString()}</strong><small>Across {regions.length.toLocaleString()} {regions.length === 1 ? "region" : "regions"}</small></div>
        <div><span>Assigned</span><strong className="ro-blue">{total.assigned.toLocaleString()}</strong><small>{share(total.assigned, total.devices)}% of devices</small></div>
        <div><span>In stock</span><strong className="ro-green">{total.inStock.toLocaleString()}</strong><small>Ready to allocate</small></div>
      </div>
      <h2>By region</h2>
      <div className="ro-scroll">
        <table className="ro-table">
          <thead><tr><th scope="col">Region</th>{columns.map(name => <th scope="col" className="ro-num" key={name}>{name}</th>)}<th scope="col">Assigned share</th></tr></thead>
          <tbody>{regions.map(region => <tr key={region.name} className={region === selected ? "ro-selected" : ""}>
            <th scope="row"><button type="button" className="ro-link" aria-pressed={region === selected} onClick={() => setPicked(region.name)}>{region.name}</button></th>
            <Cells row={region}/><td><Share part={region.assigned} whole={region.devices}/></td>
          </tr>)}</tbody>
          <tfoot><tr><th scope="row">All regions</th><Cells row={total}/><td><Share part={total.assigned} whole={total.devices}/></td></tr></tfoot>
        </table>
      </div>
      <p className="ro-hint">Select a region to see its countries and sites. Total users includes temporary and vendor staff. Devices exclude retired, decommissioned and disposed assets.</p>
      {selected && <>
        <h2>{selected.name} by country</h2>
        <div className="ro-scroll">
          <table className="ro-table">
            <thead><tr><th scope="col">Country</th>{columns.map(name => <th scope="col" className="ro-num" key={name}>{name}</th>)}<th scope="col">Sites</th></tr></thead>
            <tbody>{selected.countries.map(country => <tr key={country.name}>
              <th scope="row">{country.name}</th><Cells row={country}/><td className="ro-sites">{country.sites.join(", ") || "None recorded"}</td>
            </tr>)}</tbody>
            <tfoot><tr><th scope="row">{selected.name} total</th><Cells row={selected}/><td/></tr></tfoot>
          </table>
        </div>
      </>}
    </>}
  </section>;
}
