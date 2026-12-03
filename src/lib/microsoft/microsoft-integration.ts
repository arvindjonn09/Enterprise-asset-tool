import 'server-only';
import { mailboxStatus, migrateMailboxSettings } from './mailbox-settings.mjs';
import { createHash } from 'node:crypto';
import { hasReportingToken, reportingTokens } from '@/lib/reporting/reporting-auth';
import { getCompanyBySlug } from '@/lib/auth/auth-store';

import type { getSessionUser } from '@/lib/auth/auth-store';
import { getDb, randomId } from '@/lib/database/assets-db';
import { AssetManagementError } from '@/lib/assets/asset-management';

type SessionUser = NonNullable<ReturnType<typeof getSessionUser>>;

export function migrateMicrosoftIntegrationSchema() {
  const database = getDb();
  const ensure = (table: string, column: string, sql: string) => {
    const columns = database.prepare(`pragma table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((item) => item.name === column)) database.exec(sql);
  };
  ensure('asset_employees', 'entra_object_id', 'alter table asset_employees add column entra_object_id text');
  ensure('assets', 'intune_device_id', 'alter table assets add column intune_device_id text');
  ensure('assets', 'entra_device_id', 'alter table assets add column entra_device_id text');
  ensure('assets', 'intune_compliance_state', 'alter table assets add column intune_compliance_state text');
  ensure('assets', 'intune_operating_system', 'alter table assets add column intune_operating_system text');
  ensure('assets', 'intune_os_version', 'alter table assets add column intune_os_version text');
  ensure('assets', 'intune_primary_user', 'alter table assets add column intune_primary_user text');
  ensure('assets', 'intune_last_sync_at', 'alter table assets add column intune_last_sync_at text');
  database.exec(`
    create unique index if not exists idx_asset_employees_entra_unique
      on asset_employees(company_id,entra_object_id) where entra_object_id is not null and entra_object_id != '';
    create unique index if not exists idx_assets_intune_unique
      on assets(company_id,intune_device_id) where intune_device_id is not null and intune_device_id != '';
    create table if not exists microsoft_sync_runs (
      id text primary key,company_id text not null,kind text not null,status text not null,
      processed integer not null default 0,created_count integer not null default 0,updated_count integer not null default 0,
      findings_count integer not null default 0,error text,started_at text not null,completed_at text
    );
    create index if not exists idx_microsoft_sync_runs_scope on microsoft_sync_runs(company_id,started_at);
    create table if not exists microsoft_integration_findings (
      id text primary key,company_id text not null,kind text not null,severity text not null,
      external_id text not null,asset_id text,employee_id text,title text not null,details text not null,
      status text not null default 'open' check(status in ('open','resolved','ignored')),
      detected_at text not null,updated_at text not null,resolved_by text,resolved_at text,
      unique(company_id,kind,external_id)
    );
    create index if not exists idx_microsoft_findings_scope on microsoft_integration_findings(company_id,status,updated_at);
    create table if not exists asset_teams_outbox (
      id text primary key,company_id text not null,notification_id text,dedupe_key text not null unique,
      title text not null,body text not null,href text,status text not null default 'pending',
      attempts integer not null default 0,next_attempt_at text not null,sent_at text,last_error text,created_at text not null
    );
  `);
}

export function queueTeamsAlert(companyId: string, title: string, body: string, href: string, dedupeKey: string, notificationId?: string) {
  migrateMicrosoftIntegrationSchema();
  const database = getDb();
  const enabled = database.prepare('select teams_alerts_enabled as enabled from companies where id=?')
    .get(companyId) as { enabled: number } | undefined;
  if (!enabled?.enabled) return;
  const now = new Date().toISOString();
  database.prepare(`insert or ignore into asset_teams_outbox
    (id,company_id,notification_id,dedupe_key,title,body,href,status,next_attempt_at,created_at)
    values (?,?,?,?,?,?,?,'pending',?,?)`)
    .run(randomId('teams'), companyId, notificationId || null, dedupeKey, title, body, href || null, now, now);
}

export function listMicrosoftIntegration(actor: SessionUser) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AssetManagementError('Administrator access required.');
  migrateMicrosoftIntegrationSchema();
  const database = getDb();
  const present = (name: string, minimum = 1) => (process.env[name]?.trim().length || 0) >= minimum;
  const requirements = [
    { id: 'sso', label: 'Microsoft Entra SSO', variables: ['MICROSOFT_TENANT_ID','MICROSOFT_SSO_CLIENT_ID','MICROSOFT_SSO_CLIENT_SECRET','MICROSOFT_SSO_REDIRECT_URI','MICROSOFT_COMPANY_SLUG'] },
    { id: 'directory', label: 'Microsoft Graph employee sync', variables: ['MICROSOFT_TENANT_ID','MICROSOFT_SYNC_CLIENT_ID','MICROSOFT_SYNC_CLIENT_SECRET'] },
    { id: 'intune', label: 'Microsoft Intune read-only reconciliation', variables: ['MICROSOFT_TENANT_ID','MICROSOFT_SYNC_CLIENT_ID','MICROSOFT_SYNC_CLIENT_SECRET'] },
    { id: 'teams', label: 'Microsoft Teams workflow alerts', variables: ['MICROSOFT_TEAMS_WORKFLOW_URL'] },
    { id: 'powerBi', label: 'Microsoft Power BI reporting', variables: ['POWER_BI_REPORTING_TOKEN','POWER_BI_COMPANY_SLUG'] },
  ].map((item) => ({ ...item, missing: item.variables.filter((name) => !present(name, name === 'POWER_BI_REPORTING_TOKEN' ? 32 : 1)) }));
  const powerBi = requirements.find((item) => item.id === 'powerBi')!;
  if (hasReportingToken(actor.companyId)) powerBi.missing = [];
  else if (getCompanyBySlug(process.env.POWER_BI_COMPANY_SLUG || '')?.id !== actor.companyId) {
    powerBi.missing = ['POWER_BI_REPORTING_TOKEN'];
  }
  return {
    mailboxes: ['onboarding','offboarding'].map(kind=>mailboxStatus(database,actor.companyId,kind)),
    configured: {
      sso: process.env.MICROSOFT_SSO_ENABLED === 'true' && !requirements.find((item) => item.id === 'sso')!.missing.length,
      directory: !requirements.find((item) => item.id === 'directory')!.missing.length,
      intune: !requirements.find((item) => item.id === 'intune')!.missing.length,
      teams: !requirements.find((item) => item.id === 'teams')!.missing.length,
      powerBi: !requirements.find((item) => item.id === 'powerBi')!.missing.length,
    },
    requirements,
    findings: database.prepare(`select id,kind,severity,external_id as externalId,asset_id as assetId,
      employee_id as employeeId,title,details,status,detected_at as detectedAt,updated_at as updatedAt
      from microsoft_integration_findings where company_id=? order by status='open' desc,datetime(updated_at) desc limit 200`)
      .all(actor.companyId),
    runs: database.prepare(`select id,kind,status,processed,created_count as createdCount,updated_count as updatedCount,
      findings_count as findingsCount,coalesce(error,'') as error,started_at as startedAt,completed_at as completedAt
      from microsoft_sync_runs where company_id=? order by datetime(started_at) desc limit 20`).all(actor.companyId),
    employees: database.prepare(`select id,employee_id as employeeId,full_name as fullName,coalesce(entra_object_id,'') as entraObjectId
      from asset_employees where company_id=? order by lower(full_name)`).all(actor.companyId),
    assets: database.prepare(`select id,name as assetTag,upper(coalesce(serial_number,'')) as serialNumber,coalesce(intune_device_id,'') as intuneDeviceId
      from assets where company_id=? and status not in ('Retired','Disposed','Decommissioned') order by lower(name)`).all(actor.companyId),
  };
}

export function updateMicrosoftIntegration(input: Record<string, unknown>, actor: SessionUser) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AssetManagementError('Administrator access required.');
  migrateMicrosoftIntegrationSchema();
  const action = String(input.action || 'review');
  const database = getDb();
  if(action === 'saveMailbox') {
    migrateMailboxSettings(database);
    const kind=String(input.kind||''),address=String(input.address||'').trim().toLowerCase(),tenantId=String(input.tenantId||'').trim(),clientId=String(input.clientId||'').trim();
    if(!['onboarding','offboarding'].includes(kind)||! /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address))throw new AssetManagementError('Enter a valid onboarding or offboarding mailbox address.');
    if(address.length>254||tenantId.length>100||clientId.length>100)throw new AssetManagementError('Mailbox configuration is too long.');
    if(tenantId && !/^[a-zA-Z0-9.-]+$/.test(tenantId) || clientId && !/^[a-zA-Z0-9-]+$/.test(clientId))throw new AssetManagementError('Enter valid Microsoft tenant and client IDs.');
    const current=mailboxStatus(database,actor.companyId,kind);
    if(Number(input.version)!==current.version)throw new AssetManagementError('Mailbox settings changed. Refresh before saving.');
    database.prepare(`insert into asset_mailbox_settings(company_id,kind,address,enabled,tenant_id,client_id,send_enabled) values (?,?,?,?,?,?,?)
      on conflict(company_id,kind) do update set address=excluded.address,enabled=excluded.enabled,send_enabled=excluded.send_enabled,tenant_id=excluded.tenant_id,client_id=excluded.client_id,version=asset_mailbox_settings.version+1,last_error=null,last_sync_at=null`)
      .run(actor.companyId,kind,address,input.enabled==='true'||input.enabled===true?1:0,tenantId,clientId,input.sendEnabled==='true'||input.sendEnabled===true?1:0);
    auditIntegration(actor,'mailbox_settings_updated',kind,{address,tenantId,clientId,enabled:input.enabled,sendEnabled:input.sendEnabled});
    return {status:'saved'};
  }

  if (action === 'saveReportingToken') {
    const token = typeof input.token === 'string' ? input.token.trim() : '';
    if (!/^[A-Za-z0-9_-]{32,256}$/.test(token)) throw new AssetManagementError('Use 32–256 letters, numbers, hyphens or underscores for the reporting token.');
    const db = reportingTokens();
    const hash = createHash('sha256').update(token).digest('hex');
    if (db.prepare('select 1 from reporting_tokens where token_hash=? and company_id!=?').get(hash, actor.companyId)) {
      throw new AssetManagementError('Choose a different reporting token.');
    }
    db.transaction(() => {
      db.prepare('insert into reporting_tokens(company_id,token_hash) values (?,?) on conflict(company_id) do update set token_hash=excluded.token_hash').run(actor.companyId, hash);
      auditIntegration(actor, 'power_bi_token_updated', actor.companyId!, { configured: true });
    })();
    return { status: 'saved' };
  }
  if (action === 'unlinkEmployee' || action === 'unlinkAsset') {
    const recordId = String(input.recordId || '').trim();
    if (!recordId) throw new AssetManagementError('Choose a linked record.');
    const table = action === 'unlinkEmployee' ? 'asset_employees' : 'assets';
    const column = action === 'unlinkEmployee' ? 'entra_object_id' : 'intune_device_id';
    const changed = database.prepare(`update ${table} set ${column}=null,updated_at=?,version=version+1 where id=? and company_id=? and ${column} is not null`)
      .run(new Date().toISOString(), recordId, actor.companyId);
    if (!changed.changes) throw new AssetManagementError('Linked record not found.');
    auditIntegration(actor, `microsoft_${action}`, recordId, { recordId });
    return { id: recordId, status: 'unlinked' };
  }
  const id = String(input.id || '').trim();
  if (action === 'linkEmployee' || action === 'linkAsset') {
    const targetId = String(input.targetId || '').trim();
    const finding = database.prepare(`select external_id as externalId,kind from microsoft_integration_findings where id=? and company_id=?`)
      .get(id, actor.companyId) as { externalId: string; kind: string } | undefined;
    if (!finding || !targetId) throw new AssetManagementError('Choose a valid finding and local record.');
    const employee = action === 'linkEmployee';
    if (employee !== finding.kind.startsWith('employee_')) throw new AssetManagementError('Choose the matching record type.');
    const table = employee ? 'asset_employees' : 'assets';
    const column = employee ? 'entra_object_id' : 'intune_device_id';
    const changed = database.prepare(`update ${table} set ${column}=?,updated_at=?,version=version+1 where id=? and company_id=?`)
      .run(finding.externalId, new Date().toISOString(), targetId, actor.companyId);
    if (!changed.changes) throw new AssetManagementError('Local record not found.');
    database.prepare(`update microsoft_integration_findings set status='resolved',resolved_by=?,resolved_at=?,updated_at=? where id=? and company_id=?`)
      .run(actor.id, new Date().toISOString(), new Date().toISOString(), id, actor.companyId);
    auditIntegration(actor, `microsoft_${action}`, targetId, { findingId: id, externalId: finding.externalId });
    return { id, status: 'resolved' };
  }
  const status = String(input.status || '').trim();
  if (!id || !['open', 'resolved', 'ignored'].includes(status)) throw new AssetManagementError('Choose a valid integration finding and status.');
  const now = new Date().toISOString();
  const changed = database.prepare(`update microsoft_integration_findings set status=?,resolved_by=?,resolved_at=?,updated_at=?
    where id=? and company_id=?`).run(status, status === 'open' ? null : actor.id, status === 'open' ? null : now, now, id, actor.companyId);
  if (!changed.changes) throw new AssetManagementError('Integration finding not found.');
  auditIntegration(actor, 'microsoft_finding_reviewed', id, { status });
  return { id, status };
}

function auditIntegration(actor: SessionUser, action: string, entityId: string, values: unknown) {
  getDb().prepare(`insert into asset_audit_logs
    (id,company_id,actor_user_id,action,entity_type,entity_id,new_values,created_at) values (?,?,?,?,?,?,?,?)`)
    .run(randomId('asset_audit'), actor.companyId, actor.id, action, 'microsoft_integration', entityId, JSON.stringify(values), new Date().toISOString());
}
