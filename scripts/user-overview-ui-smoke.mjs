// All records are created only in a fresh temporary database; no live app or integration is used.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { chromium } from 'playwright';

const work = await mkdtemp(path.join(tmpdir(), 'overview-user-'));
const databasePath = path.join(work, 'assets.sqlite');
const distDir = `.next-user-overview-${path.basename(work)}`;
const port = 48000 + Math.floor(Math.random() * 800);
const origin = `http://127.0.0.1:${port}`;
const evidence = path.resolve('.agent-evidence/screenshots/overview-user-mode', path.basename(work));
const generated = await Promise.all(['tsconfig.json', 'next-env.d.ts'].map(async file => [file, await readFile(file, 'utf8')]));
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
  env: { ...process.env, ASSETS_DB_PATH: databasePath, ASSETS_TEST_DIST_DIR: distDir, AUTH_SECRET: 'isolated-overview-user-secret-32-characters', ASSETS_ADMIN_EMAIL: 'overview@example.test', ASSETS_ADMIN_PASSWORD: 'Overview-Testing-7!', MICROSOFT_REQUIRE_SSO: 'false', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '', ONBOARDING_MAIL_ENABLED: 'false', OFFBOARDING_MAIL_ENABLED: 'false', ASSETS_HTTP_ORIGINS: origin },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let serverErrors = '';
