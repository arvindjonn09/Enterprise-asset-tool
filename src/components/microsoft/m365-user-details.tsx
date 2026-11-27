'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import './m365-user-details.css';
import type { IntuneRecord, M365Details } from '@/lib/microsoft/m365-users';

function Fields({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === '') return <span>Not reported</span>;
  if (typeof value === 'boolean') return <span>{value ? 'Yes' : 'No'}</span>;
  if (Array.isArray(value)) return value.length ? <div style={{ display: 'grid', gap: 12 }}>{value.map((item, index) => <Fields key={index} value={item} />)}</div> : <span>None reported</span>;
  if (typeof value === 'object') return <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 16, margin: 0 }}>{Object.entries(value as IntuneRecord).filter(([key]) => !key.startsWith('@odata.')).map(([key, item]) => <div key={key} style={{ minWidth: 0, overflowWrap: 'anywhere' }}><dt style={{ fontWeight: 600, textTransform: 'capitalize' }}>{key.replace(/([a-z])([A-Z])/g, '$1 $2')}</dt><dd style={{ margin: '4px 0 0' }}><Fields value={item} /></dd></div>)}</dl>;
  return <span>{String(value)}</span>;
}

export function M365UserDetails({ userId, deviceId }: { userId: string; deviceId?: string }) {
  const [data, setData] = useState<M365Details | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [device, setDevice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const params = new URLSearchParams({ userId });
        if (deviceId) params.set('deviceId', deviceId);
        const response = await fetch(`/api/m365-users?${params}`, { cache: 'no-store', signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Unable to load details.');
        setData(result);
      } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Unable to load details.'); }
    })();
    return () => controller.abort();
  }, [userId, deviceId, revision]);
  return <section className="m365-profile" aria-label={deviceId ? 'Device information' : 'User information'} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', overflowWrap: 'anywhere', gap: 18, minWidth: 0, padding: 20, border: '1px solid var(--border)', borderRadius: 12 }}>
    <header><h2>{deviceId ? 'Device information' : 'User information'}</h2><button className="icon-button" type="button" onClick={() => { setData(null); setError(''); setRevision(value => value + 1); }}>Refresh {deviceId ? 'device' : 'user information'}</button></header>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading {deviceId ? 'device' : 'user'} information…</p>}
    {data && <>
      <p>Retrieved {new Date(data.fetchedAt).toLocaleString()}. Device values reflect the latest inventory reported to Intune; availability varies by platform and enrollment.</p>
      {deviceId ? <Fields value={data.device} /> : <section className="m365-detail-card" aria-labelledby="profile-user-title">
        <span className="eyebrow">User details</span><h3 id="profile-user-title">{String(data.user?.displayName || data.user?.userPrincipalName || 'Microsoft user')}</h3>
        <Fields value={{ 'Email / sign-in': data.user?.mail || data.user?.userPrincipalName, Department: data.user?.department, 'Job title': data.user?.jobTitle, 'Office location': data.user?.officeLocation, Account: data.user?.accountEnabled === true ? 'Enabled' : data.user?.accountEnabled === false ? 'Disabled' : 'Unknown', 'Account type': data.user?.userType, 'Employee number': data.user?.employeeId, Phone: data.user?.mobilePhone || data.user?.businessPhones }} />
        <details><summary>More user details</summary><Fields value={data.user} /></details>
      </section>}
      {!deviceId && <section className="m365-detail-card" aria-labelledby="profile-device-title"><h3 id="profile-device-title">Device details</h3>
      <h4>Assigned assets in Asset Management</h4><p>Equipment currently checked out to this user.</p>
      {data.assignedAssets?.length ? <div className="m365-device-grid">{data.assignedAssets.map(asset => <Link className="m365-device-card" href={`/assets/${asset.assetId}`} key={asset.assetId}><strong>{asset.assetTag}</strong><span>{[asset.assetType, asset.model].filter(Boolean).join(' · ')}</span><small>Serial number: {asset.serialNumber || 'Not recorded'}</small><span>View asset history →</span></Link>)}</div> : <p>No assets are currently assigned in Asset Management.</p>}
      <h4>Intune-managed devices</h4><p>Select a device to see its hardware, applications, and compliance details.</p>{data.devicesError ? <p role="alert">{data.devicesError}</p> : !data.devices?.length ? <p>No Intune-managed devices are associated with this user.</p> : <div className="m365-device-grid">{data.devices.map((item, index) => <button className="m365-device-card" type="button" key={String(item.id)} aria-pressed={device === item.id} onClick={() => setDevice(String(item.id))}>Device {index + 1}: {String(item.deviceName || 'Unnamed device')} · {String(item.operatingSystem || 'OS not reported')}</button>)}</div>}
      {device && data.devices?.some(item => item.id === device) && <M365UserDetails key={device} userId={userId} deviceId={device} />}</section>}
      {data.sections?.map(section => <details key={section.title} open><summary style={{ cursor: 'pointer', fontWeight: 600 }}>{section.title}{section.items ? ` (${section.items.length})` : ''}</summary><div style={{ marginTop: 12 }}>{section.error ? <p role="alert">{section.error}</p> : <Fields value={section.items} />}</div></details>)}
    </>}
  </section>;
}
