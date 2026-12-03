import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { chromium } from 'playwright';
import { readSheet, readSheetNames } from 'read-excel-file/node';
import { deliverScheduledInventoryReports } from '../src/lib/reporting/scheduled-inventory-delivery.mjs';

// Run only in a disposable application copy without local environment files.
assert.equal(process.env.SCHEDULED_INVENTORY_ISOLATED_TEST, '1');
assert.ok(!(await readdir('.')).some(name => name.startsWith('.env')), 'Use a staging copy without environment files.');
const work = await mkdtemp(path.join(tmpdir(), 'scheduled-inventory-'));
const evidence = path.resolve('.agent-evidence/screenshots/scheduled-inventory-report');
const databasePath = path.join(work, 'test.sqlite');
const listener = createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const origin = 'http://127.0.0.1:' + port;
const route = '/api/scheduled-inventory-report';
const admin = 'report-admin@example.test';
const password = 'Inventory-Isolated-27!';
const osVariables = ['PATH', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'HOME', 'USERPROFILE', 'TEMP', 'TMP'];
const env = Object.fromEntries(osVariables.filter(name => process.env[name]).map(name => [name, process.env[name]]));
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
  env: { ...env, ASSETS_DB_PATH: databasePath, ASSETS_TEST_DIST_DIR: '.next-' + path.basename(work),
    AUTH_SECRET: 'isolated-inventory-report-test-secret-32', ASSETS_ADMIN_EMAIL: admin,
    ASSETS_ADMIN_PASSWORD: password, NEXT_PUBLIC_APP_URL: origin, NEXT_TELEMETRY_DISABLED: '1' },
  stdio: ['ignore', 'ignore', 'inherit'],
});
let browser;
let database;
let cookie = '';
function request(url, method = 'GET', body, requestOrigin = origin) {
  return fetch(origin + url, {
    method, headers: { 'content-type': 'application/json', origin: requestOrigin, cookie },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(45000),
  });
}
async function json(response, status = 200) {
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}