server.stderr.on('data', chunk => { serverErrors = (serverErrors + chunk).slice(-8000); });
let browser, db;
try {
  let ready = false;
  for (let attempt = 0; attempt < 150; attempt++) {
    try { if ((await fetch(origin + '/login')).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  assert.ok(ready, `Isolated server starts: ${serverErrors}`);
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'overview@example.test', password: 'Overview-Testing-7!' }) });
  assert.equal(login.status, 200, await login.clone().text());
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async query => {
    const response = await fetch(origin + '/api/overview/users/priorities?' + query, { headers: { cookie } });
    assert.equal(response.status, 200, await response.clone().text());
    assert.match(response.headers.get('cache-control'), /no-store/);
    return response.json();
  };
  assert.equal((await fetch(origin + '/api/overview/users/priorities')).status, 401);
  await api('period=week');
  db = new Database(databasePath);
  const company = db.prepare('select id from companies').pluck().get();
  const actor = db.prepare('select id from users').pluck().get();
  db.prepare("update companies set timezone='Australia/Sydney' where id=?").run(company);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const today = ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
  const date = offset => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
  const now = new Date().toISOString();
  for (const [location, country, area] of [['Sydney', 'Australia', 'NSW'], ['Chennai', 'India', 'Tamil Nadu']]) {
    db.prepare("insert into company_reference_items(id,company_id,type,name,created_at) values (?,?,'location',?,?)").run(location, company, location, now);
    db.prepare('insert into company_location_hierarchy(company_id,location,region,country,area) values (?,?,?,?,?)').run(company, location, 'APAC', country, area);
  }
  db.prepare("update company_location_hierarchy set region=' apac ' where company_id=? and location='Sydney'").run(company);
  db.prepare("insert into asset_employees(id,company_id,employee_id,employment_type,full_name,location,status,created_by,updated_by,created_at,updated_at) values ('person',?,'EMP-1','Full-time','Isolated employee','Sydney','Active',?,?,?,?)").run(company, actor, actor, now, now);
  const addPerson = db.prepare('insert into asset_employees(id,company_id,employee_id,employment_type,full_name,location,status,corp_country,corp_state,created_by,updated_by,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  for (const [id, type, location, status, country, area] of [
    ['india-person', 'Full-time', 'Chennai', 'Active', '', ''],
    ['contractor', 'Contractor', 'Sydney', 'Active', '', ''],
    ['nz-person', 'Contractor', 'Sydney', 'Active', 'New Zealand', 'Auckland'],
    ['us-person', 'Full-time', 'Sydney', 'Active', 'United States', ''],
    ['inactive-person', 'Full-time', 'Sydney', 'Inactive', '', ''],
    ['temporary-person', 'Temporary employee', 'Sydney', 'Active', '', ''],
  ]) addPerson.run(id, company, id, type, 'Isolated employee', location, status, country, area, actor, actor, now, now);
  db.prepare("insert into assets(id,company_id,name,type,status,location,health,created_by,updated_by,created_at,updated_at) values ('asset',?,'ISOLATED-1','Laptop','Available','Sydney','Good',?,?,?,?)").run(company, actor, actor, now, now);
  db.prepare("insert into asset_allocations(id,company_id,employee_id,asset_id,assigned_at,condition_at_assignment,assigned_by,created_at,updated_at) values ('allocation',?,'person','asset',?,'Good',?,?,?)").run(company, now, actor, now, now);
  const on = db.prepare('insert into asset_onboardings(id,company_id,ticket_number,employee_id,joining_date,location,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)');
  on.run('on-due', company, 'ON-1', null, date(0), 'Sydney', 'received', now, now);
  on.run('on-assigned', company, 'ON-2', 'person', date(4), 'Sydney', 'asset_assigned', now, now);
  on.run('on-india', company, 'ON-3', null, date(7), 'Chennai', 'received', now, now);
  on.run('on-done', company, 'ON-4', null, date(0), 'Sydney', 'completed', now, now);
  on.run('on-transferred', company, 'ON-5', null, date(-22), 'Sydney', 'transferred', now, now);
  const off = db.prepare('insert into asset_offboardings(id,company_id,ticket_number,employee_id,data,end_date,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)');
  off.run('off-old', company, 'OFF-1', 'person', JSON.stringify({ location: 'Sydney' }), date(-22), 'holding', now, now);
  off.run('off-due', company, 'OFF-2', 'person', JSON.stringify({ location: 'Sydney' }), date(1), 'received', now, now);
  off.run('off-done', company, 'OFF-3', 'person', JSON.stringify({ location: 'Sydney' }), date(-30), 'completed', now, now);
  db.prepare("insert into companies(id,name,slug,status,created_at,updated_at,timezone) values ('foreign','Isolated second organisation','isolated-second','active',?,?,'UTC')").run(now, now);
  addPerson.run('foreign-person', 'foreign', 'FOREIGN-1', 'Full-time', 'Isolated foreign employee', 'Sydney', 'Active', '', '', actor, actor, now, now);
  on.run('foreign-on', 'foreign', 'ON-X', null, date(0), 'Sydney', 'received', now, now);
  const week = await api('region=APAC&period=week&companyId=foreign');
  assert.equal(Object.hasOwn(week.rows[0].byRegion.Australia, 'blocked'), false, 'Removed metric is not returned by the API');
  assert.equal((await fetch(origin + '/api/overview/users/priorities?priority=blocked&work=onboarding', { headers: { cookie } })).status, 400);
  assert.deepEqual(week.regions, ['Australia', 'India']);
  assert.deepEqual(week.rows[0].byRegion.Australia, { due: 2, overdue: 0 });
  assert.deepEqual(week.rows[0].byRegion.India, { due: 1, overdue: 0 });
  assert.deepEqual(week.rows[1].byRegion.Australia, { due: 1, overdue: 1 });
  const day = await api('region=APAC&period=day');
  assert.deepEqual(day.rows[1].byRegion.Australia, { due: 1, overdue: 1 });
  assert.equal((await api('period=constructor')).period, 'week');
  assert.deepEqual((await api('region=APAC&country=India')).regions, ['India']);
  assert.deepEqual((await api('region=APAC&country=Missing')).regions, []);
  const allRegions = await api('region=');
  assert.deepEqual(allRegions.regions, ['APAC', 'EMEA', 'N-America', 'L-America']);
  assert.deepEqual(allRegions.rows[0].byRegion.EMEA, { due: 0, overdue: 0 });
  assert.deepEqual(allRegions.rows[0].byRegion.APAC, { due: 3, overdue: 0 }, 'Canonical regions retain counts from case/space variants');
  assert.deepEqual((await api('priority=due&work=onboarding&period=week&companyId=foreign')).matchingIds.sort(), ['on-assigned', 'on-due', 'on-india']);
  assert.deepEqual((await api('priority=overdue&work=offboarding&period=day&region=APAC&column=Australia')).matchingIds, ['off-old']);
  for (const query of ['priority=unknown&work=onboarding', 'priority=due&work=unknown']) {
    assert.equal((await fetch(origin + '/api/overview/users/priorities?' + query, { headers: { cookie } })).status, 400);
  }
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: origin }]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mkdir(evidence, {recursive:true});
  await page.goto(origin+'/overview?region=&country=&area=&site=');
  const locations=page.getByRole('group',{name:'Location report filters'});
  await locations.waitFor();
  await page.locator('.eo-world').getByRole('button',{name:/Australia/}).waitFor();
  await page.locator('#eo-section-laptops').waitFor();
  await page.waitForFunction(()=>!document.querySelector('.eo-priorities')?.textContent.includes('…'));
  await page.evaluate(()=>scrollTo(0,0));
  for(const [width,height] of [[1440,900],[768,1024],[375,812]]){
    await page.setViewportSize({width,height});
    for(const theme of ['light','dark']){
      await page.evaluate(value=>document.documentElement.dataset.theme=value,theme);
      await page.screenshot({path:path.join(evidence,'inventory-'+theme+'-'+width+'.png'),fullPage:true,animations:'disabled'});
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Asset page overflow at '+width);
  }
  await page.setViewportSize({width:1440,height:900});
  await locations.getByRole('combobox',{name:'Country',exact:true}).selectOption('Australia');
  await locations.getByRole('combobox',{name:'Asset type'}).selectOption('Laptop');
  const download=new URL(await page.locator('.eo-location-export').getAttribute('href'),origin);
  assert.equal(download.searchParams.get('country'),'Australia');
  assert.equal(download.searchParams.get('assetType'),'Laptop');
  await locations.getByRole('button',{name:'Reset filters'}).click();
  await page.goto(origin + '/employees');
  await page.goto(origin + '/overview?view=user&region=APAC');
  const table = page.getByRole('table', { name: 'Onboarding and offboarding priorities' });
  await table.locator('tbody tr').first().getByText('2 due', { exact: true }).waitFor();
  assert.equal(await table.getByRole('link', { name: /blocked/ }).count(), 0, 'No blocked links remain in the matrix');
  assert.equal(await page.locator('.eo-section').count(), 3);
  assert.deepEqual(await page.getByRole('group', { name: 'Geographic filters' }).getByRole('combobox', { name: 'Region', exact: true }).locator('option').allTextContents(), ['All regions', 'APAC', 'EMEA', 'N-America', 'L-America', 'Unclassified']);
  assert.ok((await page.getByRole('group', { name: 'Geographic filters' }).getByRole('combobox', { name: 'Country', exact: true }).locator('option').allTextContents()).includes('Australia'), 'Canonical region retains countries from case/space variants');
  const workforce = page.locator('.eo-workforce');
  await workforce.getByRole('heading',{name:'Users by country'}).waitFor();
  assert.ok((await page.getByRole('group',{name:'Geographic filters'}).getByRole('combobox',{name:'Country',exact:true}).locator('option').allTextContents()).includes('New Zealand'));
  await workforce.getByRole('button',{name:/^Australia, 1 full-time, 1 contractors, 1 other, 3 total/}).waitFor();
  await workforce.getByRole('button',{name:/^New Zealand, 0 full-time, 1 contractors/}).press('Enter');
  await workforce.getByText('Auckland',{exact:true}).waitFor();
  await workforce.getByRole('button',{name:/Back/}).click();
  await workforce.getByRole('heading',{name:'Users by country'}).waitFor();
  assert.equal(await workforce.getByText('United States',{exact:true}).count(),0);
  const comparison=page.getByRole('region',{name:'Geographic comparison'});
  await comparison.getByRole('button',{name:'Country',exact:true}).click();
  assert.equal(await comparison.locator('th').first().getAttribute('aria-sort'),'ascending');
  await page.locator('.eo-world').getByRole('button',{name:/New Zealand/}).press('Enter');
  await page.waitForURL(url=>url.searchParams.get('country')==='New Zealand');
  await page.locator('.eo-country-charts').getByRole('button',{name:'All countries',exact:true}).click();
  await page.waitForURL(url=>!url.searchParams.get('country'));
  const assetLayoutBefore = await page.evaluate(() => localStorage.getItem('igt-home-layout'));
  assert.equal(await page.getByRole('button', { name: 'Customise layout', exact: true }).getAttribute('aria-expanded'), 'false');
  assert.equal(await page.getByRole('button', { name: 'Move Top priorities down', exact: true }).isVisible(), true, 'Section 1 move controls are visible by default');
  assert.ok((await page.getByRole('button', { name: 'Drag Workforce overview', exact: true }).locator('svg').boundingBox()).width >= 14, 'Drag handle icon remains visible inside shared button styling');
  await page.getByRole('button', { name: 'Move Workforce overview up', exact: true }).click();
  assert.equal(await page.locator('.eo-section-head h2').first().textContent(), 'Workforce overview');
  await workforce.getByRole('heading',{name:'Users by country'}).waitFor();
  await page.waitForFunction(() => document.activeElement.id === 'eo-user-workforce');
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.eo-section-head h2')?.textContent === 'Workforce overview');
  assert.equal(await page.getByRole('button', { name: 'Customise layout', exact: true }).getAttribute('aria-expanded'), 'false');
  await page.getByRole('button', { name: 'Move Workforce overview down', exact: true }).click();
  await page.getByRole('button', { name: 'Hide Device coverage & access', exact: true }).click();
  assert.equal(await page.locator('.eo-section').count(), 2);
  await page.waitForFunction(() => document.activeElement.textContent === 'Customise layout');
  await page.getByRole('button', { name: 'Customise layout', exact: true }).click();
  await page.getByRole('button', { name: 'Show Device coverage & access', exact: true }).click();
  await page.waitForFunction(() => document.activeElement.id === 'eo-user-access');
  await page.getByRole('region', { name: 'Customise User layout' }).getByRole('button', { name: 'Done', exact: true }).click();
  await page.waitForFunction(() => document.activeElement.textContent === 'Customise layout');
  const grip = page.getByRole('button', { name: 'Drag Device coverage & access', exact: true });
  await grip.scrollIntoViewIfNeeded();
  const gripBox = await grip.boundingBox();
  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(gripBox.x + gripBox.width / 2 + 12, gripBox.y + gripBox.height / 2 + 12, { steps: 8 });
  await page.locator('.eo-section-head').first().scrollIntoViewIfNeeded();
  const dropBox = await page.locator('.eo-section-head').first().boundingBox();
  await page.mouse.move(dropBox.x + dropBox.width / 2, dropBox.y + dropBox.height / 2, { steps: 10 });
  await page.mouse.up();
  assert.equal(await page.locator('.eo-section-head h2').first().textContent(), 'Device coverage & access');
  assert.equal(await page.getByRole('button', { name: 'Customise layout', exact: true }).getAttribute('aria-expanded'), 'false', 'Native drag works without opening layout customisation');
  await page.getByRole('button', { name: 'Customise layout', exact: true }).click();
  await page.getByRole('button', { name: 'Reset User layout', exact: true }).click();
  assert.deepEqual(await page.locator('.eo-section-head h2').allTextContents(), ['Top priorities', 'Workforce overview', 'Device coverage & access']);
  assert.equal(await page.evaluate(() => localStorage.getItem('igt-home-layout')), assetLayoutBefore, 'User changes never overwrite Asset layout');
  await mkdir(evidence, { recursive: true });
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: path.join(evidence, 'workforce-layout-controls.png'), fullPage: true });
  await page.getByRole('region', { name: 'Customise User layout' }).getByRole('button', { name: 'Done', exact: true }).click();
  await page.waitForFunction(() => document.activeElement.textContent === 'Customise layout');
  const greetingBox = await page.getByRole('heading', { level: 1 }).boundingBox();
  const modeBox = await page.getByRole('group', { name: 'Overview mode' }).boundingBox();
  assert.ok(Math.abs(greetingBox.y + greetingBox.height / 2 - modeBox.y - modeBox.height / 2) < 5, 'Desktop mode toggle aligns vertically with the greeting');
  await page.getByRole('group', { name: 'Priority period' }).getByRole('button', { name: 'Day', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.eo-priority-table')?.getAttribute('aria-busy') === 'false');
  assert.match(await table.locator('tbody tr').nth(1).textContent(), /1 overdue/);
  // Delay Week, then supersede it with Month. The abandoned response must never win.
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let intercepted;
  const seen = new Promise(resolve => { intercepted = resolve; });
  await page.route('**/api/overview/users/priorities?*', async route => {
    if (!['day', 'week'].includes(new URL(route.request().url()).searchParams.get('period'))) return route.continue();
    intercepted(); await gate;
    await route.fulfill({ json: { ...week, rows: week.rows.map(row => ({ ...row, byRegion: Object.fromEntries(week.regions.map(region => [region, { due: 999, overdue: 999 }])) })) } }).catch(() => {});
  });
  const height = (await table.boundingBox()).height;
  await page.getByRole('button', { name: 'Week', exact: true }).click(); await seen;
  assert.equal(await table.getAttribute('aria-busy'), 'true');
  assert.equal(await table.evaluate(node => getComputedStyle(node).opacity), '0.5');
  assert.equal((await table.boundingBox()).height, height, 'Loading preserves table height');
  await page.getByRole('button', { name: 'Day', exact: true }).click();
  assert.equal(await table.getAttribute('aria-busy'), 'true', 'Day → pending Week → Day starts a fresh request');
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.eo-priority-table')?.getAttribute('aria-busy') === 'false');
  release(); await page.waitForTimeout(200);
  assert.doesNotMatch(await table.textContent(), /999/);
  await page.unroute('**/api/overview/users/priorities?*');
  const filters = page.getByRole('group', { name: 'Geographic filters' });
  await filters.getByRole('combobox', { name: 'Country', exact: true }).selectOption('India');
  await page.waitForURL(/country=India/);
  await filters.getByRole('combobox', { name: 'State / place', exact: true }).selectOption('Tamil Nadu');
  await page.waitForURL(url => url.searchParams.get('area') === 'Tamil Nadu');
  await filters.getByRole('combobox', { name: 'Site', exact: true }).selectOption('Chennai');
  await page.waitForURL(/site=Chennai/);
  await workforce.getByRole('heading',{name:'Users by state'}).waitFor();
  assert.equal(await workforce.locator('.eo-bars:not(.eo-bars-head) strong').innerText(), '1');
  await page.locator('.eo-header').evaluate(node => node.dataset.mountProbe = 'kept');
  await page.getByRole('group', { name: 'Overview mode' }).getByRole('button', { name: 'Asset', exact: true }).focus();
  await page.keyboard.press('Space');
  await page.waitForURL(url => !url.searchParams.has('view'));
  assert.equal(await filters.getByRole('combobox', { name: 'Country', exact: true }).inputValue(), 'India');
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: path.join(evidence, 'asset-1440.png'), fullPage: true });
  await page.getByRole('group', { name: 'Overview mode' }).getByRole('button', { name: 'User', exact: true }).click();
  await page.waitForURL(/view=user/);
  assert.equal(await page.locator('.eo-header').getAttribute('data-mount-probe'), 'kept', 'Shared header remains mounted');
  await page.reload(); await table.waitFor();
  assert.equal(await filters.getByRole('combobox', { name: 'Country', exact: true }).inputValue(), 'India');
  assert.equal(await filters.getByRole('combobox', { name: 'State / place', exact: true }).inputValue(), 'Tamil Nadu');
  assert.equal(await filters.getByRole('combobox', { name: 'Site', exact: true }).inputValue(), 'Chennai');
  await page.goBack(); assert.equal(new URL(page.url()).pathname, '/employees');
  await page.goto(origin + '/overview?view=user&region=APAC');
  await table.waitFor();
  await page.route('**/api/overview/users/priorities?*', route => route.fulfill({ status: 500, json: { error: 'isolated failure' } }));
  await page.getByRole('button', { name: 'Day', exact: true }).click();
  await page.getByText('Priorities could not be loaded.').waitFor();
  await page.unroute('**/api/overview/users/priorities?*');
  await page.locator('.eo-empty').getByRole('button', { name: 'Refresh', exact: true }).click();
  await table.locator('tbody tr').first().getByText('1 due', { exact: true }).first().waitFor();
  await mkdir(evidence, { recursive: true });
  for (const [width, height] of [[1440, 900], [768, 1024], [375, 812]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
      await page.screenshot({ path: path.join(evidence, `user-${theme}-${width}.png`), fullPage: true });
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `No page overflow at ${width}`);
    if (width === 375) {
      const sizes = await page.getByRole('group', { name: 'Overview mode' }).getByRole('button').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
      assert.ok(Math.abs(sizes[0] - sizes[1]) < 1);
    }
  }
  await page.goto(origin + '/overview?view=user&region=APAC&country=Missing');
  await page.getByText('No due or overdue work in this period.').waitFor();
  await workforce.getByText('No active employees match these filters.').waitFor();
  await page.goto(origin + '/overview?view=user&region=');
  await page.getByRole('columnheader', { name: 'L-America', exact: true }).waitFor();
  assert.deepEqual(await table.locator('thead th').allTextContents(), ['Work', 'All regions', 'APAC', 'EMEA', 'N-America', 'L-America']);
  await page.screenshot({ path: path.join(evidence, 'user-all-regions-375.png'), fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'All-region table scroll stays inside its panel');
  await page.setViewportSize({ width: 1440, height: 900 });
  // Follow real count links into both work lists, including holding and zero results.
  const followPriority = async (work, status, column, expected) => {
    await page.goto(origin + '/overview?view=user&region=APAC');
    const link = page.getByRole('link', { name: new RegExp(`^\\d+ ${status} ${work} requests, ${column}, week$`) });
    await link.waitFor();
    await link.click();
    await page.getByRole('link', { name: 'Clear priority filter' }).waitFor();
    await page.getByText(expected.length ? `${expected.length} matching requests.` : 'No matching requests.', { exact: true }).waitFor();
    const rows = page.locator(work === 'onboarding' ? 'button.onboarding-row' : 'button.offboarding-row');
    assert.equal(await rows.count(), expected.length);
    for (const ticket of expected) assert.equal(await rows.filter({ hasText: ticket }).count(), 1);
    if (status === 'due' || status === 'overdue' && work === 'offboarding') {
      for (const [width, height] of [[1440, 900], [768, 1024], [375, 812]]) {
        await page.setViewportSize({ width, height });
        await page.screenshot({ path: path.join(evidence, `${work}-${status}-${width}.png`), fullPage: true });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await page.reload();
    await page.getByText(expected.length ? `${expected.length} matching requests.` : 'No matching requests.', { exact: true }).waitFor();
  };
  await followPriority('onboarding', 'due', 'APAC', ['ON-1', 'ON-2', 'ON-3']);
  await followPriority('offboarding', 'overdue', 'Australia', ['OFF-1']);
  await followPriority('onboarding', 'overdue', 'India', []);
  await page.goto(origin + '/onboarding?priority=blocked&period=week');
  await page.getByRole('alert').getByText('Priority filter could not be loaded. Refresh to try again.').waitFor();
  assert.equal(await page.locator('button.onboarding-row').count(), 0, 'Removed filter never falls back to unfiltered employees');
  await page.getByRole('link', { name: 'Clear priority filter' }).click();
  await page.getByRole('button', { name: /^Open onboarding/ }).waitFor();
  await page.goto(origin + '/overview?view=user&region=');
  await workforce.getByRole('button',{name:/^N-America, 1 full-time/}).click();
  await workforce.getByText('United States',{exact:true}).waitFor();
  await workforce.getByRole('button',{name:'Worldwide'}).click();
  await workforce.getByRole('button',{name:/^APAC, 2 full-time, 2 contractors, 1 other/}).click();
  await workforce.getByRole('heading',{name:'Users by country'}).waitFor();
  assert.ok((await page.getByRole('heading', { level: 1 }).boundingBox()).height < 40, 'All-regions controls leave room for a single-line greeting on desktop');
  await page.screenshot({ path: path.join(evidence, 'user-all-regions-1440.png'), fullPage: true });
  for (const [width, height] of [[1440, 900], [768, 1024], [375, 812]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Workforce drill-down stays contained at ${width}`);
    await page.screenshot({ path: path.join(evidence, `workforce-drill-${width}.png`), fullPage: true });
  }
  db.prepare('update asset_allocations set returned_at=? where id=?').run(now, 'allocation');
  const returned = await api('region=APAC&period=week');
  assert.deepEqual(returned.rows, week.rows, 'Allocation changes do not affect due/overdue counts');

  // Create through the real save endpoints, never by inserting dashboard fixtures.
  // This entire server/database is disposable, and no HR/manager recipients are supplied.
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/overview?view=user&region=');
  const dueLink = (count, period = 'week', work = 'onboarding') => table.getByRole('link', { name: `${count} due ${work} requests, all regions, ${period}`, exact: true });
  const overdueLink = (count, period = 'week') => table.getByRole('link', { name: `${count} overdue onboarding requests, all regions, ${period}`, exact: true });
  await dueLink(3).waitFor();
  let releaseRefresh;
  let refreshStarted;
  const refreshHeld = new Promise(resolve => { releaseRefresh = resolve; });
  const refreshSeen = new Promise(resolve => { refreshStarted = resolve; });
  await page.route('**/api/overview/users/priorities?*', async route => { refreshStarted(); await refreshHeld; await route.continue(); });
  await dueLink(3).focus();
  await page.clock.fastForward(30_000);
  await refreshSeen;
  assert.equal(await dueLink(3).isVisible(), true);
  assert.equal(await dueLink(3).evaluate(element => document.activeElement === element), true);
  releaseRefresh();
  await page.waitForFunction(() => document.querySelector('.eo-priority-table')?.getAttribute('aria-busy') === 'false');
  await page.unroute('**/api/overview/users/priorities?*');
  const saveOnboarding = async (ticket, joiningDate) => {
    const response = await fetch(origin + '/api/onboarding', { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'save', ticketNumber: ticket, employeeName: 'Isolated API request', employeeEmail: `${ticket.toLowerCase()}@example.test`, location: 'Sydney', joiningDate }) });
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()).result.id;
  };
  const savedId = await saveOnboarding('ON-API-TODAY', date(0));
  const savedList = await (await fetch(origin + '/api/onboarding', { headers: { cookie } })).json();
  assert.ok(savedList.onboardings.some(record => record.id === savedId), 'Saved request exists in the ordinary Onboarding list');
  assert.ok((await api('region=&period=week&priority=due&work=onboarding')).matchingIds.includes(savedId));
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await dueLink(4).waitFor();

  await saveOnboarding('ON-API-OVERDUE', date(-21));
  const futureId = await saveOnboarding('ON-API-FUTURE', date(9));
  const undatedId = await saveOnboarding('ON-API-NODATE', '');
  const scheduled = await api('region=&period=week');
  assert.equal(scheduled.rows[0].byRegion.APAC.due, 4);
  assert.equal(scheduled.rows[0].byRegion.APAC.overdue, 1);
  assert.equal(scheduled.dueThrough, date(7));
  assert.equal(scheduled.rows[0].nextAfterPeriod, date(9));
  assert.equal(scheduled.rows[0].undated, 1);
  assert.ok((await (await fetch(origin + '/api/onboarding', { headers: { cookie } })).json()).onboardings.some(record => record.id === undatedId), 'Undated request remains saved without invented scheduling');
  assert.ok(!(await api('region=&period=month&priority=due&work=onboarding')).matchingIds.includes(undatedId));
  assert.ok(!(await api('region=&period=week&priority=due&work=onboarding')).matchingIds.includes(futureId));
  assert.ok((await api('region=&period=fortnight&priority=due&work=onboarding')).matchingIds.includes(futureId));
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  const priorityPanel = page.locator('.eo-panel').filter({ has: table });
  await priorityPanel.getByText('Next onboarding after this period is', { exact: false }).waitFor();
  await priorityPanel.getByText('1 onboarding request needs a joining date.').waitFor();
  assert.equal(await priorityPanel.locator('header time').getAttribute('datetime'), date(7));
  await priorityPanel.getByRole('button', { name: 'Fortnight', exact: true }).click();
  await dueLink(5, 'fortnight').waitFor();
  assert.equal(await priorityPanel.getByText('Next onboarding after this period is', { exact: false }).count(), 0);
  await priorityPanel.getByRole('button', { name: 'Week', exact: true }).click();
  await dueLink(4).waitFor();

  let priorityRequests = 0;
  const countRequests = request => { if (request.url().includes('/api/overview/users/priorities?')) priorityRequests++; };
  page.on('request', countRequests);
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }));
  await page.clock.fastForward(30_000);
  assert.equal(priorityRequests, 0, 'Hidden dashboard does not poll');
  await page.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); });
  await overdueLink(1).waitFor();
  await dueLink(4).waitFor();
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await dueLink(5, 'month').waitFor();
  await overdueLink(1, 'month').waitFor();
  await page.getByRole('button', { name: 'Day', exact: true }).click();
  await dueLink(2, 'day').waitFor();
  await overdueLink(1, 'day').waitFor();
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await dueLink(5, 'month').waitFor();

  const offSave = await fetch(origin + '/api/offboarding', { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'save', ticketNumber: 'OFF-API-TODAY', employeeName: 'Isolated API departure', employeeEmail: 'departure-api@example.test', location: 'Sydney', endDate: date(0) }) });
  assert.equal(offSave.status, 200, await offSave.clone().text());
  await page.clock.fastForward(30_000);
  await dueLink(2, 'month', 'offboarding').waitFor();
  await saveOnboarding('ON-API-RESTORE', date(0));
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await dueLink(6, 'month').waitFor();
  await page.screenshot({ path: path.join(evidence, 'saved-requests-reflected.png'), fullPage: true });
  await page.getByRole('button', { name: 'Hide Top priorities', exact: true }).click();
  await table.waitFor({ state: 'detached' });
  const requestsBeforeUnmountCheck = priorityRequests;
  await page.clock.fastForward(60_000);
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  assert.equal(priorityRequests, requestsBeforeUnmountCheck, 'Unmount removes refresh timer and listeners');
  page.off('request', countRequests);
  db.prepare("update users set role='financial' where id=?").run(actor);
  assert.equal((await fetch(origin + '/api/overview/users/priorities', { headers: { cookie } })).status, 403, 'Dashboard permission is required even for another financial permission holder');
  assert.deepEqual(errors, []);
  console.log(`PASS: isolated API auth/company isolation, completion/allocation counts, geography, periods, cancellation, error/retry/zero, URL reload/history and responsive themes. Screenshots: ${evidence}`);
} catch (error) {
  console.error(serverErrors);
  throw error;
} finally {
  await browser?.close(); db?.close();
  if (process.platform === 'win32' && server.exitCode === null) {
    try { execFileSync('taskkill.exe', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  } else server.kill('SIGTERM');
  await new Promise(resolve => server.exitCode !== null ? resolve() : server.once('exit', resolve));
  for (const [file, contents] of generated) await writeFile(file, contents);
  // Keep this task's disposable DB/output for diagnosis; never touch existing application data.
  console.log(`Isolated artifacts: ${work}; ${distDir}`);
}
