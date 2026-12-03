'use client';

import '../operations/operations-page.css';
import '../assets/assets-page.css';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { M365UserDetails } from './m365-user-details';
import { AppSidebarNav } from '../navigation/app-sidebar-nav';
import { SidebarProfile } from "../profile/sidebar-profile";
import { AppMobileNav } from '../navigation/app-mobile-nav';
import { ProductBrand } from '../shared/product-brand';
import type { M365User } from '@/lib/microsoft/m365-users';

type Data = { sync?: {created:number;updated:number}; onboardings?: Array<{id:string;userId:string;status:string}>; users: M365User[]; assets: Array<{ id: string; assetTag: string; serialNumber: string; model: string; assetType: string; brand: string }>; assignments: Array<{ userId: string; assetId: string; assetTag: string }>; canAssign: boolean };

export function M365UsersPage({ isAdmin, canViewFinancials, userId }: { workspaceName: string; isAdmin: boolean; canViewFinancials: boolean; userId?: string }) {
  return <main className="app-shell operations-shell">
    <aside className="sidebar"><ProductBrand /><AppSidebarNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} /><SidebarProfile /></aside>
    <section className="operations-main">{userId ? <><Link href="/m365-users">← All Microsoft 365 users</Link><h1>Microsoft 365 user</h1><M365UserDetails userId={userId} /></> : <M365UsersPanel />}</section>
    <AppMobileNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} />
  </main>;
}

