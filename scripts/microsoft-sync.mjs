import { applyDirectoryUsers, directorySelect, migrateDirectory } from '../src/lib/microsoft/microsoft-directory-core.mjs';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';

const database = new Database(process.env.ASSETS_DB_PATH || 'data/assets.sqlite');
database.pragma('journal_mode = WAL');
database.pragma('foreign_keys = ON');
database.pragma('busy_timeout = 5000');
const now = () => new Date().toISOString();
const id = (prefix) => `${prefix}_${crypto.randomBytes(16).toString('hex')}`;
const exists = (table) => database.prepare("select 1 from sqlite_master where type='table' and name=?").get(table);

function queueTeams(companyId, title, body, href, dedupeKey) {
  const company = database.prepare('select teams_alerts_enabled as enabled from companies where id=?').get(companyId);
  if (!company?.enabled) return;
  const stamp = now();
  database.prepare(`insert or ignore into asset_teams_outbox
    (id,company_id,dedupe_key,title,body,href,status,next_attempt_at,created_at)
    values (?,?,?,?,?,?,'pending',?,?)`).run(id('teams'), companyId, dedupeKey, title, body, href, stamp, stamp);
}

function finding(companyId, kind, severity, externalId, title, details, links = {}) {
  const stamp = now();
  const result = database.prepare(`insert into microsoft_integration_findings
    (id,company_id,kind,severity,external_id,asset_id,employee_id,title,details,status,detected_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,'open',?,?) on conflict(company_id,kind,external_id) do update set
      severity=excluded.severity,asset_id=excluded.asset_id,employee_id=excluded.employee_id,title=excluded.title,
      details=excluded.details,status='open',detected_at=excluded.detected_at,updated_at=excluded.updated_at,
      resolved_by=null,resolved_at=null`).run(
    id('ms_finding'), companyId, kind, severity, externalId, links.assetId || null, links.employeeId || null,
    title, details, stamp, stamp,
  );
  queueTeams(companyId, title, details, '/admin/settings', `microsoft:${kind}:${externalId}`);
  return result.changes ? 1 : 0;
}

function resolveFinding(companyId, kind, externalId) {
  database.prepare(`update microsoft_integration_findings set status='resolved',resolved_at=?,updated_at=?
    where company_id=? and kind=? and external_id=? and status='open'`).run(now(), now(), companyId, kind, externalId);
}

