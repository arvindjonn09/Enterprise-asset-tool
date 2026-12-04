import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';

const work = await mkdtemp(path.join(tmpdir(), 'assets-authorization-'));
const databasePath = path.join(work, 'assets.sqlite');
const port = 44000 + Math.floor(Math.random() * 1000);
const origin = `http://127.0.0.1:${port}`;
const password = 'Authorization-Smoke-7!';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    AUTH_SECRET: 'authorization-smoke-secret-32-characters',
    ASSETS_ADMIN_EMAIL: 'admin@example.test',
    ASSETS_ADMIN_PASSWORD: password,
    ASSETS_DB_PATH: databasePath,
    ASSETS_ADMIN_BACKUP_DIR: path.join(work, 'backup'),
    ASSETS_ORGANISATION_NAME: '', // keep .env.local from overriding the default name
    SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '',
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      if ((await fetch(`${origin}/login`)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Test server did not start.');
}

async function login(email) {
  const response = await fetch(`${origin}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  return cookie;
}

try {
  await waitForServer();
  const adminCookie = await login('admin@example.test');
  assert.equal((await fetch(`${origin}/api/assets`, { headers: { cookie: adminCookie } })).status, 200);
  const database = new Database(databasePath);
  const companyId = database.prepare('select id from companies').pluck().get();
  const adminId = database.prepare("select id from users where email='admin@example.test'").pluck().get();
  const now = new Date().toISOString();
  const hash = bcrypt.hashSync(password, 4);
  // Current asset editing validates organisation owner/model references before
  // tenant lookup. Use valid input so these assertions exercise authorization.
  database.prepare("insert into company_reference_items (id,company_id,type,name,created_by,created_at) values ('auth_owner',?,'asset_owner','Example Owner',?,?)").run(companyId, adminId, now);
  for (const model of ['Concurrent', 'Stale']) database.prepare("insert into company_reference_items (id,company_id,type,name,parent_name,created_by,created_at) values (?,?,'model',?,'Test',?,?)").run(`auth_model_${model}`, companyId, model, adminId, now);
  for (const [index, location] of ['\t=HYPERLINK("https://example.invalid")', 'Sydney'].entries()) database.prepare("insert into company_reference_items (id,company_id,type,name,created_by,created_at) values (?,?,'location',?,?,?)").run(`auth_location_${index}`, companyId, location.trim(), adminId, now);
  const insertUser = database.prepare(`insert into users
    (id,company_id,first_name,last_name,email,role,status,password_hash,must_change_password,email_verified_at,created_at,updated_at)
    values (?,?,?,?,?,?,'active',?,?,?, ?, ?)`);
  insertUser.run('viewer', companyId, 'Read', 'Only', 'viewer@example.test', 'read_only', hash, 0, now, now, now);
  insertUser.run('forced', companyId, 'Forced', 'Change', 'forced@example.test', 'company_admin', hash, 1, now, now, now);
  insertUser.run('unverified', companyId, 'Unverified', 'User', 'unverified@example.test', 'read_only', hash, 1, null, now, now);
  database.prepare("insert into companies (id,name,slug,status,created_at,updated_at) values ('other_company','Other','other','active',?,?)").run(now, now);
  insertUser.run('other_admin', 'other_company', 'Other', 'Admin', 'other@example.test', 'company_admin', hash, 0, now, now, now);
  database.prepare(`insert into assets
    (id,company_id,name,type,status,location,health,created_by,updated_by,created_at,updated_at)
    values ('foreign_asset','other_company','LAP-FOREIGN','laptop','Available','Sydney','Good','other_admin','other_admin',?,?)`).run(now, now);
  database.prepare(`insert into assets
    (id,company_id,name,type,status,location,health,created_by,updated_by,created_at,updated_at)
    values ('formula_asset',?,'LAP-FORMULA','laptop','Available',?,'Good','viewer','viewer',?,?)`)
    .run(companyId, '\t=HYPERLINK("https://example.invalid")', now, now);
  database.close();

  const viewerCookie = await login('viewer@example.test');
  const adminTag = (await fetch(`${origin}/api/assets`, { headers: { cookie: adminCookie } })).headers.get('etag');
  assert.ok(adminTag);
  const viewerAssets = await fetch(`${origin}/api/assets`, { headers: { cookie: viewerCookie, 'if-none-match': adminTag } });
  assert.equal(viewerAssets.status, 200);
  assert.notEqual(viewerAssets.headers.get('etag'), adminTag);
  const viewerData = await viewerAssets.json();
  assert.equal(viewerData.permissions.canViewFinancials, false);
  assert.doesNotMatch(JSON.stringify(viewerData), /foreign_asset|LAP-FOREIGN/);
  assert.equal((await fetch(`${origin}/api/users`, { headers: { cookie: viewerCookie } })).status, 403);
  assert.equal((await fetch(`${origin}/api/assets`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: viewerCookie },
    body: JSON.stringify({ action: 'saveReference', type: 'location', name: 'Forbidden' }),
  })).status, 403);
  assert.equal((await fetch(`${origin}/api/assets`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: viewerCookie },
    body: JSON.stringify({ action: 'completeOffboarding', employeeId: 'formula_employee', expectedVersion: 1 }),
  })).status, 403);

  const forcedCookie = await login('forced@example.test');
  assert.equal((await fetch(`${origin}/api/users`, { headers: { cookie: forcedCookie } })).status, 403);

  const promote = await fetch(`${origin}/api/users`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'setRole', userId: 'viewer', role: 'lead', expectedVersion: 1 }),
  });
  assert.equal(promote.status, 201);
  const roleDb = new Database(databasePath);
  assert.equal(roleDb.prepare("select role from users where id='viewer'").pluck().get(), 'lead');
  assert.equal(roleDb.prepare("select count(*) from audit_logs where action='user_role_changed' and target_id='viewer'").pluck().get(), 1);
  roleDb.close();
  const staleUserUpdate = await fetch(`${origin}/api/users`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'setStatus', userId: 'viewer', status: 'deactivated', expectedVersion: 1 }),
  });
  assert.equal(staleUserUpdate.status, 409);
  const invalidRole = await fetch(`${origin}/api/users`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'setRole', userId: 'viewer', role: 'owner', expectedVersion: 2 }),
  });
  assert.equal(invalidRole.status, 400);
  const selfDemotion = await fetch(`${origin}/api/users`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'setRole', userId: adminId, role: 'lead', expectedVersion: 1 }),
  });
  assert.equal(selfDemotion.status, 400);
  const unknownUserAction = await fetch(`${origin}/api/users`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'surprise' }),
  });
  assert.equal(unknownUserAction.status, 400);
  assert.equal((await fetch(`${origin}/api/settings`, { headers: { cookie: viewerCookie } })).status, 403);
  assert.equal((await fetch(`${origin}/api/microsoft`, { headers: { cookie: viewerCookie } })).status, 403);
  assert.equal((await fetch(`${origin}/api/microsoft`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: viewerCookie },
    body: JSON.stringify({ action: 'review', id: 'finding', status: 'ignored' }),
  })).status, 403);
  assert.equal((await fetch(`${origin}/api/microsoft`, { headers: { cookie: adminCookie } })).status, 200);
  assert.equal((await fetch(`${origin}/api/settings/restore`, {
    method: 'POST', headers: { origin, cookie: viewerCookie }, body: new FormData(),
  })).status, 403);
  const settings = await (await fetch(`${origin}/api/settings`, { headers: { cookie: adminCookie } })).json();
  assert.equal(settings.settings.name, 'Organisation');
  assert.equal(settings.settings.timezone, 'Australia/Canberra');
  const saveSettings = await fetch(`${origin}/api/settings`, {
    method: 'PUT', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ name: 'Updated Organisation', timezone: 'Australia/Sydney', warrantyReminderDays: '90,30,7', dailyDigestTime: '09:00', reminderCadenceDays: 1, emailAlertsEnabled: true, inAppAlertsEnabled: true, expectedVersion: settings.settings.version }),
  });
  assert.equal(saveSettings.status, 200);
  assert.equal((await saveSettings.json()).settings.name, 'Updated Organisation');
  const staleSettings = await fetch(`${origin}/api/settings`, {
    method: 'PUT', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ timezone: 'Australia/Canberra', warrantyReminderDays: '30,7', dailyDigestTime: '10:00', reminderCadenceDays: 2, emailAlertsEnabled: true, inAppAlertsEnabled: true, expectedVersion: settings.settings.version }),
  });
  assert.equal(staleSettings.status, 409);

  const updateUser = await fetch(`${origin}/api/users`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'updateUser', userId: 'viewer', firstName: 'Updated', lastName: 'Viewer', email: 'updated.viewer@example.test', expectedVersion: 2 }),
  });
  assert.equal(updateUser.status, 201);
  const updatedUserDb = new Database(databasePath);
  assert.deepEqual(updatedUserDb.prepare("select first_name,last_name,email,email_verified_at,version from users where id='viewer'").get(), {
    first_name: 'Updated', last_name: 'Viewer', email: 'updated.viewer@example.test', email_verified_at: null, version: 3,
  });
  assert.equal(updatedUserDb.prepare("select count(*) from audit_logs where action='user_details_changed' and target_id='viewer'").pluck().get(), 1);
  assert.equal(updatedUserDb.prepare("select count(*) from sessions where user_id='viewer'").pluck().get(), 0);
  updatedUserDb.close();
  const staleDetails = await fetch(`${origin}/api/users`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'updateUser', userId: 'viewer', firstName: 'Stale', lastName: 'Viewer', email: 'stale@example.test', expectedVersion: 2 }),
  });
  assert.equal(staleDetails.status, 409);
  const foreignUserUpdate = await fetch(`${origin}/api/users`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'updateUser', userId: 'other_admin', firstName: 'Changed', lastName: 'Admin', email: 'changed@example.test', expectedVersion: 1 }),
  });
  assert.equal(foreignUserUpdate.status, 400);

  const foreignUpdate = await fetch(`${origin}/api/assets`, {
    method: 'PUT', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'saveAsset', id: 'foreign_asset', assetOwner: 'Example Owner', assetType: 'laptop', brand: 'Other', model: 'Other', serialNumber: 'FOREIGN', location: 'Canberra', status: 'Available', condition: 'Good' }),
  });
  assert.equal(foreignUpdate.status, 404);
  const beforeConcurrentEdit = await fetch(`${origin}/api/assets`, { headers: { cookie: adminCookie } });
  const staleEtag = beforeConcurrentEdit.headers.get('etag');
  assert.ok(staleEtag);
  assert.match(beforeConcurrentEdit.headers.get('cache-control'), /\bno-store\b/);
  const unchanged = await fetch(`${origin}/api/assets`, {
    headers: { cookie: adminCookie, 'if-none-match': staleEtag },
  });
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), '');
  assert.match(unchanged.headers.get('cache-control'), /\bno-store\b/);
  assert.equal((await fetch(`${origin}/api/assets`, { headers: { cookie: viewerCookie, 'if-none-match': staleEtag } })).status, 401);
  assert.equal((await fetch(`${origin}/api/assets`, { headers: { 'if-none-match': staleEtag } })).status, 401);
  const firstConcurrentEdit = await fetch(`${origin}/api/assets`, {
    method: 'PUT', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'saveAsset', id: 'formula_asset', assetOwner: 'Example Owner', expectedVersion: 1, assetType: 'laptop', brand: 'Test', model: 'Concurrent', serialNumber: 'CONCURRENT-1', location: '\t=HYPERLINK("https://example.invalid")', status: 'Available', condition: 'Good' }),
  });
  assert.equal(firstConcurrentEdit.status, 200, await firstConcurrentEdit.clone().text());
  const staleConcurrentEdit = await fetch(`${origin}/api/assets`, {
    method: 'PUT', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'saveAsset', id: 'formula_asset', assetOwner: 'Example Owner', expectedVersion: 1, assetType: 'laptop', brand: 'Test', model: 'Stale', serialNumber: 'CONCURRENT-1', location: 'Sydney', status: 'Available', condition: 'Good' }),
  });
  assert.equal(staleConcurrentEdit.status, 409);
  assert.equal((await staleConcurrentEdit.json()).code, 'EDIT_CONFLICT');
  assert.equal((await fetch(`${origin}/api/assets`, {
    headers: { cookie: adminCookie, 'if-none-match': staleEtag },
  })).status, 200);
  const csv = await fetch(`${origin}/api/assets?format=csv`, { headers: { cookie: adminCookie } });
  assert.equal(csv.status, 200);
  assert.match(await csv.text(), /"'=HYPERLINK/);

  const smtpFixture = new Database(databasePath);
  smtpFixture.prepare(`insert into users
    (id,company_id,first_name,last_name,email,role,status,password_hash,must_change_password,email_verified_at,created_at,updated_at)
    select 'smtp_unverified',company_id,first_name,last_name,'smtp-unverified@example.test',role,status,password_hash,must_change_password,email_verified_at,created_at,updated_at
    from users where id='unverified'`).run();
  smtpFixture.close();
  const unconfiguredEmail = await fetch(`${origin}/api/users`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'resendVerification', userId: 'smtp_unverified', invitationDelivery: 'email' }),
  });
  assert.equal(unconfiguredEmail.status, 500);
  assert.equal((await unconfiguredEmail.json()).error, 'Unable to save user.');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const resend = await fetch(`${origin}/api/users`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
      body: JSON.stringify({ action: 'resendVerification', userId: 'unverified', invitationDelivery: 'manual' }),
    });
    assert.equal(resend.status, 201);
    assert.ok((await resend.json()).setupUrl);
  }
  const limited = await fetch(`${origin}/api/users`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie: adminCookie },
    body: JSON.stringify({ action: 'resendVerification', userId: 'unverified', invitationDelivery: 'manual' }),
  });
  assert.equal(limited.status, 400);
  assert.match((await limited.json()).error, /too many verification emails/i);

  const otherCookie = await login('other@example.test');
  const suspensionDb = new Database(databasePath);
  suspensionDb.prepare("update companies set status='suspended' where id='other_company'").run();
  suspensionDb.close();
  assert.equal((await fetch(`${origin}/api/assets`, { headers: { cookie: otherCookie } })).status, 403);

  const restoreUpload = path.join(work, 'restore-upload.sqlite');
  const restoreSource = new Database(databasePath, { readonly: true });
  await restoreSource.backup(restoreUpload);
  restoreSource.close();
  const compatibleV11Restore = new Database(restoreUpload);
  compatibleV11Restore.prepare("update schema_migrations set version=11 where name='asset-management'").run();
  compatibleV11Restore.close();
  const changedAfterBackup = new Database(databasePath);
  changedAfterBackup.prepare(`insert into assets
    (id,company_id,name,type,status,location,health,created_by,updated_by,created_at,updated_at)
    values ('restore_marker',?,'RESTORE-MARKER','laptop','Available','Canberra','Good',?,?,?,?)`)
    .run(companyId, adminId, adminId, now, now);
  changedAfterBackup.close();
  const restoreForm = new FormData();
  restoreForm.set('backup', new Blob([await readFile(restoreUpload)], { type: 'application/vnd.sqlite3' }), 'restore-upload.sqlite');
  const restoreResponse = await fetch(`${origin}/api/settings/restore`, {
    method: 'POST', headers: { origin, cookie: adminCookie }, body: restoreForm,
  });
  assert.equal(restoreResponse.status, 200);
  assert.match((await restoreResponse.json()).message, /restarting/i);
  await Promise.race([
    once(server, 'exit'),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Restore did not stop the server.')), 5000)),
  ]);
  execFileSync(process.execPath, ['scripts/apply-pending-restore.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, ASSETS_DB_PATH: databasePath, ASSETS_ADMIN_BACKUP_DIR: path.join(work, 'backup') },
    stdio: 'ignore',
  });
  const restoredDatabase = new Database(databasePath, { readonly: true });
  assert.equal(restoredDatabase.prepare("select count(*) from assets where id='restore_marker'").pluck().get(), 0);
  assert.ok(restoredDatabase.prepare('select count(*) from sessions where user_id=?').pluck().get(adminId) > 0);
  assert.equal(restoredDatabase.pragma('integrity_check', { simple: true }), 'ok');
  restoredDatabase.close();
  console.log('Authorization and tenant-isolation smoke test passed.');
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    await new Promise((resolve) => {
      server.once('exit', resolve);
      server.kill('SIGTERM');
    });
  }
  await rm(work, { recursive: true, force: true });
}