export function M365UsersPanel({ embedded = false, onAssigned }: { embedded?: boolean; onAssigned?: () => Promise<void> }) {
  const [data, setData] = useState<Data | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<M365User | null>(null);
  const [assetQuery, setAssetQuery] = useState('');
  const [assetIds, setAssetIds] = useState<string[]>([]);
  const [assignedAt, setAssignedAt] = useState(() => { const date = new Date(); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10); });
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/m365-users', { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to load Microsoft users.');
      setData(result);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to load Microsoft users.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { const timer = setTimeout(() => void load()); const interval = setInterval(() => void load(),60000); return () => {clearTimeout(timer);clearInterval(interval);}; }, [load]);

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || saving) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setSaving(true);
    setMessage('');
    try {
      const response = await fetch('/api/assets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'assignM365Assets', userId: selected.id, ...values, assetIds }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to assign assets.');
      setSelected(null);
      setMessage(`Assets assigned to ${selected.displayName || selected.userPrincipalName}. Review the handover under Handovers.`);
      await load();
      await onAssigned?.();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to assign assets.'); }
    finally { setSaving(false); }
  }
  const needle = query.trim().toLowerCase();
  const users = data?.users.filter((user) => [user.displayName, user.mail, user.userPrincipalName, user.department, user.jobTitle, user.employeeId].some((value) => value?.toLowerCase().includes(needle))) || [];
  return <section aria-label="Microsoft 365 users" style={{ display: 'grid', gap: 20, minWidth: 0, marginTop: embedded ? 24 : 0 }}>
      <header className="operations-header"><div><span className="eyebrow">Microsoft directory</span>{embedded ? <h2>Microsoft 365 users</h2> : <h1>Microsoft 365 users</h1>}<p>Select a user to open their profile, assigned assets, and Intune devices in a new tab. Refresh users to discover new Microsoft accounts. Asset assignments are recorded in Asset Management.</p></div><button className="icon-button" type="button" disabled={loading || saving} onClick={() => { setMessage(''); void load(); }}>Refresh users</button></header>
      <div className="operations-tools"><label className="operations-search">Search users<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, email, department or employee number" /></label><span>{users.length} of {data?.users.length || 0} users</span></div>
      {message && <p className="operations-notice" role="status">{message}</p>}
      {selected && <form className="operations-form" onSubmit={assign} aria-label="Assign asset">
        <h2 style={{ gridColumn: "1 / -1" }}>Assign assets to {selected.displayName || selected.userPrincipalName}</h2>
        <p style={{ gridColumn: "1 / -1" }}>{selected.mail || selected.userPrincipalName}</p>
        <div style={{ gridColumn: '1 / -1', display: 'grid', gap: 10 }}>
          <label>Asset<input type="search" aria-label="Search instock assets" placeholder="Search by tag, type, brand, model or serial" value={assetQuery} onChange={event => setAssetQuery(event.target.value)} disabled={saving} /></label>
          <label>Select instock asset<select aria-label="Select instock asset" value="" disabled={saving} onChange={event => { if (event.target.value) setAssetIds(ids => [...ids, event.target.value]); }}><option value="">Select instock asset</option>{data?.assets.filter(asset => !assetIds.includes(asset.id) && [asset.assetTag,asset.assetType,asset.brand,asset.model,asset.serialNumber].some(value => value.toLowerCase().includes(assetQuery.trim().toLowerCase()))).map(asset => <option key={asset.id} value={asset.id}>{[asset.assetTag, asset.assetType, asset.brand, asset.model, asset.serialNumber].filter(Boolean).join(" · ")}</option>)}</select></label>
          <div aria-label="Selected assets">{assetIds.map(id => <div key={id}>{data?.assets.find(asset => asset.id === id)?.assetTag} <button type="button" disabled={saving} onClick={() => setAssetIds(ids => ids.filter(value => value !== id))}>Remove {data?.assets.find(asset => asset.id === id)?.assetTag}</button></div>)}</div>
          <p>{assetIds.length} assets selected. Assignment details below apply to each selected asset.</p>
        </div>
        <label>Assignment date<input name="assignedAt" type="date" required value={assignedAt} onChange={event => setAssignedAt(event.target.value)} disabled={saving} /></label>
        <label>Expected return date<input name="expectedReturnAt" type="date" min={assignedAt} disabled={saving} /></label>
        <label>Condition<select name="conditionAtAssignment" defaultValue="New" disabled={saving}>{['New','Good','Fair','Damaged','Unusable'].map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Accessories issued<input name="accessoriesIssued" maxLength={2000} disabled={saving} /></label>
        <label>Handover notes<textarea name="handoverNotes" maxLength={2000} disabled={saving} /></label>
        <button className="primary" disabled={saving || !assetIds.length}>{saving ? 'Assigning…' : 'Confirm assignment'}</button><button type="button" disabled={saving} onClick={() => setSelected(null)}>Cancel</button>
      </form>}
      {!!data?.sync && (data.sync.created>0||data.sync.updated>0) && <p role="status">Sync successful: {data.sync.updated} users updated, {data.sync.created} new profiles. <Link href="/notifications">View changes</Link></p>}
      {loading && <p role="status">Loading Microsoft directory…</p>}
      {!loading && data && <div className="data-table"><table><thead><tr><th>User</th><th>Email / sign-in</th><th>Department / job</th><th>Account</th><th>Assigned assets</th><th>Action</th></tr></thead><tbody>{users.map((user) => <tr key={user.id}>
        <td data-label="User"><Link className="icon-button" href={`/m365-users/${encodeURIComponent(user.id)}`} target="_blank" rel="noopener noreferrer" title="Open user profile in a new tab">{user.displayName || user.userPrincipalName}<span aria-hidden="true"> ↗</span><span className="sr-only"> (opens in a new tab)</span></Link></td><td data-label="Email / sign-in">{user.mail || user.userPrincipalName}</td><td data-label="Department / job">{[user.department, user.jobTitle].filter(Boolean).join(' · ') || '—'}</td><td data-label="Account">{user.accountEnabled === true ? 'Enabled' : user.accountEnabled === false ? 'Disabled' : 'Unknown'} · {user.userType || 'User'}</td>
        <td data-label="Assigned assets">{data.assignments.filter((item) => item.userId === user.id).map((item) => <div key={item.assetId}><Link href={`/assets/${item.assetId}`}>{item.assetTag}</Link></div>)}</td>
        <td data-label="Action">{data.onboardings?.some(item=>item.userId===user.id) && <Link href="/onboarding">Continue onboarding</Link>}{data.canAssign ? <button className="icon-button" type="button" disabled={saving || user.accountEnabled !== true || !data.assets.length} onClick={() => { setSelected(user); setAssetIds([]); setAssetQuery(''); }}>Assign asset</button> : 'View only'}</td>
      </tr>)}</tbody></table>{!users.length && <p>{data.users.length ? 'No users match your search.' : 'No users were returned by Microsoft.'}</p>}</div>}
      {!loading && data?.canAssign && !data.assets.length && <p>No instock assets. Add or return an asset to inventory before assigning.</p>}
  </section>;
}