try {
  let ready = false;
  for (let tries = 0; tries < 140 && server.exitCode === null; tries++) {
    try { if ((await fetch(origin + '/login', { signal: AbortSignal.timeout(2000) })).ok) { ready = true; break; } }
    catch { /* Next may still be compiling. */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(ready, 'Isolated server starts');
  await json(await request(route), 401);
  const login = await request('/api/auth/login', 'POST', { email: admin, password });
  assert.equal(login.status, 200);
  cookie = login.headers.get('set-cookie').split(';')[0];
  database = new Database(databasePath);
  database.pragma('busy_timeout = 5000');
  const actor = database.prepare('select id,company_id as companyId from users where email=?').get(admin);
  const stamp = '2026-11-27T09:00:00.000Z';
  const sibling = 'test-other-company';
  database.prepare('insert into companies(id,name,slug,status,created_at,updated_at) values(?,?,?,\'active\',?,?)')
    .run(sibling, 'Isolated second company', sibling, stamp, stamp);
  const addUser = database.prepare(`
    insert into users(id,company_id,first_name,last_name,email,role,status,created_at,updated_at)
    values(?,?,'Test','Recipient',?,?,?, ?, ?)
  `);
  addUser.run('lead', actor.companyId, 'lead@example.test', 'lead', 'active', stamp, stamp);
  addUser.run('auditor', actor.companyId, 'auditor@example.test', 'auditor', 'active', stamp, stamp);
  addUser.run('inactive', actor.companyId, 'inactive@example.test', 'lead', 'suspended', stamp, stamp);
  addUser.run('sibling', sibling, 'sibling@example.test', 'company_admin', 'active', stamp, stamp);
  const addLocation = database.prepare('insert into asset_return_locations(company_id,location,region,country) values(?,?,?,?)');
  addLocation.run(actor.companyId, 'Example India', 'APAC', 'India');
  addLocation.run(actor.companyId, 'Everi India', 'APAC', 'India');
  addLocation.run(actor.companyId, 'Germany office', 'EMEA', 'Germany');
  addLocation.run(sibling, 'Private Canada site', 'N-America', 'Canada');
  const asset = database.prepare(`
    insert into assets(id,company_id,name,location,type,status,brand,model,purchase_price_minor,purchase_currency,created_at,updated_at)
    values(?,?,?,?,'Laptop',?,?,?,?,?,?,?)
  `);
  const addAsset = (id, location, status, brand, model, cost, currency, company = actor.companyId) =>
    asset.run(id, company, 'Private device tag ' + id, location, status, brand, model, cost, currency, stamp, stamp);
  addAsset('stock-1', 'Example India', 'Available', 'Lenovo', 'ThinkPad example', 100000, 'AUD');
  addAsset('stock-2', 'Everi India', 'Available', 'Lenovo', 'ThinkPad example', 100000, 'AUD');
  addAsset('stock-3', 'Example India', 'Available', 'Dell', 'Dell example', 75000, 'USD');
  addAsset('stock-4', 'Example India', 'Available', 'Lenovo', 'Second Lenovo example', 50000, 'AUD');
  addAsset('stock-5', 'Everi India', 'Available', 'Lenovo', 'Second Lenovo example', 50000, 'USD');
  addAsset('assigned', 'Example India', 'Assigned', 'Lenovo', 'ThinkPad example', null, null);
  addAsset('reserved', 'Everi India', 'Reserved', 'Lenovo', 'ThinkPad example', null, null);
  addAsset('retired', 'Example India', 'Retired', 'Lenovo', 'Retired example', null, null);
  addAsset('germany', 'Germany office', 'Available', 'Lenovo', 'ThinkPad example', null, null);
  addAsset('foreign', 'Example India', 'Available', 'Lenovo', 'Foreign model only', null, null, sibling);
  database.prepare(`
    insert into asset_stocktakes(id,company_id,name,location,status,completed_at,created_by,created_at,updated_at)
    values('count-test',?,'Isolated stocktake','Example India','completed',?,?,?,?)
  `).run(actor.companyId, '2026-11-28T09:00:00.000Z', actor.id, stamp, stamp);

  const initial = await json(await request(route));
  assert.equal(initial.settings.revision, 0);
  assert.equal(initial.settings.delivery.enabled, false);
  assert.equal(initial.settings.delivery.frequency, 'weekly');
  assert.equal(initial.settings.delivery.weekday, 1);
  assert.equal(initial.settings.delivery.time, '09:00');
  assert.equal(initial.lastDelivery, null);
  assert.ok(initial.options.recipients.some(row => row.email === admin));
  assert.ok(initial.options.recipients.some(row => row.email === 'lead@example.test'));
  assert.ok(!initial.options.recipients.some(row => ['auditor@example.test', 'inactive@example.test', 'sibling@example.test'].includes(row.email)));
  assert.ok(!initial.options.geography.some(row => row.country === 'Canada'));
  await json(await request(route, 'PUT', {revision: 0, report: initial.settings.report}, 'http://example.test'), 403);
  await json(await request(route, 'PUT', {revision: 0, report: {...initial.settings.report, countries:['Germany']}}), 400);
  const report = {...initial.settings.report, regions:['APAC'], countries:['India'], assetTypes:['Laptop'], brands:['Lenovo']};
  const saved = await json(await request(route, 'PUT', {revision:0, report, companyId:sibling}));
  assert.equal(saved.settings.revision, 1);
  await json(await request(route, 'PUT', {revision:0, report}), 409);
  const delivery = {...saved.settings.delivery, enabled:true, recipients:[admin,'lead@example.test'], timezone:'Australia/Sydney'};
  await json(await request(route, 'PUT', {revision:1, delivery:{...delivery,recipients:['sibling@example.test']}}), 400);
  await json(await request(route, 'PUT', {revision:1, delivery:{...delivery,recipients:['auditor@example.test']}}), 400);
  await json(await request(route, 'PUT', {revision:1, delivery:{...delivery,timezone:'Unknown/Local'}}), 400);
  const enabled = await json(await request(route, 'PUT', {revision:1, delivery}));
  assert.equal(enabled.settings.revision, 2);
  assert.equal(database.prepare('select count(*) as count from scheduled_inventory_reports where company_id=?').get(sibling).count, 0);

  const previewResponse = await request(route, 'POST', {report,format:'preview'});
  assert.match(previewResponse.headers.get('cache-control'), /no-store/);
  const preview = await json(previewResponse);
  assert.deepEqual(preview.sheets.map(sheet => sheet.name), ['Instock','Assigned','Reserved']);
  const [instock, assigned, reserved] = preview.sheets;
  const headings = instock.rows.find(row => row.includes('Example India'));
  assert.ok(headings.includes('Everi India'));
  assert.ok(!headings.includes('Germany office'));
  const item = instock.rows.find(row => row.some(cell => String(cell).includes('ThinkPad example')));
  assert.equal(item[0], 2);
  assert.equal(item[headings.indexOf('Example India')], 1);
  assert.equal(item[headings.indexOf('Everi India')], 1);
  assert.equal(assigned.rows.find(row => row.some(cell => String(cell).includes('ThinkPad example')))[0], 1);
  assert.equal(reserved.rows.find(row => row.some(cell => String(cell).includes('ThinkPad example')))[0], 1);
  assert.doesNotMatch(JSON.stringify(preview), /Foreign model only|Private device tag|Dell example|Retired example|lead@example/);
  const exportResponse = await request(route, 'POST', {report,format:'excel'});
  assert.equal(exportResponse.status, 200);
  assert.match(exportResponse.headers.get('content-disposition'), /inventory-report\.xlsx/);
  const workbook = Buffer.from(await exportResponse.arrayBuffer());
  assert.deepEqual(await readSheetNames(workbook), ['Instock','Assigned','Reserved']);
  assert.ok((await readSheet(workbook, 'Instock')).some(row => row[0] === 2 && row.some(cell => String(cell).includes('ThinkPad example'))));

  // Injectable mail transport and known Sydney clock, with no network or actual send.
  database.prepare('update scheduled_inventory_reports set updated_at=? where company_id=?').run(stamp, actor.companyId);
  const sent = [];
  const send = async message => { sent.push(message); };
  const monday = new Date('2026-12-06T22:10:00.000Z');
  await deliverScheduledInventoryReports(database, { now: new Date('2026-12-06T21:55:00.000Z'), send });
  assert.equal(sent.length, 0);
  database.prepare("update users set status='suspended' where id='lead'").run();
  await Promise.all([
    deliverScheduledInventoryReports(database, { now:monday, send }),
    deliverScheduledInventoryReports(database, { now:monday, send }),
  ]);
  assert.deepEqual(sent.map(item => item.to), [admin], 'Revoked recipient skipped and concurrent runs send once');
  assert.deepEqual(await readSheetNames(sent[0].attachment.content), ['Instock','Assigned','Reserved']);
  assert.equal((await json(await request(route))).lastDelivery.status, 'sent');
  await deliverScheduledInventoryReports(database, { now:new Date('2026-12-13T22:10:00.000Z'), send:async () => { throw Error('Simulated transport failure'); } });
  assert.equal((await json(await request(route))).lastDelivery.status, 'failed');
  await deliverScheduledInventoryReports(database, { now:new Date('2026-12-13T22:30:00.000Z'), send });
  assert.equal(sent.length, 1, 'Ambiguous transport failures cannot cause duplicate emails');
  database.prepare("update users set status='active' where id='lead'").run();
  const stockOnly = {...report, columns:['lastCount','categoryTotals']};
  const restricted = await json(await request(route, 'PUT', {revision:2,report:stockOnly}));
  assert.ok(restricted.options.recipients.some(row => row.email === 'auditor@example.test'));

  if (process.env.PLAYWRIGHT_CHANNEL) {
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, headless: true });
    const context = await browser.newContext();
    await context.addCookies([{ name:'asset_session', value:cookie.slice(cookie.indexOf('=') + 1), url:origin }]);
    const page = await context.newPage();
    const runtimeErrors = [];
    page.on('pageerror', error => runtimeErrors.push(error.message));
    await mkdir(evidence, {recursive:true});
    for (const [url, heading, filename] of [
      ['/admin/settings','Inventory report email','settings'],
      ['/reports','Scheduled inventory report','reports'],
    ]) {
      await page.goto(origin + url);
      const title = page.getByRole('heading', {name:heading,exact:true});
      await title.waitFor();
      for (const [width,height] of [[375,812],[768,1024],[1440,900]]) {
        await page.setViewportSize({width,height});
        await title.screenshot({path:path.join(evidence, filename+'-heading-'+width+'.png')});
        await title.scrollIntoViewIfNeeded();
        await page.screenshot({path:path.join(evidence, filename+'-'+width+'.png')});
      }
    }
    assert.deepEqual(runtimeErrors, []);
  }
  database.prepare("update users set role='read_only' where id=?").run(actor.id);
  await json(await request(route), 403);
  await json(await request(route, 'PUT', {revision:3, report}), 403);
  await json(await request(route, 'POST', {report, format:'excel'}), 403);
  console.log('PASS: scheduling, filtered cross-location Excel and preview, tenant isolation, permissions, offline delivery and browser screens.');
} finally {
  await browser?.close();
  database?.close();
  if (server.exitCode === null && process.platform === 'win32') {
    await new Promise(resolve => spawn('taskkill', ['/PID', String(server.pid), '/T', '/F'], {stdio:'ignore'}).once('exit', resolve));
  } else if (server.exitCode === null) {
    server.kill('SIGTERM');
    await new Promise(resolve => server.once('exit', resolve));
  }
}
