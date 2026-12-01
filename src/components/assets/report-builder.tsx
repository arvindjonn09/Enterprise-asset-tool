"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { peopleReportEmploymentTypes, type PeopleReportRow } from "@/lib/reporting/people-report";
import type { SummaryType } from "@/lib/reporting/summary-report";

type AssetOption = { location: string; assetType: string; status: string };

export function ReportBuilder({
  assets,
  peopleRows,
  reportType,
  setReportType,
  canExport,
}: {
  assets: AssetOption[];
  peopleRows: PeopleReportRow[];
  reportType: SummaryType;
  setReportType: (type: SummaryType) => void;
  canExport: boolean;
}) {
  const [region, setRegion] = useState("");
  const [country, setCountry] = useState("");
  const [state, setState] = useState("");
  const [peopleLocation, setPeopleLocation] = useState("");
  const locations = [...new Set(assets.map((asset) => asset.location).filter(Boolean))].sort();
  const assetTypes = [...new Set(assets.map((asset) => asset.assetType).filter(Boolean))].sort();
  const statuses = [...new Set(assets.map((asset) => asset.status).filter(Boolean))].sort();
  const options = (values: string[]) => [...new Set(values)].sort();
  const regions = options(peopleRows.map((row) => row.region));
  const countries = options(peopleRows.filter((row) => !region || row.region === region).map((row) => row.country));
  const states = options(peopleRows.filter((row) => (!region || row.region === region) && (!country || row.country === country)).map((row) => row.state));
  const peopleLocations = options(peopleRows.filter((row) => (!region || row.region === region) && (!country || row.country === country) && (!state || row.state === state)).map((row) => row.location));

  return (
    <section className="report-builder card">
      <div>
        <h2>Build report</h2>
        <p>Choose a report type, set filters, then choose Excel or PDF.</p>
      </div>
      <form action="/api/assets" method="get">
        <label>
          <span>Report type</span>
          <select name="reportType" value={reportType} onChange={(event) => setReportType(event.target.value as SummaryType)}>
            <option value="assets">Assets</option>
            <option value="people">People / users</option>
          </select>
        </label>
        {reportType === "assets" ? <>
          <label>
            <span>Location</span>
            <select name="location" defaultValue="">
              <option value="">All locations</option>
              {locations.map((location) => <option key={location}>{location}</option>)}
            </select>
          </label>
          <label>
            <span>Asset type</span>
            <select name="assetType" defaultValue="">
              <option value="">All asset types</option>
              {assetTypes.map((assetType) => <option key={assetType}>{assetType}</option>)}
            </select>
          </label>
          <label>
            <span>Status</span>
            <select name="status" defaultValue="">
              <option value="">All statuses</option>
              {statuses.map((status) => (
                <option key={status} value={status === "Available" ? "Instock" : status}>
                  {status === "Available" ? "Instock" : status}
                </option>
              ))}
            </select>
          </label>
        </> : <>
          <label>
            <span>Employment type</span>
            <select key="employmentType" name="employmentType" defaultValue="">
              <option value="">All employment types</option>
              {peopleReportEmploymentTypes.map((type) => <option key={type}>{type}</option>)}
            </select>
          </label>
          <label>
            <span>Region</span>
            <select name="region" value={region} onChange={(event) => { setRegion(event.target.value); setCountry(""); setState(""); setPeopleLocation(""); }}>
              <option value="">All regions</option>
              {regions.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label>
            <span>Country</span>
            <select name="country" value={country} onChange={(event) => { setCountry(event.target.value); setState(""); setPeopleLocation(""); }}>
              <option value="">All countries</option>
              {countries.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label>
            <span>State</span>
            <select name="state" value={state} onChange={(event) => { setState(event.target.value); setPeopleLocation(""); }}>
              <option value="">All states</option>
              {states.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label>
            <span>City / location</span>
            <select name="location" value={peopleLocation} onChange={(event) => setPeopleLocation(event.target.value)}>
              <option value="">All locations</option>
              {peopleLocations.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label>
            <span>Device status</span>
            <select name="deviceStatus" defaultValue="">
              <option value="">All statuses</option>
              <option value="Assigned">Assigned</option>
              <option value="Not assigned">Not assigned</option>
            </select>
          </label>
        </>}
        <label>
          <span>Download format</span>
          <select name="format" defaultValue="xlsx">
            <option value="xlsx">Excel (.xlsx)</option>
            <option value="pdf">PDF (.pdf)</option>
          </select>
        </label>
        <button className="button primary" disabled={!canExport}>
          <Download size={16} />
          View report
        </button>
      </form>
      {!canExport && <p className="error">You do not have permission to export reports.</p>}
    </section>
  );
}
