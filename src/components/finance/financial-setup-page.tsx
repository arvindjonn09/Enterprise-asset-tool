'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ProductBrand } from '../shared/product-brand';
import { AppSidebarNav } from '../navigation/app-sidebar-nav';
import { SidebarProfile } from "../profile/sidebar-profile";
import { AppMobileNav } from '../navigation/app-mobile-nav';
import { financeCategories, type FinanceExpense, type FinanceSetup, type FinanceSource } from '@/lib/finance/it-finance-types';
import { locationPath } from '@/lib/finance/it-finance-summary';
import '../assets/assets-page.css';
import './financial-budget.css';

const usd = (minor: number) => new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'}).format(minor / 100);
export function FinancialSetupPage() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [data, setData] = useState<FinanceSetup | null>(null);
  const [section, setSection] = useState('budgets');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<FinanceExpense | null>(null);
  const [source, setSource] = useState<FinanceSource | null>(null);
  const [search, setSearch] = useState('');
  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`/api/it-finance?setup=1&year=${year}`, {cache: 'no-store', signal});
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Unable to load financial setup.');
    setData(body);
  }, [year]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => { void load(controller.signal).catch(error => { if (!controller.signal.aborted) setError(error.message); }); });
    return () => {window.clearTimeout(timer); controller.abort();};
  }, [load]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/it-finance', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to save.');
      setEditing(null); setSource(null); setRevision(value => value + 1);
      await load(); setNotice('Saved. Financial reports now include this change.');
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to save.'); }
    finally { setBusy(false); }
  }
  const locationOptions = data?.locations.map(row => <option key={row.id} value={row.id}>{locationPath(data.locations, row.id)}</option>);
  const categories = Object.entries(financeCategories).map(([key, name]) => <option key={key} value={key}>{name}</option>);
  const sourceOptions = data?.sources.filter(row => !row.recorded && `${row.assetTag} ${row.description} ${row.location}`.toLowerCase().includes(search.toLowerCase())).slice(0, 100) || [];
  return <main className="app-shell asset-shell finance-shell">
    <aside className="sidebar"><ProductBrand /><AppSidebarNav isAdmin canViewFinancials /><SidebarProfile /></aside>
    <section className="content-area asset-content finance-content">
      <header className="finance-heading"><div><span className="eyebrow">Administration</span><h1>Financial setup</h1><p>Manage annual IT budgets, geography and invoice spending.</p></div><Link className="button-link" href="/financials">View dashboard</Link></header>
      <div className="finance-toolbar"><label>Calendar year<select value={year} disabled={busy} onChange={event => {setYear(Number(event.target.value)); setData(null); setEditing(null); setSource(null);}}>{Array.from({length: 21}, (_, i) => new Date().getFullYear() - 10 + i).map(value => <option key={value}>{value}</option>)}</select></label><span>1 January – 31 December · reporting in USD</span></div>
      <nav className="module-tabs financial-tabs" aria-label="Financial setup sections">{[['budgets', 'Budget allocations'], ['locations', 'Regions & countries'], ['expenses', 'Invoices & spending'], ['history', 'Change history']].map(([key, label]) => <button key={key} className={section === key ? 'active' : ''} onClick={() => setSection(key)}>{label}</button>)}</nav>
      {error && <p className="public-error" role="alert">{error}</p>}{notice && <p className="finance-notice" role="status">{notice}</p>}
      {!data ? <p>Loading financial setup…</p> : <>
        {section === 'budgets' && <>
          <p className="finance-help">Add an allocation at Worldwide and distribute it, or add funds directly to a country or state. Transfers preserve the overall total. Amounts held at a parent remain available to distribute.</p>
          <div className="finance-form-grid" key={`budget-${revision}`}>
            <form className="card finance-form" onSubmit={save}><h2>Add or subtract budget</h2><input type="hidden" name="action" value="adjustBudget" /><input type="hidden" name="year" value={year} />
              <label>Location<select name="locationId" required>{locationOptions}</select></label><label>Category<select name="category">{categories}</select></label>
              <label>Change in USD<input name="amount" type="number" step="0.01" required placeholder="50000 or -5000" /></label><label>Reason<input name="reason" required maxLength={180} placeholder="Annual allocation or revised budget" /></label><button className="primary" disabled={busy}>Save adjustment</button>
            </form>
            <form className="card finance-form" onSubmit={save}><h2>Move an existing allocation</h2><input type="hidden" name="action" value="transferBudget" /><input type="hidden" name="year" value={year} />
              <label>From location<select name="locationId" required>{locationOptions}</select></label><label>From category<select name="category">{categories}</select></label>
              <label>To location<select name="targetId" required>{locationOptions}</select></label><label>To category<select name="targetCategory">{categories}</select></label>
              <label>Amount in USD<input name="amount" type="number" min="0.01" step="0.01" required /></label><label>Reason<input name="reason" required maxLength={180} /></label><button className="primary" disabled={busy}>Transfer allocation</button>
            </form>
          </div>
          <section className="card"><h2>Allocations held directly at each location</h2><p>Child allocations are shown separately here. The dashboard rolls them up.</p><div className="table-wrap"><table><thead><tr><th>Location</th><th>Category</th><th>Allocated USD</th></tr></thead><tbody>{data.budgets.map(row => <tr key={`${row.locationId}-${row.category}`}><td>{locationPath(data.locations, row.locationId)}</td><td>{financeCategories[row.category]}</td><td>{usd(row.amountMinor)}</td></tr>)}</tbody></table>{!data.budgets.length && <p>No budget has been allocated for {year}.</p>}</div></section>
        </>}
        {section === 'locations' && <div className="finance-form-grid"><section className="card"><h2>World regions and locations</h2><p>Americas includes North and South America, including Canada. Asia Pacific includes Australia. Add countries below a region, then states when needed.</p><ul className="finance-location-list">{data.locations.map(row => <li key={row.id}>{locationPath(data.locations, row.id)} <small>{row.kind}</small></li>)}</ul></section>
          <form className="card finance-form" key={`location-${revision}`} onSubmit={save}><h2>Add a location</h2><input type="hidden" name="action" value="addLocation" /><label>Parent location<select name="parentId">{data.locations.filter(row => row.kind !== 'state').map(row => <option key={row.id} value={row.id}>{locationPath(data.locations, row.id)}</option>)}</select></label><label>Name<input name="name" required maxLength={180} placeholder="Canada, Australia, Victoria…" /></label><button className="primary" disabled={busy}>Add location</button></form></div>}
        {section === 'expenses' && <>
          <section className="card"><h2>Bring in an asset purchase or repair</h2><p>Choose an existing record to prefill the invoice. Confirm its invoice date, location, amount and currency before saving. Each source can be recorded only once. Legacy repair amounts are shown as AUD; verify against the invoice.</p>
            <label className="finance-search">Search source records<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Asset tag, location or description" /></label>
            <div className="table-wrap finance-source-table"><table><thead><tr><th>Asset / source</th><th>Location</th><th>Amount</th><th>Action</th></tr></thead><tbody>{sourceOptions.map(row => <tr key={row.sourceKey}><td>{row.assetTag}<small>{financeCategories[row.category]}</small></td><td>{row.location || 'Not recorded'}</td><td>{row.currency} {(row.amountMinor / 100).toFixed(2)}</td><td><button onClick={() => {setSource(row); setEditing(null);}}>Use this record</button></td></tr>)}</tbody></table>{!sourceOptions.length && <p>No unrecorded purchases or repairs match.</p>}</div><small>Up to 100 matches shown. Search to narrow the list.</small>
          </section>
          <form className="card finance-form finance-invoice" key={`invoice-${editing?.id || source?.sourceKey || revision}`} onSubmit={save}><h2>{editing ? 'Correct invoice entry' : source ? `Record invoice for ${source.assetTag}` : 'Record a manual invoice'}</h2>
            <input type="hidden" name="action" value="saveExpense" />{editing && <><input type="hidden" name="id" value={editing.id} /><input type="hidden" name="version" value={editing.version} /></>}{source && <input type="hidden" name="sourceKey" value={source.sourceKey} />}
            <label>Invoice date<input name="invoiceDate" type="date" required defaultValue={editing?.invoiceDate || ''} /></label><label>Invoice / reference number<input name="invoiceNumber" required maxLength={180} defaultValue={editing?.invoiceNumber} /></label>
            <label>Vendor<input name="vendor" required maxLength={180} defaultValue={editing?.vendor || source?.vendor} /></label><label>Description / invoice line<input name="description" required maxLength={180} defaultValue={editing?.description || source?.description} /></label>
            <label>Location<select name="locationId" required defaultValue={editing?.locationId || ''}><option value="" disabled>Select region, country or state</option>{locationOptions}</select></label><label>Category<select name="category" defaultValue={editing?.category || source?.category || 'procurement'}>{categories}</select></label>
            <label>Original amount<input name="amount" type="number" min="0" step="0.01" required defaultValue={editing ? (editing.amountMinor / 100).toFixed(2) : source ? (source.amountMinor / 100).toFixed(2) : ''} /></label><label>Currency code<input name="currency" required pattern="[A-Za-z]{3}" maxLength={3} defaultValue={editing?.currency || source?.currency || 'USD'} /></label>
            <label>USD per 1 unit of original currency<input name="usdRate" type="number" min="0.00000001" max="10000" step="0.00000001" required defaultValue={editing?.usdRate || (source && source.currency !== 'USD' ? '' : '1')} /><small>USD invoices always use 1. For example, 1 AUD = 0.65 USD → enter 0.65.</small></label><label>Reason / note<input name="reason" required maxLength={180} placeholder="Invoice received, correction…" /></label>
            <div className="actions"><button className="primary" disabled={busy}>Save invoice</button>{(editing || source) && <button type="button" onClick={() => {setEditing(null); setSource(null);}}>Start a manual invoice</button>}</div>
          </form>
          <section className="card"><h2>Recorded spending · {year}</h2><div className="table-wrap"><table><thead><tr><th>Date</th><th>Invoice</th><th>Vendor</th><th>Category</th><th>USD</th><th>Action</th></tr></thead><tbody>{data.expenses.map(row => <tr key={row.id}><td>{row.invoiceDate}</td><td>{row.invoiceNumber}{!!row.voided && <small>Voided</small>}</td><td>{row.vendor}</td><td>{financeCategories[row.category]}</td><td>{usd(row.usdMinor)}</td><td><button onClick={() => {setEditing(row); setSource(null);}}>{row.voided ? "Restore / edit" : "Edit"}</button><details><summary>Void entry</summary><form onSubmit={save}><input type="hidden" name="action" value="voidExpense" /><input type="hidden" name="id" value={row.id} /><input type="hidden" name="version" value={row.version} /><label>Reason<input name="reason" required maxLength={180} /></label><button disabled={busy}>Confirm void</button></form></details></td></tr>)}</tbody></table>{!data.expenses.length && <p>No invoices recorded for {year}.</p>}</div></section>
        </>}
        {section === 'history' && <section className="card"><h2>Recent changes</h2><p>Latest 100 changes across all years.</p><ul className="finance-history">{data.history.map(row => {const details = JSON.parse(row.details); return <li key={row.id}><strong>{row.action} · {row.actorName}</strong><time>{new Date(row.createdAt).toLocaleString()}</time><p>{[details.name, details.location, details.from && `${details.from} → ${details.to}`, details.invoiceNumber, details.year, details.reason].filter(Boolean).join(' · ')}</p>{typeof details.usdMinor === 'number' && <span>{usd(details.usdMinor)}</span>}</li>;})}</ul></section>}
      </>}
    </section><AppMobileNav isAdmin canViewFinancials />
  </main>;
}
