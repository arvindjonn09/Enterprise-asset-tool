import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'assets-microsoft-'));
const databasePath = path.join(directory, 'test.sqlite');
const database = new Database(databasePath);
database.exec(`
  create table companies (id text primary key,slug text,status text,microsoft_sync_enabled integer,intune_sync_enabled integer,
    teams_alerts_enabled integer,intune_stale_days integer,microsoft_delta_link text,last_microsoft_sync_at text,
    last_intune_sync_at text,updated_at text);
  create table users (id text primary key,company_id text,role text,status text,entra_object_id text,created_at text,updated_at text,version integer default 1);
  create table sessions (id text primary key,user_id text);
  create table asset_employees (id text primary key,company_id text,employee_id text,employment_type text,first_name text,last_name text,
    full_name text,work_email text,phone text,department text,location text,job_title text,status text,entra_object_id text,
    created_by text,updated_by text,created_at text,updated_at text,version integer default 1);
  create table assets (id text primary key,company_id text,name text,serial_number text,intune_device_id text,entra_device_id text,
    intune_compliance_state text,intune_operating_system text,intune_os_version text,intune_primary_user text,
    intune_last_sync_at text,updated_at text,version integer default 1);
  create table asset_allocations (id text primary key,company_id text,asset_id text,employee_id text,returned_at text);
  create table asset_audit_logs (id text primary key,company_id text,actor_user_id text,action text,entity_type text,entity_id text,new_values text,created_at text);
  create table microsoft_sync_runs (id text primary key,company_id text,kind text,status text,processed integer default 0,
    created_count integer default 0,updated_count integer default 0,findings_count integer default 0,error text,started_at text,completed_at text);
  create table microsoft_integration_findings (id text primary key,company_id text,kind text,severity text,external_id text,
    asset_id text,employee_id text,title text,details text,status text,detected_at text,updated_at text,resolved_by text,resolved_at text,
    unique(company_id,kind,external_id));
  create table asset_notifications(id text primary key,company_id text,kind text,title text,body text,href text,dedupe_key text,created_at text);
  create table asset_teams_outbox (id text primary key,company_id text,notification_id text,dedupe_key text unique,title text,
    body text,href text,status text,attempts integer default 0,next_attempt_at text,sent_at text,last_error text,created_at text);
`);
const stamp = new Date().toISOString();
database.prepare("insert into companies values ('org','organisation','active',1,1,1,7,null,null,null,?)").run(stamp);
database.prepare("insert into users(id,company_id,role,status,entra_object_id,created_at,updated_at) values ('admin','org','company_admin','active',null,?,?),('login','org','engineer','active','U1',?,?)").run(stamp, stamp, stamp, stamp);
database.prepare("insert into sessions values ('session','login')").run();
database.prepare(`insert into asset_employees
  (id,company_id,employee_id,employment_type,first_name,last_name,full_name,work_email,status,entra_object_id,created_by,updated_by,created_at,updated_at)
  values ('employee1','org','E100','Full-time','Existing','Employee','Existing Employee','existing@example.com','Active','U1','admin','admin',?,?)`).run(stamp, stamp);
database.prepare("insert into assets(id,company_id,name,serial_number,updated_at) values ('asset1','org','LAP-001','SERIAL-1',?)").run(stamp);
database.prepare("insert into asset_allocations values ('allocation1','org','asset1','employee1',null)").run();
database.close();

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const value = String(url);
  if (value.includes('/oauth2/v2.0/token')) {
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json({ access_token: 'test-token' });
  }
  if (value.includes('/users/delta')) return Response.json({
    value: [
      { id: 'U1', accountEnabled: false, displayName: 'Existing Employee' },
      { id: 'U2', accountEnabled: true, employeeId: 'E200', displayName: 'New Employee', givenName: 'New', surname: 'Employee', mail: 'new@example.com', department: 'IT', officeLocation: 'Canberra', jobTitle: 'Engineer' },
    ],
    '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/users/delta?$deltatoken=test',
  });
  if (value.includes('/deviceManagement/managedDevices')) return Response.json({ value: [{
    id: 'D1', azureADDeviceId: 'ED1', serialNumber: 'SERIAL-1', deviceName: 'LAP-001', complianceState: 'noncompliant',
    operatingSystem: 'Windows', osVersion: '11', userPrincipalName: 'someone-else@example.com', lastSyncDateTime: '2020-01-01T00:00:00.000Z',
  }] });
  throw new Error(`Unexpected request: ${value}`);
};

process.env.ASSETS_DB_PATH = databasePath;
process.env.MICROSOFT_TENANT_ID = 'tenant';
process.env.MICROSOFT_COMPANY_SLUG = 'organisation';
process.env.MICROSOFT_SYNC_CLIENT_ID = 'client';
process.env.MICROSOFT_SYNC_CLIENT_SECRET = 'secret';

try {
  await import(`./microsoft-sync.mjs?smoke=${Date.now()}`);
  const checked = new Database(databasePath, { readonly: true });
  assert.equal(checked.prepare("select status from users where id='login'").pluck().get(), 'deactivated');
  assert.equal(checked.prepare("select count(*) from sessions where user_id='login'").pluck().get(), 0);
  assert.equal(checked.prepare("select entra_object_id from asset_employees where employee_id='E200'").pluck().get(), 'U2');
  assert.equal(checked.prepare("select intune_device_id from assets where id='asset1'").pluck().get(), 'D1');
  assert.deepEqual(checked.prepare("select kind from microsoft_integration_findings order by kind").pluck().all(),
    ['employee_offboarding', 'intune_custody_mismatch', 'intune_noncompliant', 'intune_stale']);
  assert.equal(checked.prepare("select count(*) from microsoft_sync_runs where status='completed'").pluck().get(), 2);
  assert.ok(checked.prepare('select count(*) from asset_teams_outbox').pluck().get() >= 4);
  checked.close();
  console.log('Microsoft directory, Intune reconciliation, access revocation, findings, and Teams queue smoke passed.');
} finally {
  globalThis.fetch = originalFetch;
  fs.rmSync(directory, { recursive: true, force: true });
}

