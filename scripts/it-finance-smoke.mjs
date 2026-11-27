import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const compileUrl = source => 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}}).outputText).toString('base64');
const typesUrl = compileUrl(await readFile(new URL('../src/lib/finance/it-finance-types.ts', import.meta.url), 'utf8'));
const summarySource = (await readFile(new URL('../src/lib/finance/it-finance-summary.ts', import.meta.url), 'utf8')).replace("'./it-finance-types'", JSON.stringify(typesUrl));
const {financeTotals, locationIds} = await import(compileUrl(summarySource));

const work = await mkdtemp(path.join(tmpdir(), 'it-finance-test-'));
const databasePath = path.join(work, 'test.sqlite');
const port = 48000 + Math.floor(Math.random() * 1000);
const origin = `http://127.0.0.1:${port}`;
const password = 'Finance-Test-Only-9!';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
  env: {...process.env, ASSETS_DB_PATH: databasePath, ASSETS_TEST_DIST_DIR: '.next-it-finance-smoke',
    AUTH_SECRET: 'it-finance-smoke-secret-at-least-32-characters', ASSETS_ADMIN_EMAIL: 'admin@example.test',
    ASSETS_ADMIN_PASSWORD: password, SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', MICROSOFT_SSO_ENABLED: 'false'},
  stdio: ['ignore', 'ignore', 'inherit'],
});
async function post(route, cookie, body) {
  return fetch(origin + route, {method: 'POST', headers: {'content-type': 'application/json', origin, cookie}, body: JSON.stringify(body)});
}
async function login(email) {
  const response = await post('/api/auth/login', '', {email, password});
  assert.equal(response.status, 200, await response.clone().text());
  return {cookie: response.headers.get('set-cookie').split(';')[0], body: await response.json()};
}
async function json(response, status = 200) { assert.equal(response.status, status, await response.clone().text()); return response.json(); }
let db;
try {
  let ready = false;
  for (let i = 0; i < 240; i++) {
    try { if ((await fetch(origin + '/login')).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(ready, 'Test server must start');
  const {cookie: admin} = await login('admin@example.test');
  await json(await fetch(origin + '/api/assets', {headers: {cookie: admin}}));
  const initial = await json(await fetch(origin + '/api/it-finance?year=2026&setup=1', {headers: {cookie: admin}}));
  db = new Database(databasePath);
  const company = db.prepare('select id from companies').pluck().get();
  const now = new Date().toISOString();
  const hash = bcrypt.hashSync(password, 4);
  db.prepare("insert into companies(id,name,slug,status,created_at,updated_at) values ('foreign','Other','other','active',?,?)").run(now, now);
  for (const role of ['financial', 'it_team', 'lead', 'engineer', 'auditor', 'read_only']) {
    db.prepare(`insert into users(id,company_id,first_name,last_name,email,role,status,password_hash,must_change_password,email_verified_at,created_at,updated_at)
      values (?,?,?,?,?,?,'active',?,0,?,?,?)`).run(role, company, role, 'Test', `${role}@example.test`, role, hash, now, now, now);
  }
  db.prepare(`insert into users(id,company_id,first_name,last_name,email,role,status,password_hash,must_change_password,email_verified_at,created_at,updated_at)
    values ('foreign-admin','foreign','Other','Admin','other@example.test','company_admin','active',?,0,?,?,?)`).run(hash, now, now, now);
  const {cookie: financial, body: loginBody} = await login('financial@example.test');
  assert.equal(loginBody.redirectTo, '/financials');
  for (const role of ['financial', 'it_team', 'lead', 'engineer', 'auditor', 'read_only']) {
    const {cookie} = await login(`${role}@example.test`);
    const allowed = ['financial', 'it_team', 'lead'].includes(role);
    assert.equal((await fetch(origin + '/api/it-finance?year=2026', {headers: {cookie}})).status, allowed ? 200 : 403, role);
    assert.equal((await fetch(origin + '/api/it-finance?setup=1', {headers: {cookie}})).status, 403, `${role} setup`);
    assert.equal((await post('/api/it-finance', cookie, {action: 'adjustBudget'})).status, 403, `${role} mutation`);
  }
  for (const route of ['/api/assets', '/api/operations', '/api/dashboard', '/api/users', '/api/settings', '/api/onboarding', '/api/offboarding', '/api/m365-users']) {
    assert.equal((await fetch(origin + route, {headers: {cookie: financial}})).status, 403, `Financial cannot read ${route}`);
  }
  for (const route of ['/assets', '/overview', '/admin', '/admin/financials', '/assets/test-device']) {
    const response = await fetch(origin + route, {headers: {cookie: financial}, redirect: 'manual'});
    assert.ok([307, 308].includes(response.status), `${route}: ${response.status}`);
    assert.equal(new URL(response.headers.get('location'), origin).pathname, '/financials');
  }
  assert.equal((await fetch(origin + '/api/it-finance?year=2026')).status, 401);
  assert.equal((await fetch(origin + '/api/it-finance?year=bad', {headers: {cookie: admin}})).status, 400);
  const world = initial.locations.find(row => row.kind === 'world').id;
  const apac = initial.locations.find(row => row.name === 'Asia Pacific').id;
  const country = (await json(await post('/api/it-finance', admin, {action: 'addLocation', parentId: apac, name: 'Australia'}))).result.id;
  const state = (await json(await post('/api/it-finance', admin, {action: 'addLocation', parentId: country, name: 'Victoria'}))).result.id;
  assert.equal((await post('/api/it-finance', admin, {action: 'addLocation', parentId: state, name: 'Invalid depth'})).status, 400);
  const adjust = {action: 'adjustBudget', year: 2026, locationId: world, category: 'procurement', amount: '1000', reason: 'Test budget'};
  await json(await post('/api/it-finance', admin, adjust));
  await json(await post('/api/it-finance', admin, {action: 'transferBudget', year: 2026, locationId: world, category: 'procurement', targetId: state, targetCategory: 'repairs', amount: '200', reason: 'Allocate repair reserve'}));
  const report = () => fetch(origin + '/api/it-finance?year=2026', {headers: {cookie: financial}}).then(response => json(response));
  assert.equal((await report()).budgets.reduce((sum, row) => sum + row.amountMinor, 0), 100000, 'Transfer must not create extra budget');
  assert.equal(financeTotals(await report(), world).allocated, 100000);
  assert.equal(financeTotals(await report(), apac).allocated, 20000);
  assert.deepEqual([...locationIds(initial.locations, apac)], [apac]);
  assert.equal((await post('/api/it-finance', admin, {...adjust, amount: '-900'})).status, 400, 'Cannot subtract distributed funds twice');
  const expense = {action: 'saveExpense', invoiceDate: '2026-12-31', invoiceNumber: 'INV-123', description: '=DANGEROUS()', vendor: 'Test Vendor', locationId: state, category: 'repairs', amount: '100.01', currency: 'AUD', usdRate: '0.65', reason: 'Invoice received'};
  const expenseId = (await json(await post('/api/it-finance', admin, expense))).result.id;
  assert.equal((await report()).expenses[0].usdMinor, 6501, 'Convert and round once per invoice line');
  assert.deepEqual(financeTotals(await report(), world), {allocated: 100000, spent: 6501, remaining: 93499});
  assert.equal(financeTotals(await report(), apac, 'repairs').spent, 6501);
  assert.equal((await post('/api/it-finance', admin, expense)).status, 409, 'Reject duplicate invoice line');
  assert.equal((await post('/api/it-finance', admin, {...expense, invoiceDate: '2026-02-30'})).status, 400);
  assert.equal((await post('/api/it-finance', admin, {...expense, usdRate: '0'})).status, 400);
  assert.equal((await post('/api/it-finance', admin, {...expense, id: expenseId, version: 99})).status, 409);
  const nextYear = await json(await fetch(origin + '/api/it-finance?year=2027', {headers: {cookie: financial}}));
  assert.equal(nextYear.expenses.length, 0, 'Calendar years must not overlap');
  const {cookie: other} = await login('other@example.test');
  assert.equal((await post('/api/it-finance', other, expense)).status, 400, 'Reject another company location');
  assert.equal((await json(await fetch(origin + '/api/it-finance?year=2026', {headers: {cookie: other}}))).expenses.length, 0);
  const csv = await fetch(origin + '/api/it-finance?year=2026&export=expenses', {headers: {cookie: financial}});
  assert.equal(csv.status, 200); assert.ok((await csv.text()).includes("'=DANGEROUS()"), 'Escape spreadsheet formulas');
  await json(await post('/api/it-finance', admin, {action: 'voidExpense', id: expenseId, version: 1, reason: 'Test reversal'}));
  assert.equal((await report()).expenses.length, 0);
  const history = await json(await fetch(origin + '/api/it-finance?year=2026&setup=1', {headers: {cookie: admin}}));
  assert.ok(history.history.some(row => row.action === 'Expense voided'));
  assert.ok(history.expenses.some(row => row.id === expenseId && row.voided), 'Voided records remain available for correction');
  await json(await post('/api/it-finance', admin, {...expense, id: expenseId, version: 2, invoiceDate: '2026-01-01', amount: '0.01', usdRate: '0.5', reason: 'Restore and test half-cent rounding'}));
  assert.equal((await report()).expenses[0].usdMinor, 1);
  db.prepare(`insert into assets(id,company_id,name,type,status,location,health,purchase_price_minor,purchase_currency,created_by,updated_by,created_at,updated_at)
    values ('finance-source',?,'TEST-SOURCE','Laptop','Available','Victoria','Good',50000,'USD','test','test',?,?)`).run(company, now, now);
  const sourced = {...expense, invoiceNumber: 'SOURCE-1', description: 'Asset invoice', sourceKey: 'asset:finance-source', currency: 'USD', amount: '500', usdRate: '1'};
  await json(await post('/api/it-finance', admin, sourced));
  assert.equal((await post('/api/it-finance', admin, {...sourced, invoiceNumber: 'SOURCE-DUPLICATE'})).status, 409);
  assert.equal((await report()).totalAssets, 1);
  assert.equal((await report()).expenses.filter(row => row.sourceKey === 'asset:finance-source').length, 1);
  const beforeFailure = (await report()).budgets.reduce((sum, row) => sum + row.amountMinor, 0);
  assert.equal((await post('/api/it-finance', admin, {...adjust, action: 'transferBudget', targetId: 'foreign-location', targetCategory: 'repairs', amount: '100'})).status, 400);
  assert.equal((await report()).budgets.reduce((sum, row) => sum + row.amountMinor, 0), beforeFailure, 'Invalid transfers are atomic');
  console.log('PASS: finance role isolation, calendar boundaries, hierarchical budget transfers, FX precision, duplicate prevention, tenant isolation, CSV safety and audit history.');
} finally {
  db?.close();
  if (process.platform === 'win32') { try { execFileSync('taskkill', ['/pid', String(server.pid), '/t', '/f'], {stdio: 'ignore'}); } catch {} }
  else { server.kill('SIGTERM'); await new Promise(resolve => server.once('exit', resolve)); }
  await rm(work, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
