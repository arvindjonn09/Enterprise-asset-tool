import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import Database from 'better-sqlite3';
import { chromium } from 'playwright';

// Fixtures are restricted to this newly created database and loopback app.
const work = await mkdtemp(path.join(tmpdir(), 'asset-register-employee-'));
const probe = createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--webpack', '-p', String(port), '-H', '127.0.0.1'], {
  cwd: process.cwd(), env: { ...process.env, ASSETS_TEST_DIST_DIR: '.next-' + path.basename(work), ASSETS_DB_PATH: path.join(work, 'assets.sqlite'),
    AUTH_SECRET: 'asset-employee-isolated-secret-at-least-32', ASSETS_ADMIN_EMAIL: 'employee-column@example.test', ASSETS_ADMIN_PASSWORD: 'Employee-Column-7!',
    NEXT_PUBLIC_APP_URL: origin, SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' }, stdio: ['ignore', 'ignore', 'inherit'],
});
let database;
let startupError; server.on('error', error => { startupError = error; });
try {
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (startupError) throw startupError;
    if (server.exitCode !== null) throw Error(`Isolated server exited: ${server.exitCode}`);
    try { if ((await fetch(origin + '/login', { signal: AbortSignal.timeout(2000) })).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(ready, 'Isolated server starts');
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'employee-column@example.test', password: 'Employee-Column-7!' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = url => fetch(origin + url, { headers: { cookie } });
  assert.equal((await get('/api/assets')).status, 200);
  database = new Database(path.join(work, 'assets.sqlite'));
  const user = database.prepare("select id,company_id from users where email='employee-column@example.test'").get();
  const now = new Date().toISOString();
  for (const [id, name] of [['current', 'Alex Morgan'], ['former', 'Priya Singh'], ['long', 'Christopher Alexander Montgomery']]) database.prepare("insert into asset_employees(id,company_id,employee_id,employment_type,full_name,status,created_by,updated_by,created_at,updated_at) values(?,?,?,'Full-time',?,'Active',?,?,?,?)").run(id, user.company_id, 'QA-P-' + id, name, user.id, user.id, now, now);
  for (const id of ['current', 'free', 'returned', 'long']) database.prepare("insert into assets(id,company_id,name,type,status,serial_number,asset_owner,health,created_by,created_at,updated_at) values(?,?,?,'Laptop','Available',?,?,'Good',?,?,?)").run('asset-' + id, user.company_id, 'QA-' + id.toUpperCase(), 'SERIAL-' + id.toUpperCase() + '-ONLY', 'QA Business Owner', user.id, now, now);
  database.prepare("update assets set type='Desktop', place='Office' where id='asset-free'").run();
  const allocation = (id, asset, employee, assigned, returned = null) => database.prepare("insert into asset_allocations(id,company_id,employee_id,asset_id,assigned_at,condition_at_assignment,assigned_by,returned_at,condition_at_return,created_at,updated_at) values(?,?,?,?,?,'Good',?,?,'Good',?,?)").run(id, user.company_id, employee, 'asset-' + asset, assigned, user.id, returned, now, now);
  allocation('history-current', 'current', 'former', '2026-10-01', '2026-10-05');
  allocation('active-current', 'current', 'current', '2026-11-01');
  allocation('history-returned', 'returned', 'former', '2026-10-01', '2026-10-05');
  allocation('active-long', 'long', 'long', '2026-11-01');
  database.prepare("update assets set status='Assigned' where id in ('asset-current','asset-long')").run();
  database.prepare('insert into companies(id,name,slug,status,created_at,updated_at) values(?,?,?,?,?,?)').run('foreign-company', 'QA other company', 'qa-employee-column-other', 'active', now, now);
  database.prepare("insert into assets(id,company_id,name,type,status,created_at,updated_at) values('foreign-asset','foreign-company','QA-FOREIGN','Laptop','Available',?,?)").run(now, now);
  database.prepare("update asset_employees set manager_employee_id='former' where id='current'").run();
  database.prepare("update asset_employees set work_email='manager@example.test' where id='former'").run();
  database.prepare("update assets set purchase_price_minor=0 where id='asset-free'").run();
  database.prepare("update assets set purchase_price_minor=1200 where id='asset-long'").run();
  const spending = await (await get('/api/reports/vendor-spend?currency=AUD')).json();
  assert.equal(spending.data[0].averagePurchasePriceMinor, 600);
  const post = body => fetch(origin + '/api/assets', {
    method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const incompatible = await post({ action: 'saveAsset', assetType: 'Laptop', brand: 'Dell', model: 'UltraSharp U2723QE',
    serialNumber: 'QA-MISMATCH', location: 'Warehouse', condition: 'Good', status: 'Available' });
  assert.equal(incompatible.status, 400);
  assert.match((await incompatible.json()).error, /compatible with the selected asset type/);
  const data = await (await get('/api/assets')).json();
  assert.equal(data.assets.find(asset => asset.id === 'asset-free').purchasePriceMinor, '0');
  assert.equal(data.assets.find(asset => asset.id === 'asset-current').purchasePriceMinor, null);
  assert.equal(data.assets.length, 4); assert.equal(data.allocations.length, 4);
  assert.ok(data.assets.every(asset => asset.assetOwner === 'QA Business Owner'), 'Ownership API data remains unchanged');
  assert.equal(data.assets.find(asset => asset.id === 'asset-free').place, 'Office');
  const csv = await (await get('/api/assets?format=csv')).text(); assert.ok(csv.includes('Asset Owner') && csv.includes('QA Business Owner'), 'Ownership export remains unchanged');

  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    const context = await browser.newContext(); const separator = cookie.indexOf('='); await context.addCookies([{ name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: origin }]);
    const page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin + '/assets');
    const employeeHeader = page.getByRole('columnheader', { name: 'Employee', exact: true }); await employeeHeader.waitFor();
    assert.equal(await page.getByRole('columnheader', { name: 'Asset Owner', exact: true }).count(), 0);
    const table = employeeHeader.locator('xpath=ancestor::table');
    const headers = await table.getByRole('columnheader').allTextContents();
    const column = headers.indexOf('Employee');
    assert.equal(headers.includes('Place'), false);
    assert.equal(headers[column + 1], 'Storage');
    assert.equal((await table.locator('tbody td').allTextContents()).includes('Office'), false);
    const check = async (tag, name) => assert.equal((await table.locator('tbody tr').filter({ has: page.getByRole('link', { name: new RegExp(tag) }) }).locator('td').nth(column).textContent()).trim(), name, tag);
    await check('QA-CURRENT', 'Alex Morgan'); await check('QA-LONG', 'Christopher Alexander Montgomery');
    await check('QA-FREE', 'Unassigned'); await check('QA-RETURNED', 'Unassigned');
    assert.ok(!(await table.textContent()).includes('Priya Singh')); assert.ok(!(await table.textContent()).includes('QA Business Owner')); assert.ok(!(await table.textContent()).includes('QA-FOREIGN'));
    const search = page.getByRole('textbox', { name: 'Search assets', exact: true });
    await search.fill('SERIAL-CURRENT-ONLY'); await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1); await check('QA-CURRENT', 'Alex Morgan');
    await search.fill(''); await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 4);
    const evidence = path.resolve('.agent-evidence/screenshots/asset-register'); await mkdir(evidence, { recursive: true });
    for (const theme of ['dark', 'light']) for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await employeeHeader.scrollIntoViewIfNeeded(); await table.locator('..').screenshot({ path: path.join(evidence, `employee-table-${theme}-${width}.png`) });
    }
    const dialog = page.getByRole('dialog');
    await page.getByRole('button', { name: 'Add asset', exact: true }).first().click();
    await dialog.locator('[name=assetType]').selectOption('Monitor');
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await dialog.getByRole('alert').filter({ hasText: /serial number/i }).waitFor();
    await dialog.locator('[name=serialNumber]').fill('QA-CORRECTED');
    assert.equal(await dialog.getByRole('alert').filter({ hasText: /serial number/i }).count(), 0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.goto(origin + '/allocations');
    for (const [action, field, value, condition] of [
      ['Assign asset', 'assetId', 'asset-free', 'conditionAtAssignment'],
      ['Return asset', 'allocationId', 'active-current', 'conditionAtReturn'],
    ]) {
      await page.getByRole('button', { name: action, exact: true }).first().click();
      await dialog.locator(`select[name="${field}"]`).selectOption(value);
      const select = dialog.locator(`select[name="${condition}"]`);
      assert.equal(await select.inputValue(), 'Good');
      await select.selectOption('Fair');
      const confirm = dialog.getByRole('checkbox', { name: 'Confirm condition change' });
      assert.equal(await confirm.evaluate(input => input.checkValidity()), false);
      await confirm.check();
      await select.selectOption('Good');
      assert.equal(await confirm.count(), 0);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
    }
    await page.goto(origin + '/employees');
    await page.getByRole('row').filter({ hasText: 'Alex Morgan' }).getByRole('button', { name: 'Offboard' }).click();
    await dialog.locator('[name=ticketNumber]').fill('QA-OFF');
    await dialog.locator('[name=requestedBy]').selectOption('Employee');
    await dialog.locator('[name=endDate]').fill('2027-01-31');
    const saved = page.waitForResponse(res => res.url() === origin + '/api/assets' && res.request().method() === 'POST');
    await dialog.getByRole('button', { name: /Start Offboarding/ }).click();
    const result = await saved;
    assert.ok(result.ok(), await result.text());
    assert.equal(database.prepare("select status from asset_employees where id='current'").pluck().get(), 'Offboarding');
    console.log('PASS: offboarding, condition defaults and confirmation, missing and zero costs.');
    await page.goto(origin + '/assets');
    await employeeHeader.waitFor();
    database.prepare("update users set role='read_only' where id=?").run(user.id);
    await page.reload(); await employeeHeader.waitFor(); await check('QA-CURRENT', 'Alex Morgan');
    assert.equal(await table.getByRole('button', { name: 'Edit', exact: true }).count(), 0, 'Read-only role remains unable to edit');
    assert.equal((await get('/api/assets?format=csv')).status, 403, 'Export permission remains enforced');
    assert.deepEqual(errors, [], 'No browser runtime errors');
    console.log('PASS: employee labels, serial search, Place omitted from mixed-device table, ownership unchanged, company scope/read-only permissions and six responsive/theme screenshots.');
  } finally { await browser.close(); }
} finally {
  database?.close();
  if (process.platform === 'win32') await new Promise(resolve => spawn('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' }).once('exit', resolve));
  else { server.kill('SIGTERM'); if (server.exitCode === null) await new Promise(resolve => server.once('exit', resolve)); }
}
