import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import Database from 'better-sqlite3';

const work = await mkdtemp(path.join(tmpdir(), 'manual-user-setup-'));
const port = 46000 + Math.floor(Math.random() * 1000);
const origin = `https://localhost:${port}`;
const base = `http://127.0.0.1:${port}`;
const password = 'Manual-Setup-Test-7!';
const databasePath = path.join(work, 'assets.sqlite');
const server = spawn(process.execPath, existsSync('server.js')
  ? ['server.js'] : ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
  env: { ...process.env, PORT: String(port), HOSTNAME: '127.0.0.1', ASSETS_DB_PATH: databasePath,
    AUTH_SECRET: 'manual-setup-test-secret-at-least-32-characters',
    ASSETS_ADMIN_EMAIL: 'admin@example.test', ASSETS_ADMIN_PASSWORD: password,
    NEXT_PUBLIC_APP_URL: origin, MICROSOFT_SSO_ENABLED: 'false', MICROSOFT_REQUIRE_SSO: 'false',
    SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' },
  stdio: ['ignore', 'ignore', 'inherit'],
});
let db;
async function request(route, body, cookie) {
  return fetch(base + route, { method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', origin, host: `localhost:${port}`,
      'x-forwarded-host': `localhost:${port}`, 'x-forwarded-proto': 'https', ...(cookie ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
}
const login = (email, supplied = password) => request('/api/auth/login', { email, password: supplied });
const create = (email, extra = {}) => ({ action: 'createUser', firstName: 'Manual', lastName: 'User',
  email, role: 'read_only', temporaryPassword: password, invitationDelivery: 'manual', ...extra });
const tokenOf = result => new URL(result.setupUrl).searchParams.get('token');

try {
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await request('/login')).ok) break; } catch {}
    if (attempt === 99) throw Error('Test server did not start.');
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const admin = await login('admin@example.test');
  assert.equal(admin.status, 200);
  const adminCookie = admin.headers.get('set-cookie').split(';')[0];
  const list = await request('/api/users', undefined, adminCookie);
  assert.equal((await list.json()).emailInvitationsAvailable, false);
  assert.equal((await request('/api/users', create('anonymous@example.test'))).status, 401);

  const response = await request('/api/users', create('manual@example.test'), adminCookie);
  assert.equal(response.status, 201);
  assert.match(response.headers.get('cache-control'), /(?:^|,\s*)no-store(?:,|$)/);
  const created = await response.json();
  assert.equal(created.invitationDelivery, 'manual');
  assert.equal(new URL(created.setupUrl).origin, origin);
  const oldToken = tokenOf(created);
  assert.ok(oldToken);
  db = new Database(databasePath);
  const account = db.prepare('select * from users where id=?').get(created.id);
  const historyResponse = await request('/api/users?history=1', undefined, adminCookie);
  assert.equal(historyResponse.status, 200);
  const { history } = await historyResponse.json();
  assert.ok(history.some(event => event.action === 'user_created' && event.targetName === 'Manual User'));
  assert.ok(history.every(event => Object.keys(event).every(key => ['id','actorName','action','createdAt','targetName'].includes(key))));
  assert.equal((await request('/api/users?history=1')).status, 401);
  assert.equal(account.email_verified_at, null);
  assert.equal(account.must_change_password, 1);
  assert.notEqual(account.password_hash, password);
  const stored = db.prepare('select token_hash from email_verifications where user_id=?').get(created.id);
  assert.notEqual(stored.token_hash, oldToken);
  assert.ok(!JSON.stringify(db.prepare('select * from audit_logs').all()).includes(oldToken));
  assert.equal((await login('manual@example.test')).status, 401);
  assert.equal((await request('/api/users', create('manual@example.test'), adminCookie)).status, 409);
  assert.equal((await request('/api/users', create('bad-role@example.test', { role: 'root' }), adminCookie)).status, 400);
  assert.equal((await request('/api/users', create('bad-password@example.test', { temporaryPassword: 'weak' }), adminCookie)).status, 400);
  assert.equal((await request('/api/users', create('bad-delivery@example.test', { invitationDelivery: 'anything' }), adminCookie)).status, 400);
  const emailFailure = await request('/api/users', create('email@example.test', { invitationDelivery: 'email' }), adminCookie);
  assert.equal(emailFailure.status, 400);
  assert.match((await emailFailure.json()).error, /manual setup link/i);
  assert.equal(db.prepare("select count(*) n from users where email='email@example.test'").get().n, 0);

  const replacementResponse = await request('/api/users', { action: 'resendVerification', userId: created.id, invitationDelivery: 'manual' }, adminCookie);
  assert.equal(replacementResponse.status, 201);
  const replacement = await replacementResponse.json();
  const token = tokenOf(replacement);
  assert.notEqual(token, oldToken);
  assert.equal((await request('/api/auth/verify-email', { token: oldToken, temporaryPassword: password })).status, 400);
  assert.equal((await request('/api/auth/verify-email', { token, temporaryPassword: 'incorrect' })).status, 400);
  const verified = await request('/api/auth/verify-email', { token, temporaryPassword: password });
  const verificationResult = await verified.json();
  assert.equal(verified.status, 200, verificationResult.error);
  const forcedCookie = verified.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/api/auth/verify-email', { token, temporaryPassword: password })).status, 400);
  assert.equal((await request('/api/assets', undefined, forcedCookie)).status, 403);
  const change = await request('/api/auth/change-password', { newPassword: 'Permanent-Setup-Test-8!', confirmPassword: 'Permanent-Setup-Test-8!' }, forcedCookie);
  assert.equal(change.status, 200);
  const changedCookie = change.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/api/assets', undefined, changedCookie)).status, 200);
  assert.equal((await request('/api/users', create('unauthorised@example.test'), changedCookie)).status, 403);
  assert.equal((await login('manual@example.test', 'Permanent-Setup-Test-8!')).status, 200);

  const expiredResponse = await request('/api/users', create('expired@example.test'), adminCookie);
  assert.equal(expiredResponse.status, 201);
  const expired = await expiredResponse.json();
  db.prepare("update email_verifications set expires_at='2000-01-01T00:00:00.000Z' where user_id=?").run(expired.id);
  assert.equal((await request('/api/auth/verify-email', { token: tokenOf(expired), temporaryPassword: password })).status, 400);
  for (let attempt = 0; attempt < 3; attempt++) assert.equal((await request('/api/users', {
    action: 'resendVerification', userId: expired.id, invitationDelivery: 'manual',
  }, adminCookie)).status, 201);
  assert.equal((await request('/api/users', { action: 'resendVerification', userId: expired.id, invitationDelivery: 'manual' }, adminCookie)).status, 400);
  const users = (await (await request('/api/users', undefined, adminCookie)).json()).users;
  const administrator = users.find(user => user.email === 'admin@example.test');
  assert.equal((await request('/api/users', { action: 'deleteUser', userId: administrator.id, expectedVersion: administrator.version }, adminCookie)).status, 400);
  assert.equal((await request('/api/users', { action: 'resetTemporaryPassword', userId: administrator.id, expectedVersion: administrator.version, temporaryPassword: password }, adminCookie)).status, 400);
  const pendingResponse = await request('/api/users', create('reset-admin@example.test', { role: 'company_admin' }), adminCookie);
  const pending = await pendingResponse.json();
  const newTemporary = 'Replacement-Temporary-9!';
  const resetBody = { action: 'resetTemporaryPassword', userId: pending.id, expectedVersion: 1, temporaryPassword: newTemporary };
  assert.equal((await request('/api/users', resetBody)).status, 401);
  assert.equal((await request('/api/users', resetBody, changedCookie)).status, 403);
  assert.equal((await request('/api/users', { ...resetBody, temporaryPassword: 'weak' }, adminCookie)).status, 400);
  assert.equal((await request('/api/users', { ...resetBody, expectedVersion: 99 }, adminCookie)).status, 409);
  const resetResponse = await request('/api/users', resetBody, adminCookie);
  assert.equal(resetResponse.status, 201);
  assert.match(resetResponse.headers.get('cache-control'), /no-store/);
  const reset = await resetResponse.json();
  assert.equal((await request('/api/auth/verify-email', { token: tokenOf(pending), temporaryPassword: password })).status, 400);
  assert.equal((await request('/api/auth/verify-email', { token: tokenOf(reset), temporaryPassword: password })).status, 400);
  const resetVerified = await request('/api/auth/verify-email', { token: tokenOf(reset), temporaryPassword: newTemporary });
  assert.equal(resetVerified.status, 200);
  const resetCookie = resetVerified.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/api/assets', undefined, resetCookie)).status, 403);
  const permanent = await request('/api/auth/change-password', { newPassword: password, confirmPassword: password }, resetCookie);
  assert.equal(permanent.status, 200);
  const pendingAdminCookie = permanent.headers.get('set-cookie').split(';')[0];
  const verifiedVersion = db.prepare('select version from users where id=?').get(pending.id).version;
  db.prepare('insert into password_resets (id,user_id,token_hash,expires_at,created_at) values (?,?,?,?,?)')
    .run('reset-test', pending.id, 'unused-test-hash', '2099-01-01', new Date().toISOString());
  const verifiedReset = await request('/api/users', { ...resetBody, expectedVersion: verifiedVersion }, adminCookie);
  assert.equal(verifiedReset.status, 201);
  assert.equal((await verifiedReset.json()).setupUrl, undefined);
  assert.equal((await request('/api/assets', undefined, pendingAdminCookie)).status, 401);
  assert.equal((await login('reset-admin@example.test', password)).status, 401);
  const tempLogin = await login('reset-admin@example.test', newTemporary);
  assert.equal(tempLogin.status, 200);
  const tempCookie = tempLogin.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/api/assets', undefined, tempCookie)).status, 403);
  assert.equal(db.prepare('select count(*) n from password_resets where user_id=?').get(pending.id).n, 0);
  const deleteVersion = db.prepare('select version from users where id=?').get(pending.id).version;
  const deleteBody = { action: 'deleteUser', userId: pending.id, expectedVersion: deleteVersion };
  assert.equal((await request('/api/users', deleteBody)).status, 401);
  assert.equal((await request('/api/users', deleteBody, changedCookie)).status, 403);
  assert.equal((await request('/api/users', { ...deleteBody, expectedVersion: 1 }, adminCookie)).status, 409);
  // Organisation boundaries apply even when an administrator knows the target ID.
  db.prepare('update users set company_id=? where id=?').run('another-company', pending.id);
  assert.equal((await request('/api/users', deleteBody, adminCookie)).status, 400);
  assert.equal((await request('/api/users', { ...resetBody, expectedVersion: deleteVersion }, adminCookie)).status, 400);
  db.prepare('update users set company_id=? where id=?').run(account.company_id, pending.id);
  db.prepare("update users set auth_provider='entra' where id=?").run(pending.id);
  assert.equal((await request('/api/users', { ...resetBody, expectedVersion: deleteVersion }, adminCookie)).status, 400);
  db.prepare("update users set auth_provider='local',status='deactivated' where id=?").run(pending.id);
  assert.equal((await request('/api/users', { ...resetBody, expectedVersion: deleteVersion }, adminCookie)).status, 400);
  db.prepare("update users set status='active' where id=?").run(pending.id);
  db.prepare('insert into user_profiles (user_id,updated_at) values (?,?)').run(pending.id, new Date().toISOString());
  assert.equal((await request('/api/users', deleteBody, adminCookie)).status, 201);
  assert.equal(db.prepare('select count(*) n from users where id=?').get(pending.id).n, 0);
  for (const table of ['sessions', 'email_verifications', 'password_resets', 'user_profiles']) {
    assert.equal(db.prepare(`select count(*) n from ${table} where user_id=?`).get(pending.id).n, 0);
  }
  assert.equal((await request('/api/assets', undefined, tempCookie)).status, 401);
  assert.ok(db.prepare("select id from audit_logs where action='user_deleted' and target_id=?").get(pending.id));
  const audits = JSON.stringify(db.prepare('select * from audit_logs').all());
  assert.ok(!audits.includes(newTemporary));
  assert.ok(!audits.includes(tokenOf(reset)));
  console.log('PASS: administrator deletion and temporary password resets, session revocation, permissions, conflict checks, setup replacement and credential secrecy.');
  console.log('PASS: manual user creation, replacement links, permissions, validation, expiry, token secrecy, single use, and mandatory password change.');
} finally {
  db?.close();
  server.kill('SIGTERM');
  await once(server, 'exit');
  await rm(work, { recursive: true, force: true });
}
