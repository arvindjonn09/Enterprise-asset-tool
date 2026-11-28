import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import Database from 'better-sqlite3';
import { readSheet } from 'read-excel-file/node';
import { chromium } from 'playwright';

// All business fixtures are confined to this new disposable database and loopback server.
const work = await mkdtemp(path.join(tmpdir(), 'location-asset-types-'));
const probe = createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--webpack', '-p', String(port), '-H', '127.0.0.1'], {
  cwd: process.cwd(), env: { ...process.env, ASSETS_TEST_DIST_DIR: '.next-' + path.basename(work), ASSETS_DB_PATH: path.join(work, 'assets.sqlite'),
    AUTH_SECRET: 'location-types-isolated-secret-at-least-32', ASSETS_ADMIN_EMAIL: 'location-types@example.test', ASSETS_ADMIN_PASSWORD: 'Location-Types-7!',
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
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'location-types@example.test', password: 'Location-Types-7!' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = url => fetch(origin + url, { headers: { cookie } });
  assert.equal((await get('/api/assets')).status, 200);
  database = new Database(path.join(work, 'assets.sqlite'));
  const user = database.prepare("select id,company_id from users where email='location-types@example.test'").get();
  const now = new Date().toISOString();
  for (const [location, region, country, area] of [['Sydney', 'APAC', 'Australia', 'NSW'], ['Melbourne', 'APAC', 'Australia', 'VIC'], ['London', 'EMEA', 'United Kingdom', 'England']]) {
    database.prepare("insert into company_reference_items(id,company_id,type,name,created_by,created_at) values(?,?,'location',?,?,?)").run('ref-' + location, user.company_id, location, user.id, now);
    database.prepare('insert into company_location_hierarchy(company_id,location,region,country,area) values(?,?,?,?,?)').run(user.company_id, location, region, country, area);
  }
  const fixtures = [['Laptop', 'Assigned', 'Sydney'], [' laptop ', 'Available', 'Sydney'], ['Monitor', 'Available', 'Melbourne'], ['Desktop', 'In Repair', 'Sydney'], ['Dock', 'Available', 'Sydney'], ['Printer', 'Available', 'Melbourne'], ['Printer', 'Available', 'London']];
  for (const [index, [type, status, location]] of fixtures.entries()) database.prepare('insert into assets(id,company_id,name,type,status,location,health,created_by,created_at,updated_at) values(?,?,?,?,?,?,?,?,?,?)').run('asset-' + index, user.company_id, 'QA-LOC-' + index, type, status === 'Assigned' ? 'Available' : status, location, 'Good', user.id, now, now);
  for (const [index, location] of ['Sydney', 'Melbourne'].entries()) {
    database.prepare("insert into asset_employees(id,company_id,employee_id,employment_type,full_name,status,location,created_by,updated_by,created_at,updated_at) values(?,?,?,'Full-time',?,'Active',?,?,?,?,?)").run('person-' + index, user.company_id, 'QA-P-' + index, 'QA person ' + index, location, user.id, user.id, now, now);
    database.prepare("insert into asset_allocations(id,company_id,employee_id,asset_id,assigned_at,condition_at_assignment,assigned_by,created_at,updated_at) values(?,?,?,?,?,'Good',?,?,?)").run('allocation-' + index, user.company_id, 'person-' + index, 'asset-' + (index ? 2 : 0), now.slice(0, 10), user.id, now, now);
  }
  database.prepare("insert into asset_employees(id,company_id,employee_id,employment_type,full_name,status,location,created_by,updated_by,created_at,updated_at) values(?,?,?,'Full-time',?,'Active',?,?,?,?,?)").run('person-emea', user.company_id, 'QA-P-EMEA', 'QA person EMEA', 'London', user.id, user.id, now, now);
  database.prepare("update assets set status='Assigned' where id='asset-0'").run();
  database.prepare('insert into companies(id,name,slug,status,created_at,updated_at) values(?,?,?,?,?,?)').run('foreign-company', 'QA other company', 'qa-location-other', 'active', now, now);
  database.prepare('insert into assets(id,company_id,name,type,status,created_at,updated_at) values(?,?,?,?,?,?,?)').run('foreign-asset', 'foreign-company', 'QA-FOREIGN', 'ForeignOnly', 'Available', now, now);
  const workbook = async query => { const response = await get('/api/assets?format=overview-xlsx&' + query); assert.equal(response.status, 200, query); return readSheet(Buffer.from(await response.arrayBuffer())); };
  const total = (rows, column) => rows.slice(1).reduce((sum, row) => sum + Number(row[rows[0].indexOf(column)]), 0);
  const all = await workbook('type=assets'); assert.equal(total(all, 'Total assets'), 7); assert.ok(!all[0].includes('Asset type'));
  const laptops = await workbook('type=assets&assetType=%20LAPTOP%20'); assert.equal(total(laptops, 'Total assets'), 2); assert.equal(laptops[0][0], 'Asset type'); assert.ok(laptops.slice(1).every(row => String(row[0]).trim().toLowerCase() === 'laptop'));
  assert.equal(total(await workbook('type=assets&assetType=Laptop&state=VIC'), 'Total assets'), 0);
  assert.equal(total(await workbook('type=assets&assetType=Dock&country=Australia&state=NSW&place=Sydney'), 'Total assets'), 1);
  for (const type of ['DoesNotExist', 'ForeignOnly']) assert.equal((await get('/api/assets?format=overview-xlsx&type=assets&assetType=' + type)).status, 400);
  const users = await workbook('type=users'); assert.equal(total(users, 'Active users'), 3); assert.equal(total(users, 'Devices assigned'), 2);
  assert.deepEqual(await workbook('type=users&assetType=DoesNotExist'), users, 'Users ignores asset type');
  const emea = await workbook('type=assets&region=EMEA&assetType=Printer');
  assert.equal(total(emea, 'Total assets'), 1);
  assert.deepEqual(emea.slice(1).map(row => row[emea[0].indexOf('Country')]), ['United Kingdom']);
  assert.equal(total(await workbook('type=users&region=APAC'), 'Active users'), 2);
  assert.equal(total(await workbook('type=users&region=EMEA'), 'Active users'), 1);
  assert.equal(total(await workbook('type=assets&region=EMEA&country=Australia'), 'Total assets'), 0);
  console.log('PASS: company-scoped real asset types, all/filtered/scoped Excel totals and headers, invalid types400, Users unchanged.');

  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    const context = await browser.newContext(); const separator = cookie.indexOf('='); await context.addCookies([{ name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: origin }]);
    const page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/overview');
    const panel = page.locator('.eo-section').filter({ has: page.getByRole('heading', { name: 'Assets and users by location', exact: true }) });
    const assetType = panel.getByRole('combobox', { name: 'Asset type', exact: true }); await assetType.waitFor();
    assert.deepEqual(await panel.locator('.eo-location-filters > label > span').allTextContents(), ['Region', 'Country', 'State', 'Place', 'Type', 'Asset type']);
    const region = panel.getByRole('combobox', { name: 'Region', exact: true });
    const country = panel.getByRole('combobox', { name: 'Country', exact: true });
    const state = panel.getByRole('combobox', { name: 'State', exact: true });
    const place = panel.getByRole('combobox', { name: 'Place', exact: true });
    assert.deepEqual((await assetType.locator('option').allTextContents()).map(value => value.trim().toLowerCase()).sort(), ['All asset types', 'Laptop', 'Monitor', 'Desktop', 'Dock', 'Printer'].map(value => value.toLowerCase()).sort());
    const waitCount = count => page.waitForFunction(expected => [...document.querySelectorAll('.eo-location-table tbody tr')].reduce((sum, row) => sum + Number(row.children[3]?.textContent), 0) === expected, count);
    await waitCount(7);
    await region.selectOption('EMEA'); await waitCount(1);
    assert.deepEqual(await country.locator('option').allTextContents(), ['All countries', 'United Kingdom']);
    await country.selectOption('United Kingdom');
    assert.deepEqual(await state.locator('option').allTextContents(), ['All states', 'England']);
    await state.selectOption('England');
    assert.deepEqual(await place.locator('option').allTextContents(), ['All places', 'London']);
    await place.selectOption('London');
    assert.equal(new URL(await panel.getByRole('link', { name: 'Download filtered Excel' }).getAttribute('href'), origin).searchParams.get('region'), 'EMEA');
    await region.selectOption('APAC'); await waitCount(6);
    assert.deepEqual(await country.locator('option').allTextContents(), ['All countries', 'Australia']);
    for (const selector of [country, state, place]) assert.equal(await selector.inputValue(), '');
    await assetType.selectOption({ label: (await assetType.locator('option').allTextContents()).find(value => value.trim().toLowerCase() === 'laptop') }); await waitCount(2);
    assert.equal(new URL(await panel.getByRole('link', { name: 'Download filtered Excel' }).getAttribute('href'), origin).searchParams.get('assetType').trim().toLowerCase(), 'laptop');
    await panel.getByRole('combobox', { name: 'Country', exact: true }).selectOption('Australia');
    await panel.getByRole('combobox', { name: 'State', exact: true }).selectOption('VIC'); await waitCount(0);
    await panel.getByRole('button', { name: 'Reset filters', exact: true }).click(); await waitCount(7); assert.equal(await assetType.inputValue(), '');
    assert.equal(await region.inputValue(), '');
    await region.selectOption('EMEA'); await assetType.selectOption('Printer'); await waitCount(1);
    const evidence = path.resolve('.agent-evidence/screenshots/section-four-region-filter-20261128'); await mkdir(evidence, { recursive: true });
    for (const theme of ['dark', 'light']) for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await panel.evaluate(element => element.scrollIntoView({ block: 'start' })); await panel.screenshot({ path: path.join(evidence, `asset-types-${theme}-${width}.png`) });
    }
    await panel.getByRole('combobox', { name: 'Show assets or users' }).selectOption('users'); await waitCount(1); assert.equal(await assetType.count(), 0);
    assert.equal(await region.inputValue(), 'EMEA');
    assert.deepEqual(await panel.locator('.eo-location-filters > label > span').allTextContents(), ['Region', 'Country', 'State', 'Place', 'Type']);
    assert.equal(new URL(await panel.getByRole('link', { name: 'Download filtered Excel' }).getAttribute('href'), origin).searchParams.get('assetType'), '');
    await panel.getByRole('combobox', { name: 'Show assets or users' }).selectOption('assets'); await waitCount(1); assert.equal(await assetType.inputValue(), '');
    assert.deepEqual(errors, [], 'No browser runtime errors');
    console.log('PASS: UI actual-type options, scoped counts, reset, Users switch, downloads and six responsive/theme screenshots.');
  } finally { await browser.close(); }
  database.prepare("update users set role='engineer' where id=?").run(user.id);
  assert.equal((await get('/api/assets')).status, 200); assert.equal((await get('/api/assets?format=overview-xlsx&type=assets&assetType=Printer')).status, 403, 'Export permission remains enforced');
  console.log('PASS: export role restriction unchanged.');
} finally {
  database?.close();
  if (process.platform === 'win32') await new Promise(resolve => spawn('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' }).once('exit', resolve));
  else { server.kill('SIGTERM'); if (server.exitCode === null) await new Promise(resolve => server.once('exit', resolve)); }
}
