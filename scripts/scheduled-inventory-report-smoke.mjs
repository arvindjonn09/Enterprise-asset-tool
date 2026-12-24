import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { chromium } from 'playwright';
import readXlsxFile, { readSheet } from 'read-excel-file/node';
import { deliverScheduledInventoryReports } from '../src/lib/reporting/scheduled-inventory-delivery.mjs';

// Run only in a disposable application copy without local environment files.
assert.equal(process.env.SCHEDULED_INVENTORY_ISOLATED_TEST, '1');
assert.ok(!(await readdir('.')).some(name => name.startsWith('.env')), 'Use a staging copy without environment files.');
const work = await mkdtemp(path.join(tmpdir(), 'scheduled-inventory-'));
const evidence = path.resolve('.agent-evidence/screenshots/scheduled-inventory-model-filter');
const databasePath = path.join(work, 'test.sqlite');
const listener = createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const origin = 'http://127.0.0.1:' + port;
const route = '/api/scheduled-inventory-report';
const admin = 'report-admin@example.test';
const password = 'Inventory-Isolated-27!';
const readSheetNames = async workbook => (await readXlsxFile(workbook)).map(sheet => sheet.sheet);
const osVariables = ['PATH', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'HOME', 'USERPROFILE', 'TEMP', 'TMP'];
const env = Object.fromEntries(osVariables.filter(name => process.env[name]).map(name => [name, process.env[name]]));
// Capture SMTP on loopback only. The disposable server has no other mail configuration.
const messages = [];
const relay = createServer(socket => {
  socket.setEncoding('utf8');
  socket.write('220 localhost ready\r\n');
  let pending = '';
  let content = null;
  socket.on('data', chunk => {
    pending += chunk;
    const lines = pending.split('\r\n');
    pending = lines.pop();
    for (const line of lines) {
      if (content !== null) {
        if (line !== '.') { content.push(line); continue; }
        messages.push(content.join('\n'));
        content = null;
      } else if (line === 'DATA') {
        content = [];
        socket.write('354 Start mail input\r\n');
        continue;
      } else if (line === 'QUIT') {
        socket.end('221 Closing\r\n');
        return;
      }
      socket.write('250 OK\r\n');
    }
  });
});
await new Promise(resolve => relay.listen(0, '127.0.0.1', resolve));
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
  env: { ...env, ASSETS_DB_PATH: databasePath, ASSETS_TEST_DIST_DIR: '.next-' + path.basename(work),
    WORKFLOW_MAIL_TRANSPORT: 'smtp', SMTP_COMPANY_SLUG: 'organisation', SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(relay.address().port), SMTP_FROM: admin, SMTP_AUTH: 'false', SMTP_REQUIRE_TLS: 'false',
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
    insert into users(id,company_id,first_name,last_name,email,role,status,created_at,updated_at,email_verified_at)
    values(?,?,'Test','Recipient',?,?,?, ?, ?, ?)
  `);
  addUser.run('lead', actor.companyId, 'lead@example.test', 'lead', 'active', stamp, stamp, stamp);
  addUser.run('auditor', actor.companyId, 'auditor@example.test', 'auditor', 'active', stamp, stamp, stamp);
  addUser.run('inactive', actor.companyId, 'inactive@example.test', 'lead', 'suspended', stamp, stamp, stamp);
  addUser.run('sibling', sibling, 'sibling@example.test', 'company_admin', 'active', stamp, stamp, stamp);
  addUser.run('unverified', actor.companyId, 'unverified@example.test', 'lead', 'active', stamp, stamp, null);
  addUser.run('entra-edited', actor.companyId, 'changed@example.test', 'lead', 'active', stamp, stamp, stamp);
  database.prepare(`update users set auth_provider='entra', entra_object_id='test-object', last_login_at=? where id='entra-edited'`)
    .run('2026-11-29T09:00:00.000Z');
  database.prepare(`
    insert into audit_logs(id,company_id,actor_user_id,action,target_type,target_id,created_at)
    values('report-entra-login',?,'entra-edited','assets_entra_login_success','user','entra-edited',?)
  `).run(actor.companyId, stamp);
  database.prepare(`
    insert into audit_logs(id,company_id,actor_user_id,action,target_type,target_id,metadata,created_at)
    values('report-email-edit',?,?,'user_details_changed','user','entra-edited','{"emailChanged":true}',?)
  `).run(actor.companyId, actor.id, '2026-11-28T09:00:00.000Z');
  const addLocation = database.prepare('insert into company_location_hierarchy(company_id,location,region,country) values(?,?,?,?)');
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
  addAsset('assigned', 'Example India', 'Available', 'Lenovo', 'ThinkPad example', null, null);
  database.prepare(`
    insert into asset_employees(id,company_id,employee_id,employment_type,full_name,status,created_by,updated_by,created_at,updated_at)
    values('employee-test',?,'employee-number-test','Full-time','Private employee name','Active',?,?,?,?)
  `).run(actor.companyId, actor.id, actor.id, stamp, stamp);
  database.prepare(`
    insert into asset_allocations(id,company_id,employee_id,asset_id,assigned_at,condition_at_assignment,assigned_by,created_at,updated_at)
    values('allocation-test',?,'employee-test','assigned',?,'Good',?,?,?)
  `).run(actor.companyId, stamp, actor.id, stamp, stamp);
  addAsset('reserved', 'Everi India', 'Reserved', 'Lenovo', 'ThinkPad example', null, null);
  addAsset('retired', 'Example India', 'Retired', 'Lenovo', 'Retired example', null, null);
  addAsset('germany', 'Germany office', 'Available', 'Lenovo', 'ThinkPad example', null, null);
  addAsset('foreign', 'Example India', 'Available', 'Lenovo', 'Foreign model only', null, null, sibling);
  database.prepare(`
    insert into company_reference_items(id,company_id,type,name,parent_name,created_at)
    values('catalogue-lenovo-test',?,'model','Catalogue-only Lenovo model','LENOVO',?)
  `).run(actor.companyId, stamp);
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
  assert.ok(!initial.options.recipients.some(row =>
    ['auditor@example.test', 'inactive@example.test', 'sibling@example.test', 'unverified@example.test', 'changed@example.test'].includes(row.email)));
  assert.ok(!initial.options.geography.some(row => row.country === 'Canada'));
  assert.deepEqual(initial.options.modelsByBrand.Lenovo, [
    'Catalogue-only Lenovo model','Retired example','Second Lenovo example','ThinkPad example',
  ]);
  assert.deepEqual(initial.options.modelsByBrand.Dell, ['Dell example']);
  await json(await request(route, 'PUT', {revision: 0, report: initial.settings.report}, 'http://example.test'), 403);
  await json(await request(route, 'PUT', {revision: 0, report: {...initial.settings.report, countries:['Germany']}}), 400);
  const report = {...initial.settings.report, regions:['APAC'], countries:['India'], assetTypes:['Laptop'], brands:['Lenovo']};
  const saved = await json(await request(route, 'PUT', {revision:0, report, companyId:sibling}));
  assert.equal(saved.settings.revision, 1);
  await json(await request(route, 'PUT', {revision:0, report}), 409);
  const manual = {format:'email', revision:1, requestId:crypto.randomUUID(), email:admin};
  for (const email of ['sibling@example.test', 'auditor@example.test', 'inactive@example.test', 'unverified@example.test', 'unknown@example.test']) {
    await json(await request(route, 'POST', {...manual, email}), 400);
  }
  await json(await request(route, 'POST', {...manual, revision:0}), 409);
  await json(await request(route, 'POST', manual, 'http://example.test'), 403);
  assert.equal(messages.length, 0);
  const attempts = await Promise.all([request(route, 'POST', manual), request(route, 'POST', manual)]);
  assert.deepEqual(attempts.map(response => response.status).sort(), [200,409]);
  assert.equal(messages.length, 1);
  assert.ok(messages[0].includes('To: ' + admin));
  assert.match(messages[0], /inventory-report-.*\.xlsx/);
  const afterSend = await json(await request(route));
  assert.deepEqual(afterSend.settings, saved.settings);
  assert.equal(afterSend.lastDelivery, null);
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
  const mixedCost = instock.rows.find(row => row.some(cell => String(cell).includes('Second Lenovo example')));
  assert.equal(mixedCost[headings.indexOf('Cost')], null);
  assert.equal(mixedCost[headings.indexOf('Value')], null);
  const lastCount = instock.rows.find(row => row.includes('Last count (UTC)'));
  assert.equal(lastCount[headings.indexOf('Example India')], '2026-11-28');
  assert.equal(lastCount[headings.indexOf('Everi India')], null);
  assert.equal(assigned.rows.find(row => row.some(cell => String(cell).includes('ThinkPad example')))[0], 1);
  assert.equal(reserved.rows.find(row => row.some(cell => String(cell).includes('ThinkPad example')))[0], 1);
  assert.doesNotMatch(JSON.stringify(preview), /Foreign model only|Private device tag|Private employee name|Dell example|Retired example|lead@example/);
  const exportResponse = await request(route, 'POST', {report,format:'excel'});
  assert.equal(exportResponse.status, 200);
  assert.match(exportResponse.headers.get('content-disposition'), /inventory-report\.xlsx/);
  const workbook = Buffer.from(await exportResponse.arrayBuffer());
  assert.deepEqual(await readSheetNames(workbook), ['Instock','Assigned','Reserved']);
  assert.ok((await readSheet(workbook, 'Instock')).some(row => row[0] === 2 && row.some(cell => String(cell).includes('ThinkPad example'))));

  const modelReport = {...report, modelFilters:{Lenovo:['ThinkPad example']}};
  await json(await request(route, 'POST', {report:{...report,modelFilters:{Lenovo:['Foreign model only']}},format:'preview'}), 400);
  await json(await request(route, 'POST', {report:{...report,modelFilters:{Lenovo:['Dell example']}},format:'preview'}), 400);
  await json(await request(route, 'POST', {report:{...report,modelFilters:{Dell:['Dell example']}},format:'preview'}), 400);
  const groupedPreview = await json(await request(route, 'POST', {report:{...modelReport,brands:['Lenovo','Dell']},format:'preview'}));
  assert.match(JSON.stringify(groupedPreview), /ThinkPad example/);
  assert.match(JSON.stringify(groupedPreview), /Dell example/);
  assert.doesNotMatch(JSON.stringify(groupedPreview), /Second Lenovo example/);
  const modelExport = await request(route, 'POST', {report:modelReport,format:'excel'});
  assert.equal(modelExport.status, 200);
  const modelRows = await readSheet(Buffer.from(await modelExport.arrayBuffer()), 'Instock');
  assert.match(JSON.stringify(modelRows), /ThinkPad example/);
  assert.doesNotMatch(JSON.stringify(modelRows), /Second Lenovo example/);
  const modelSaved = await json(await request(route, 'PUT', {revision:2,report:modelReport}));
  assert.deepEqual(modelSaved.settings.report.modelFilters, modelReport.modelFilters);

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
  const attachmentRows = JSON.stringify(await readSheet(sent[0].attachment.content, 'Instock'));
  assert.match(attachmentRows, /ThinkPad example/);
  assert.doesNotMatch(attachmentRows, /Second Lenovo example/);
  assert.equal((await json(await request(route))).lastDelivery.status, 'sent');
  await deliverScheduledInventoryReports(database, { now:new Date('2026-12-13T22:10:00.000Z'), send:async () => { throw Error('Simulated transport failure'); } });
  assert.equal((await json(await request(route))).lastDelivery.status, 'failed');
  await deliverScheduledInventoryReports(database, { now:new Date('2026-12-13T22:30:00.000Z'), send });
  assert.equal(sent.length, 1, 'Ambiguous transport failures cannot cause duplicate emails');
  const paused = await json(await request(route, 'PUT', {revision:3,delivery:{...delivery,enabled:false}}));
  assert.equal(paused.settings.delivery.enabled, false, 'The admin can pause even if a recipient was revoked');
  database.prepare("update users set status='active' where id='lead'").run();
  const stockOnly = {...report, brands:['Lenovo','Dell'], columns:['lastCount','categoryTotals']};
  const restricted = await json(await request(route, 'PUT', {revision:4,report:stockOnly}));
  assert.ok(restricted.options.recipients.some(row => row.email === 'auditor@example.test'));

  if (process.env.PLAYWRIGHT_CHANNEL) {
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, headless: true });
    const context = await browser.newContext();
    await context.addCookies([{ name:'asset_session', value:cookie.slice(cookie.indexOf('=') + 1), url:origin }]);
    const page = await context.newPage();
    const runtimeErrors = [];
    page.on('pageerror', error => runtimeErrors.push(error.message));
    await mkdir(evidence, {recursive:true});
    for (const [url, title, readyButton, filename] of [
      ['/admin/settings','Inventory report email','Save email settings','settings'],
      ['/reports/scheduled','Scheduled inventory report','Preview Excel layout','reports'],
    ]) {
      await page.goto(origin + url, {timeout:90000});
      const section = page.getByRole('region', {name:title,exact:true});
      await section.getByRole('button', {name:readyButton,exact:true}).waitFor();
      for (const theme of ['dark','light']) for (const [width,height] of [[375,812],[768,1024],[1440,900]]) {
        await page.setViewportSize({width,height});
        await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
        await section.screenshot({path:path.join(evidence, filename+'-'+theme+'-'+width+'.png')});
      }
    }
    const summary = page.getByRole('region', {name:'Delivery summary'});
    const schedule = summary.getByRole('switch', {name:'Scheduled delivery'});
    assert.equal(await schedule.isChecked(), false);
    await summary.getByLabel('Recipient email').fill(admin);
    await page.route('**' + route, intercept => intercept.fulfill({status:502, json:{error:'Gateway failure'}}), {times:1});
    await summary.getByRole('button', {name:'Send now'}).click();
    await summary.getByText(/Check the sending mailbox before resending/).waitFor();
    assert.equal(messages.length, 1);
    await summary.getByRole('button', {name:'Send now'}).click();
    await summary.getByText('Report sent to ' + admin + '.').waitFor();
    assert.equal(messages.length, 2);
    assert.equal(await schedule.isChecked(), false);
    await schedule.click();
    await summary.getByText('Scheduled', {exact:true}).waitFor();
    assert.equal(await schedule.isChecked(), true);
    await schedule.click();
    await summary.getByText('Paused', {exact:true}).waitFor();
    assert.equal(await schedule.isChecked(), false);
    const form = page.getByRole('region', {name:'Scheduled inventory report',exact:true});
    await form.getByRole('button', {name:'Email & schedule',exact:true}).click();
    await page.getByRole('button', {name:'Save email settings',exact:true}).waitFor();
    const editor = page.getByRole('group', {name:'Email settings',exact:true});
    await editor.getByLabel('Recipient email').fill('AUDITOR@example.test');
    await editor.getByRole('button', {name:'Add email'}).click();
    await editor.getByRole('button', {name:'Remove auditor@example.test'}).click();
    await page.getByRole('button', {name:'Report contents',exact:true}).click();
    await form.getByRole('button', {name:'Email & schedule',exact:true}).click();
    await editor.getByRole('button', {name:'Remove lead@example.test'}).click();
    await editor.getByRole('button', {name:'Remove ' + admin}).click();
    await page.getByRole('button', {name:'Report contents',exact:true}).click();
    await schedule.click();
    await editor.getByRole('switch').waitFor();
    assert.equal(await editor.getByRole('switch').isChecked(), true);
    assert.equal(await editor.getByRole('button', {name:/^Remove /}).count(), 0);
    assert.equal((await json(await request(route))).settings.delivery.enabled, false);
    await editor.getByRole('switch').uncheck();
    await editor.getByRole('button', {name:'Save email settings'}).click();
    await page.getByText('Email settings saved.', {exact:true}).waitFor();
    await page.getByRole('button', {name:'Report contents',exact:true}).click();
    await schedule.click();
    await editor.getByLabel('Recipient email').waitFor();
    assert.equal(await editor.getByLabel('Recipient email').evaluate(input => input === document.activeElement), true);
    await editor.getByLabel('Recipient email').fill(admin);
    await editor.getByRole('button', {name:'Add email'}).click();
    await editor.getByRole('button', {name:'Save email settings'}).click();
    await summary.getByText('Scheduled', {exact:true}).waitFor();
    await page.getByRole('button', {name:'Report contents',exact:true}).click();
    await schedule.click();
    await summary.getByText('Paused', {exact:true}).waitFor();
    assert.equal(await schedule.isChecked(), false);
    const models = form.getByRole('group', {name:'Lenovo models',exact:true});
    const dellModels = form.getByRole('group', {name:'Dell models',exact:true});
    const thinkPad = models.getByRole('checkbox', {name:'ThinkPad example',exact:true});
    const dell = dellModels.getByRole('checkbox', {name:'Dell example',exact:true});
    await thinkPad.waitFor({state:'visible'});
    await dell.waitFor({state:'visible'});
    assert.ok(await thinkPad.isChecked() && await dell.isChecked(), 'Both saved brands show their models by default');
    const lenovoSummary = form.locator('summary').filter({hasText:/^Lenovo\b/});
    await lenovoSummary.press('Enter');
    await thinkPad.waitFor({state:'hidden'});
    await lenovoSummary.press('Enter');
    await thinkPad.waitFor({state:'visible'});
    await form.getByRole('button', {name:'Clear brands',exact:true}).click();
    assert.equal(await form.getByRole('group', {name:'Models',exact:true}).count(), 0);
    await form.getByRole('button', {name:'Select all brands',exact:true}).click();
    await thinkPad.waitFor({state:'visible'});
    await dell.waitFor({state:'visible'});
    await form.getByRole('checkbox', {name:'Dell',exact:true}).uncheck();
    await form.getByRole('checkbox', {name:'EMEA',exact:true}).check();
    await form.getByRole('checkbox', {name:'Germany',exact:true}).check();
    const lenovo = form.getByRole('checkbox', {name:'Lenovo',exact:true});
    await lenovo.uncheck();
    assert.equal(await models.count(), 0);
    await lenovo.check();
    await thinkPad.waitFor({state:'visible'});
    await models.getByRole('button', {name:'Clear models',exact:true}).click();
    await models.getByRole('checkbox', {name:'ThinkPad example',exact:true}).check();
    assert.equal(await models.getByRole('checkbox', {name:'Second Lenovo example',exact:true}).isChecked(), false);
    await form.getByRole('button', {name:'Save report options',exact:true}).click();
    await form.getByText('Report options saved.', {exact:true}).waitFor();
    await page.reload();
    assert.equal(await models.getByRole('checkbox', {name:'ThinkPad example',exact:true}).isChecked(), true);
    await form.getByRole('button', {name:'Preview Excel layout',exact:true}).click();
    await page.getByRole('heading', {name:'Excel attachment preview',exact:true}).waitFor();
    await page.getByRole('columnheader', {name:'Germany office',exact:true}).waitFor();
    await page.getByRole('cell', {name:'Lenovo ThinkPad example',exact:true}).waitFor();
    assert.equal(await page.getByRole('cell', {name:'Dell example',exact:true}).count(), 0);
    assert.equal(await page.getByRole('cell', {name:'Lenovo Second Lenovo example',exact:true}).count(), 0);
    for (const [width,height] of [[375,812],[768,1024],[1440,900]]) {
      await page.setViewportSize({width,height});
      await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
      await models.locator('..').screenshot({path:path.join(evidence, 'lenovo-models-'+width+'.png')});
    }
    await models.getByRole('button', {name:'Include all models',exact:true}).click();
    await form.getByRole('button', {name:'Preview Excel layout',exact:true}).click();
    await page.getByRole('cell', {name:'Lenovo Second Lenovo example',exact:true}).waitFor();
    assert.deepEqual(runtimeErrors, []);
  }
  database.prepare("update users set role='read_only' where id=?").run(actor.id);
  await json(await request(route), 403);
  await json(await request(route, 'PUT', {revision:3, report}), 403);
  await json(await request(route, 'POST', {report, format:'excel'}), 403);
  await json(await request(route, 'POST', manual), 403);
  console.log('PASS: scheduling, filtered cross-location Excel and preview, tenant isolation, permissions, offline delivery and browser screens.');
} finally {
  relay.close();
  await browser?.close();
  database?.close();
  if (server.exitCode === null && process.platform === 'win32') {
    await new Promise(resolve => spawn('taskkill', ['/PID', String(server.pid), '/T', '/F'], {stdio:'ignore'}).once('exit', resolve));
  } else if (server.exitCode === null) {
    server.kill('SIGTERM');
    await new Promise(resolve => server.once('exit', resolve));
  }
}
