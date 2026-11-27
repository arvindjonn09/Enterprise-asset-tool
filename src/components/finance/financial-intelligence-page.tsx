'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, Download, Globe2, RefreshCw } from 'lucide-react';
import { AppSidebarNav } from '../navigation/app-sidebar-nav';
import { SidebarProfile } from "../profile/sidebar-profile";
import { AppMobileNav } from '../navigation/app-mobile-nav';
import { ProductBrand } from '../shared/product-brand';
import { financeCategories, type FinanceCategory, type FinanceReport } from '@/lib/finance/it-finance-types';
import { financeTotals, locationIds, locationPath } from '@/lib/finance/it-finance-summary';
import '../assets/assets-page.css';
import './financial-budget.css';

const money = (value: number) => new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', maximumFractionDigits: 2}).format(value / 100);
const tabs = [['overview', 'Executive Overview'], ['capex', 'CAPEX / All spending'], ['opex', 'OPEX'], ['assets', 'Asset Analysis'], ['vendors', 'Vendor Analysis'], ['departments', 'Department Costs'], ['trends', 'Financial Trends']] as const;
type Tab = typeof tabs[number][0];
function Totals({allocated, spent, remaining}: {allocated: number; spent: number; remaining: number}) {
  return <div className="finance-breakdown"><span>Allocated<strong className="finance-allocated">{money(allocated)}</strong></span><span>Spent<strong className="finance-spent">{money(spent)}</strong></span><span>Remaining<strong className={remaining < 0 ? 'finance-negative' : 'finance-positive'}>{money(remaining)}</strong></span></div>;
}
export function FinancialIntelligencePage({isAdmin, financialOnly = false}: {workspaceName: string; isAdmin: boolean; canOptimise: boolean; financialOnly?: boolean}) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [tab, setTab] = useState<Tab>('overview');
  const [rootId, setRootId] = useState('');
  const [category, setCategory] = useState<FinanceCategory | ''>('');
  const [report, setReport] = useState<FinanceReport | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/it-finance?year=${year}`, {cache: 'no-store', signal: controller.signal}).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to load financials.');
      if (!controller.signal.aborted) {setReport(body); setError('');}
    }).catch(error => {if (!controller.signal.aborted) setError(error.message);}).finally(() => {if (!controller.signal.aborted) setLoading(false);});
    return () => controller.abort();
  }, [year, revision]);
  const root = report?.locations.find(row => row.id === rootId) || report?.locations.find(row => row.kind === 'world');
  const scope = report && root ? locationIds(report.locations, root.id) : new Set<string>();
  const all = report && root ? financeTotals(report, root.id) : {allocated: 0, spent: 0, remaining: 0};
  const selectedExpenses = report?.expenses.filter(row => scope.has(row.locationId) && (!category || row.category === category) && (tab !== 'opex' || row.category !== 'procurement')) || [];
  const groups = new Map<string, {name: string; count: number; spent: number}>();
  if (['assets', 'vendors', 'departments', 'trends'].includes(tab)) for (const row of selectedExpenses) {
    const key = tab === 'assets' ? row.assetTag || 'Manual invoices / no linked asset' : tab === 'vendors' ? row.vendor : tab === 'departments' ? row.department || 'Unassigned / no linked department' : row.invoiceDate.slice(0, 7);
    const group = groups.get(key) || {name: key, count: 0, spent: 0}; group.count++; group.spent += row.usdMinor; groups.set(key, group);
  }
  const groupRows = [...groups.values()].sort((a, b) => tab === 'trends' ? a.name.localeCompare(b.name) : b.spent - a.spent);
  const exportQuery = new URLSearchParams({year: String(year), location: root?.id || '', export: tab === 'overview' ? 'summary' : 'expenses'});
  if (category) exportQuery.set('category', category);
  if (tab === 'opex') exportQuery.set('opex', '1');
  return <main className="app-shell asset-shell finance-shell">
    <aside className="sidebar"><ProductBrand /><AppSidebarNav isAdmin={isAdmin} canViewFinancials financialOnly={financialOnly} /><SidebarProfile /></aside>
    <section className="content-area asset-content finance-content">
      <header className="finance-heading"><div><span className="eyebrow">IT end-user investment</span><h1>Financial overview</h1><p>Annual budgets, invoice spending and the balance available to your teams.</p></div><div className="actions">{isAdmin && <Link className="button-link" href="/admin/financials">Financial setup</Link>}<button onClick={() => {setLoading(true); setRevision(value => value + 1);}} aria-label="Refresh financial report"><RefreshCw size={16} /></button>{report && !loading && !error && <a className="button-link" href={`/api/it-finance?${exportQuery}`} download><Download size={16} />Export CSV</a>}</div></header>
      <div className="finance-toolbar"><label>Calendar year<select value={year} onChange={event => {setYear(Number(event.target.value)); setLoading(true);}}>{Array.from({length: 21}, (_, i) => new Date().getFullYear() - 10 + i).map(value => <option key={value}>{value}</option>)}</select></label><span>1 January – 31 December {year}</span><span>All amounts in USD · invoice-date basis</span></div>
      <nav className="module-tabs financial-tabs" aria-label="Financial reports">{tabs.map(([key, label]) => <button key={key} className={tab === key ? 'active' : ''} onClick={() => {setTab(key); setCategory('');}}>{label}</button>)}</nav>
      {loading ? <section className="card" aria-live="polite">Loading financial report…</section> : error ? <p className="public-error" role="alert">{error}</p> : report && root && <>
        <nav className="finance-breadcrumbs" aria-label="Financial location"><Globe2 size={18} /><button onClick={() => setRootId('')}>Worldwide</button>{root.kind !== 'world' && <><span>/</span><span>{locationPath(report.locations, root.id).replace('Worldwide / ', '')}</span>{root.parentId && <button onClick={() => setRootId(root.parentId!)}>Up one level</button>}</>}</nav>
        {tab === 'overview' ? <>
          <div className="finance-metrics"><article><span>Total assets</span><strong className="finance-assets">{report.totalAssets.toLocaleString()}</strong><small>Current active inventory · worldwide</small></article><article><span>CAPEX allocated</span><strong className="finance-allocated">{money(all.allocated)}</strong><small>Overall IT end-user budget · {root.name}</small></article><article><span>CAPEX spent</span><strong className="finance-spent">{money(all.spent)}</strong><small>Includes OPEX spending once</small></article><article><span>Remaining budget</span><strong className={all.remaining < 0 ? 'finance-negative' : 'finance-positive'}>{money(all.remaining)}</strong><small>{all.remaining < 0 ? 'Over budget' : 'Allocated less invoiced spending'}</small></article></div>
          <section className="card"><h2>CAPEX by {root.kind === 'world' ? 'world region' : root.kind === 'region' ? 'country' : 'location'}</h2><p>Open a location to see its countries or states. Funds held directly at this level are shown separately.</p>
            <div className="table-wrap"><table><thead><tr><th>Location</th><th>Allocated</th><th>Spent</th><th>Remaining</th><th>Budget used</th></tr></thead><tbody>{report.locations.filter(row => row.parentId === root.id).map(row => {const totals = financeTotals(report, row.id); return <tr key={row.id}><td><button className="finance-region-link" onClick={() => setRootId(row.id)}>{row.name} <ArrowRight size={14} /></button></td><td className="finance-allocated">{money(totals.allocated)}</td><td className="finance-spent">{money(totals.spent)}</td><td className={totals.remaining < 0 ? 'finance-negative' : 'finance-positive'}>{money(totals.remaining)}</td><td>{totals.allocated ? `${(totals.spent / totals.allocated * 100).toFixed(1)}%` : 'No allocation'}</td></tr>;})}
              {(() => {const direct = financeTotals(report, root.id, undefined, true); return <tr><td>Held / recorded directly at {root.name}</td><td className="finance-allocated">{money(direct.allocated)}</td><td className="finance-spent">{money(direct.spent)}</td><td className={direct.remaining < 0 ? 'finance-negative' : 'finance-positive'}>{money(direct.remaining)}</td><td>Not distributed to child locations</td></tr>;})()}
            </tbody><tfoot><tr><th>Total · {root.name}</th><th className="finance-allocated">{money(all.allocated)}</th><th className="finance-spent">{money(all.spent)}</th><th className={all.remaining < 0 ? 'finance-negative' : 'finance-positive'}>{money(all.remaining)}</th><th /></tr></tfoot></table></div>
          </section>
          <section><h2>OPEX breakdown</h2><p className="finance-help">Included within the overall CAPEX budget above. These figures are not added to it again.</p><div className="finance-categories">{(['repairs', 'unplanned'] as FinanceCategory[]).map(bucket => {const totals = financeTotals(report, root.id, bucket); return <article className="card" key={bucket}><h2>{financeCategories[bucket]}</h2><Totals {...totals} /><progress max={Math.max(totals.allocated, totals.spent, 1)} value={totals.spent} aria-label={`${financeCategories[bucket]} budget spent`} /><button className="finance-region-link" onClick={() => {setTab('opex'); setCategory(bucket);}}>View spending <ArrowRight size={14} /></button></article>;})}</div></section>
        </> : <>
          <div className="finance-toolbar"><label>Location<select value={root.id} onChange={event => setRootId(event.target.value)}>{report.locations.map(row => <option key={row.id} value={row.id}>{locationPath(report.locations, row.id)}</option>)}</select></label><label>Spending category<select value={category} onChange={event => setCategory(event.target.value as FinanceCategory | '')}><option value="">{tab === 'opex' ? 'All OPEX' : 'All categories'}</option>{Object.entries(financeCategories).filter(([key]) => tab !== 'opex' || key !== 'procurement').map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label><span>{selectedExpenses.length} invoice lines · {money(selectedExpenses.reduce((sum, row) => sum + row.usdMinor, 0))}</span></div>
          {tab === 'opex' && <section className="card"><h2>OPEX by location</h2><div className="table-wrap"><table><thead><tr><th>Location</th><th>Allocated</th><th>Spent</th><th>Remaining</th></tr></thead><tbody>{[root, ...report.locations.filter(row => row.parentId === root.id)].map(row => {const buckets = category ? [category] : ['repairs', 'unplanned'] as FinanceCategory[]; const values = buckets.map(bucket => financeTotals(report, row.id, bucket)); const totals = values.reduce((sum, item) => ({allocated: sum.allocated + item.allocated, spent: sum.spent + item.spent, remaining: sum.remaining + item.remaining}), {allocated: 0, spent: 0, remaining: 0}); return <tr key={row.id}><td><button className="finance-region-link" onClick={() => setRootId(row.id)}>{row.id === root.id ? `${row.name} (total)` : row.name}</button></td><td className="finance-allocated">{money(totals.allocated)}</td><td className="finance-spent">{money(totals.spent)}</td><td className={totals.remaining < 0 ? 'finance-negative' : 'finance-positive'}>{money(totals.remaining)}</td></tr>;})}</tbody></table></div></section>}
          <section className="card"><h2>{tabs.find(([key]) => key === tab)?.[1]}</h2>{tab === 'departments' && <p>Department is the current department of the asset’s active assignee. Manual invoices remain unassigned.</p>}
            <div className="table-wrap">{['assets', 'vendors', 'departments', 'trends'].includes(tab) ? <table><thead><tr><th>{tab === 'assets' ? 'Asset' : tab === 'vendors' ? 'Vendor' : tab === 'departments' ? 'Department' : 'Invoice month'}</th><th>Invoice lines</th><th>Spent USD</th></tr></thead><tbody>{groupRows.map(row => <tr key={row.name}><td>{row.name}</td><td>{row.count}</td><td>{money(row.spent)}</td></tr>)}</tbody></table> : <table><thead><tr><th>Invoice date</th><th>Invoice</th><th>Vendor / description</th><th>Location</th><th>Category</th><th>Original amount</th><th>USD rate</th><th>Spent USD</th></tr></thead><tbody>{selectedExpenses.map(row => <tr key={row.id}><td>{row.invoiceDate}</td><td>{row.invoiceNumber}</td><td>{row.vendor}<small>{row.description}</small></td><td>{locationPath(report.locations, row.locationId)}</td><td>{financeCategories[row.category]}</td><td>{row.currency} {(row.amountMinor / 100).toFixed(2)}</td><td>{row.usdRate}</td><td>{money(row.usdMinor)}</td></tr>)}</tbody></table>}{!selectedExpenses.length && <p>No invoices match this year and location. {isAdmin ? 'Record invoices in Financial setup to begin.' : 'Your administrator can record invoices in Financial setup.'}</p>}</div>
          </section>
        </>}
        <small className="finance-help">Updated {new Date(report.generatedAt).toLocaleString()} · Purchases and repairs awaiting invoice confirmation are excluded from spending.</small>
      </>}
    </section><AppMobileNav isAdmin={isAdmin} canViewFinancials financialOnly={financialOnly} />
  </main>;
}

export function FinancialOverviewCards() {
  const [report, setReport] = useState<FinanceReport | null>(null);
  useEffect(() => {const controller = new AbortController(); void fetch(`/api/it-finance?year=${new Date().getFullYear()}`, {cache: 'no-store', signal: controller.signal}).then(async response => response.ok ? response.json() : null).then(setReport).catch(() => undefined); return () => controller.abort();}, []);
  if (!report) return null;
  const world = report.locations.find(row => row.kind === 'world')!;
  const totals = financeTotals(report, world.id);
  return <section className="card financial-overview"><div className="card-head"><h2>IT budget · {report.year}</h2><Link href="/financials">Open financials</Link></div><Totals {...totals} /></section>;
}