async function accessToken() {
  const tenant = process.env.MICROSOFT_TENANT_ID?.trim();
  const clientId = process.env.MICROSOFT_SYNC_CLIENT_ID?.trim();
  const secret = process.env.MICROSOFT_SYNC_CLIENT_SECRET;
  if (!tenant || !clientId || !secret) return '';
  const response = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    redirect: 'error', signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({ client_id: clientId, client_secret: secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) throw new Error(`Microsoft token request failed (${response.status}).`);
  return result.access_token;
}

async function graphPages(url, token) {
  const values = [];
  let next = url;
  let delta = '';
  while (next) {
    const parsed = new URL(next);
    if (parsed.origin !== 'https://graph.microsoft.com') throw new Error('Invalid Microsoft pagination URL.');
    const response = await fetch(next, { headers: { authorization: `Bearer ${token}` }, redirect:'error', signal:AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Microsoft Graph returned HTTP ${response.status}.`);
    const page = await response.json();
    if (!Array.isArray(page.value)) throw new Error('Microsoft Graph returned an invalid collection.');
    values.push(...page.value);
    next = page['@odata.nextLink'] || '';
    delta = page['@odata.deltaLink'] || delta;
  }
  return { values, delta };
}

function runStart(companyId, kind) {
  const runId = id('ms_sync');
  database.prepare(`insert into microsoft_sync_runs(id,company_id,kind,status,started_at) values (?,?,?,'running',?)`)
    .run(runId, companyId, kind, now());
  return runId;
}

function runFinish(runId, status, counts, error = null) {
  database.prepare(`update microsoft_sync_runs set status=?,processed=?,created_count=?,updated_count=?,findings_count=?,error=?,completed_at=? where id=?`)
    .run(status, counts.processed || 0, counts.created || 0, counts.updated || 0, counts.findings || 0, error, now(), runId);
}

function shouldRun(last, minutes) {
  return !last || Date.now() - new Date(last).getTime() >= minutes * 60 * 1000;
}

async function syncDirectory(company, token) {
  const runId = runStart(company.id, 'directory');
  let counts = { processed: 0, created: 0, updated: 0, findings: 0 };
  try {
    const result = await graphPages((company.directoryFormat===1 && company.deltaLink) || `https://graph.microsoft.com/v1.0/users/delta?$select=${directorySelect}`, token);
    const admin = database.prepare("select id from users where company_id=? and role='company_admin' and status='active' order by created_at limit 1").get(company.id);
    if (!admin) throw new Error('An active organisation administrator is required for directory sync auditing.');
    counts = database.transaction(() => {
      const applied = applyDirectoryUsers(database, company.id, admin.id, result.values);
      for (const user of result.values) {
        if (user['@removed'] || user.accountEnabled === false) {
          const linked = database.prepare('select id from asset_employees where company_id=? and entra_object_id=?').get(company.id,user.id);
          if (linked) applied.findings += finding(company.id,'employee_offboarding','high',user.id,'Review Microsoft account offboarding',
            `${user.displayName || 'A linked employee'} was disabled or removed in Microsoft Entra. Review assigned assets before changing employment status.`,{employeeId:linked.id});
        } else {
          resolveFinding(company.id,'employee_id_missing',user.id);
          resolveFinding(company.id,'employee_identity_conflict',user.id);
        }
      }
      database.prepare('update companies set microsoft_directory_format=1,microsoft_delta_link=?,last_microsoft_sync_at=?,updated_at=? where id=?')
        .run(result.delta || company.deltaLink || null, now(), now(), company.id);
      return applied;
    })();
    runFinish(runId, 'completed', counts);
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 500);
    runFinish(runId, 'failed', counts, message);
    queueTeams(company.id, 'Microsoft directory sync failed', message, '/admin/settings', `microsoft:directory-failed:${runId}`);
  }
}

async function syncIntune(company, token) {
  const runId = runStart(company.id, 'intune');
  const counts = { processed: 0, created: 0, updated: 0, findings: 0 };
  try {
    const select = 'id,azureADDeviceId,serialNumber,deviceName,complianceState,operatingSystem,osVersion,userPrincipalName,lastSyncDateTime';
    const result = await graphPages(`https://graph.microsoft.com/v1.0/deviceManagement/managedDevices?$select=${select}`, token);
    for (const device of result.values) {
      counts.processed++;
      const deviceId = String(device.id || '');
      const serial = String(device.serialNumber || '').trim();
      if (!serial) {
        counts.findings += finding(company.id, 'intune_serial_missing', 'medium', deviceId, 'Intune device has no serial number',
          `${device.deviceName || deviceId} cannot be reconciled automatically.`);
        continue;
      }
      const linkedAsset = database.prepare('select id,name from assets where company_id=? and intune_device_id=?').get(company.id, deviceId);
      const assets = linkedAsset ? [linkedAsset] : database.prepare("select id,name from assets where company_id=? and lower(coalesce(serial_number,''))=lower(?)").all(company.id, serial);
      if (assets.length !== 1) {
        counts.findings += finding(company.id, assets.length ? 'intune_serial_conflict' : 'intune_asset_unmatched', 'medium', deviceId,
          assets.length ? 'Intune serial matches multiple assets' : 'Intune device is not in the asset register',
          `${device.deviceName || deviceId} uses serial ${serial}.`);
        continue;
      }
      const asset = assets[0];
      const stamp = now();
      database.prepare(`update assets set intune_device_id=?,entra_device_id=?,intune_compliance_state=?,intune_operating_system=?,
        intune_os_version=?,intune_primary_user=?,intune_last_sync_at=?,updated_at=?,version=version+1 where id=? and company_id=?`)
        .run(deviceId, device.azureADDeviceId || null, device.complianceState || null, device.operatingSystem || null,
          device.osVersion || null, device.userPrincipalName || null, device.lastSyncDateTime || null, stamp, asset.id, company.id);
      counts.updated++;
      resolveFinding(company.id, 'intune_asset_unmatched', deviceId);
      resolveFinding(company.id, 'intune_serial_conflict', deviceId);
      if (!['compliant', 'configManager'].includes(String(device.complianceState || ''))) {
        counts.findings += finding(company.id, 'intune_noncompliant', 'high', deviceId, `Device is not compliant: ${asset.name}`,
          `Microsoft Intune reports ${device.complianceState || 'an unknown compliance state'}.`, { assetId: asset.id });
      } else resolveFinding(company.id, 'intune_noncompliant', deviceId);
      const lastSeen = new Date(device.lastSyncDateTime || 0).getTime();
      if (!lastSeen || Date.now() - lastSeen > company.staleDays * 86400000) {
        counts.findings += finding(company.id, 'intune_stale', 'medium', deviceId, `Device has not checked in: ${asset.name}`,
          `Last Intune sync: ${device.lastSyncDateTime || 'not recorded'}.`, { assetId: asset.id });
      } else resolveFinding(company.id, 'intune_stale', deviceId);
      const allocation = database.prepare(`select lower(coalesce(employees.work_email,'')) as email from asset_allocations allocations
        join asset_employees employees on employees.id=allocations.employee_id and employees.company_id=allocations.company_id
        where allocations.company_id=? and allocations.asset_id=? and allocations.returned_at is null`).get(company.id, asset.id);
      const primaryUser = String(device.userPrincipalName || '').toLowerCase();
      if (allocation?.email && primaryUser && allocation.email !== primaryUser) {
        counts.findings += finding(company.id, 'intune_custody_mismatch', 'high', deviceId, `Custody mismatch: ${asset.name}`,
          `Asset Management assigns this device to ${allocation.email}; Intune reports ${primaryUser}.`, { assetId: asset.id });
      } else resolveFinding(company.id, 'intune_custody_mismatch', deviceId);
    }
    database.prepare('update companies set last_intune_sync_at=?,updated_at=? where id=?').run(now(), now(), company.id);
    runFinish(runId, 'completed', counts);
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 500);
    runFinish(runId, 'failed', counts, message);
    queueTeams(company.id, 'Microsoft Intune sync failed', message, '/admin/settings', `microsoft:intune-failed:${runId}`);
  }
}

try {
  if (!exists('microsoft_sync_runs')) process.exitCode = 0;
  else {
    migrateDirectory(database);
    const companies = database.prepare(`select id,microsoft_sync_enabled as directory,intune_sync_enabled as intune,
      microsoft_directory_format as directoryFormat,microsoft_delta_link as deltaLink,last_microsoft_sync_at as lastDirectory,last_intune_sync_at as lastIntune,
      intune_stale_days as staleDays from companies where slug=? and status='active' and (microsoft_sync_enabled=1 or intune_sync_enabled=1)`).all(process.env.MICROSOFT_COMPANY_SLUG || '');
    if (companies.length) {
      const token = await accessToken();
      if (!token) throw new Error('Microsoft sync is enabled but its client credentials are missing.');
      for (const company of companies) {
        if (company.directory && shouldRun(company.lastDirectory, 15)) await syncDirectory(company, token);
        if (company.intune && shouldRun(company.lastIntune, 60)) await syncIntune(company, token);
      }
    }
  }
} catch (error) {
  console.error(JSON.stringify({ event: 'microsoft_sync_failed', error: String(error instanceof Error ? error.message : error), at: now() }));
  process.exitCode = 1;
} finally {
  database.close();
}
