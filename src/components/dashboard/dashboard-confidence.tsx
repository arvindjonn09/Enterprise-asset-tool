"use client";

import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clock3, Database, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

type Dashboard = {
  generatedAt: string;
  freshness: Array<{ source: string; lastSuccessfulSyncAt: string | null; status: "current" | "stale" | "unavailable" }>;
  metrics: Array<{ id: string; label: string; value: number; classification: string; definition: string; sourceUpdatedAt: string }>;
  quality: { verified: number; needsReview: number; stale: number; issues: Array<{ id: string; title: string; detail: string; href: string; source: string; severity: string }> };
};

const moneyIds = new Set(["totalPurchaseValueMinor", "estimatedReplacementBudgetMinor"]);

export function DashboardConfidence({ fallback, roleLabel, canViewFinancials }: { fallback: Record<string, number>; roleLabel: string; canViewFinancials: boolean }) {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  async function load() {
    setError("");
    try {
      const response = await fetch("/api/dashboard", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Dashboard unavailable.");
      setDashboard(body);
    } catch (next) { setError(next instanceof Error ? next.message : "Dashboard unavailable."); }
  }
  useEffect(() => { const timer = window.setTimeout(() => void load()); return () => window.clearTimeout(timer); }, []);
  const metrics = dashboard?.metrics || Object.entries(fallback).slice(0, 6).map(([id, value]) => ({ id, label: id, value, classification: "calculated", definition: "Current application total.", sourceUpdatedAt: "" }));
  const auditExperience = roleLabel === "Auditor" || roleLabel === "Viewer";
  const fieldExperience = roleLabel === "Editor";
  const context = auditExperience
    ? { eyebrow: "Evidence and provenance", title: "Verify records with confidence", copy: "Search custody history, inspect exceptions, and trace every reported figure.", links: [["/assets", "Find asset"], ["/activity", "View history"], ["/reports", "Open reports"]] }
    : fieldExperience
      ? { eyebrow: "Your operational workspace", title: "Finish the next job quickly", copy: "Identify equipment, resolve repair work, and record changes at the point of action.", links: [["/assets", "Find equipment"], ["/repairs", "Repair work"], ["/dispatch", "Dispatch"]] }
      : { eyebrow: "Decision-ready overview", title: "Know what needs action now", copy: "Prioritise custody exceptions, overdue work, stocktake progress, and replacement decisions.", links: [["/stocktakes", "Stocktake progress"], ["/repairs", "Repair decisions"], ...(canViewFinancials ? [["/financials", "Financial confidence"]] : [])] };
  return <section className="decision-dashboard" aria-labelledby="decision-dashboard-title">
    <div className="decision-heading"><div><span className="eyebrow">{context.eyebrow}</span><h2 id="decision-dashboard-title">{context.title}</h2><p>{context.copy} Totals come from one server snapshot.</p><nav className="dashboard-actions" aria-label={`${roleLabel} shortcuts`}>{context.links.map(([href, label]) => <Link href={href} key={href}>{label}</Link>)}</nav></div><button onClick={() => void load()} aria-label="Refresh decision overview"><RefreshCw size={17} />Refresh</button></div>
    {error && <p className="dashboard-error" role="alert">{error}</p>}
    <div className="decision-metrics">{metrics.map((item) => <article key={item.id}><span>{item.label}</span><strong>{moneyIds.has(item.id) ? new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 }).format(item.value / 100) : item.value.toLocaleString()}</strong><details><summary>{item.classification}</summary><p>{item.definition}</p></details></article>)}</div>
    {dashboard && <div className="confidence-grid">
      <article className="confidence-card"><div><Database size={20} /><h3>Data confidence</h3></div><div className="confidence-counts"><span className="verified"><CheckCircle2 />{dashboard.quality.verified} verified</span><span className="review"><AlertTriangle />{dashboard.quality.needsReview} need review</span><span className="stale"><Clock3 />{dashboard.quality.stale} stale</span></div><small>As of {new Date(dashboard.generatedAt).toLocaleString()}</small></article>
      <article className="confidence-card"><div><Clock3 size={20} /><h3>Source freshness</h3></div><ul>{dashboard.freshness.map((item) => <li key={item.source}><span>{item.source}</span><b className={item.status}>{item.status}</b></li>)}</ul></article>
    </div>}
    {!!dashboard?.quality.issues.length && <div className="quality-issues"><div><h3>Review queue</h3><span>{dashboard.quality.issues.length} deterministic checks</span></div>{dashboard.quality.issues.slice(0, 6).map((issue) => <Link key={issue.id} href={issue.href}><span><strong>{issue.title}</strong><small>{issue.detail}</small></span><b>{issue.source}</b></Link>)}</div>}
  </section>;
}
