"use client";

import { useMemo } from "react";
import Link from "next/link";
import { CalendarX2, Hourglass, ShieldAlert, ShieldOff } from "lucide-react";
import type { Data } from "../assets/assets-page";
import { sydneyDate } from "../dashboard/warranty-summary";
import { ReportBars } from "./report-charts";

type Asset = Data["assets"][number];

const inactive = ["retired", "disposed", "decommissioned"];
const dayMs = 86400000;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: string) => isoDate.test(value) && Number.isFinite(Date.parse(value));
const percent = new Intl.NumberFormat("en-AU", { style: "percent", maximumFractionDigits: 0 });

function tally(rows: Asset[], key: (row: Asset) => string): [string, number][] {
  const counts = new Map<string, number>();
  for (const row of rows) { const name = key(row).trim() || "Not recorded"; counts.set(name, (counts.get(name) || 0) + 1); }
  return [...counts.entries()];
}

export function LifecycleReport({ assets }: { assets: Asset[] }) {
  const report = useMemo(() => {
    const now = new Date();
    const today = sydneyDate(now);
    const active = assets.filter(row => !inactive.includes(row.status.toLowerCase()));
    const years = (row: Asset) => validDate(row.purchaseDate) ? (now.getTime() - Date.parse(row.purchaseDate)) / (365.25 * dayMs) : null;
    const buckets = [["Under 1 year", 0, 1], ["1 to 2 years", 1, 2], ["2 to 3 years", 2, 3], ["3 to 4 years", 3, 4], ["4 to 5 years", 4, 5], ["5+ years", 5, Infinity]] as const;
    const ageCounts: [string, number][] = buckets.map(([label]) => [label, 0]);
    let noPurchase = 0;
    const aged: Asset[] = [];
    for (const row of active) {
      const age = years(row);
      if (age === null) { noPurchase++; continue; }
      const index = buckets.findIndex(([, from, to]) => age >= from && age < to);
      if (index >= 0) ageCounts[index][1]++;
      if (age >= 4) aged.push(row);
    }
    const expired: Asset[] = [], soon: Asset[] = [], covered: Asset[] = [], noWarranty: Asset[] = [];
    for (const row of active) {
      if (!validDate(row.warrantyEndDate)) noWarranty.push(row);
      else if (row.warrantyEndDate < today) expired.push(row);
      else if ((Date.parse(row.warrantyEndDate) - Date.parse(today)) / dayMs <= 90) soon.push(row);
      else covered.push(row);
    }
    const noPurchaseRows = active.filter(row => !validDate(row.purchaseDate));
    return { total: active.length, ageCounts, aged, expired, soon, covered, noWarranty, noPurchase, noPurchaseRows };
  }, [assets]);

  const { total } = report;
  if (!total) return <p role="status">No active assets recorded yet. Add assets to see lifecycle and warranty planning.</p>;
  const tiles = [
    ["Aged 4+ years", report.aged.length, Hourglass, "Replacement candidates"],
    ["Out of warranty", report.expired.length, ShieldAlert, "Warranty end date has passed"],
    ["No warranty date", report.noWarranty.length, ShieldOff, "Coverage cannot be confirmed"],
    ["No purchase date", report.noPurchase, CalendarX2, "Age cannot be calculated"],
  ] as const;
  const warrantyCounts: [string, number][] = [
    ["Expired", report.expired.length], ["Expires within 90 days", report.soon.length],
    ["In warranty", report.covered.length], ["No warranty date", report.noWarranty.length],
  ];
  const gaps = tally([...new Set([...report.noWarranty, ...report.noPurchaseRows])], row => row.assetType);
  return <>
    <p>Based on {total.toLocaleString()} active assets. Retired, disposed and decommissioned assets are excluded.</p>
    <div className="rc-kpis">
      {tiles.map(([label, value, Icon, hint]) => <section className="rc-chart rc-kpi" key={label} aria-label={label}>
        <Icon size={22} aria-hidden/>
        <strong>{value.toLocaleString()}</strong>
        <span>{label}</span>
        <small>{percent.format(value / total)} of assets · {hint}</small>
        <svg viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true"><rect width={100 * value / total} height="5"/></svg>
      </section>)}
    </div>
    <div className="rc-plots">
      <ReportBars title="Age of assets" counts={report.ageCounts} total={total} keepOrder>
        {report.noPurchase > 0 && <small>{report.noPurchase.toLocaleString()} without a purchase date</small>}
      </ReportBars>
      <ReportBars title="Warranty status" counts={warrantyCounts} total={total} keepOrder/>
      <ReportBars title="Aged 4+ years by asset type" counts={tally(report.aged, row => row.assetType)} total={Math.max(report.aged.length, 1)}/>
      <ReportBars title="Out of warranty by asset type" counts={tally(report.expired, row => row.assetType)} total={Math.max(report.expired.length, 1)}/>
      <ReportBars title="Missing dates by asset type" counts={gaps} total={Math.max(gaps.reduce((sum, [, n]) => sum + n, 0), 1)}/>
      <ReportBars title="Aged 4+ years by location" counts={tally(report.aged, row => row.location)} total={Math.max(report.aged.length, 1)}/>
    </div>
    <p><Link href="/reports/warranty">Open the warranty report</Link> · <Link href="/reports/ageing">Open the age report</Link> · <Link href="/reports/quality">Open the data quality report</Link></p>
  </>;
}
