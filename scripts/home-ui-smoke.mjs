import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const work = await mkdtemp(path.join(tmpdir(), 'assethalo-home-'));
const testDistDir = `.next-home-test-${path.basename(work)}`;
const testDistPath = path.resolve(testDistDir);
const evidenceDir = path.resolve('.agent-evidence', 'screenshots', 'home-laptop-location');
try { await access(testDistPath); throw new Error(`Refusing to overwrite existing test output: ${testDistPath}`); } catch (error) { if (error.code !== 'ENOENT') throw error; }
const port = 49000 + Math.floor(Math.random() * 500);
const origin = `http://127.0.0.1:${port}`;
const generatedFiles = await Promise.all(['tsconfig.json', 'next-env.d.ts'].map(async file => [file, await readFile(file, 'utf8')]));
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
  env: { ...process.env, ASSETS_TEST_DIST_DIR: testDistDir, ASSETS_DB_PATH: path.join(work, 'assets.sqlite'), AUTH_SECRET: 'home-test-auth-secret-32-characters', ASSETS_ADMIN_EMAIL: 'home@example.test', ASSETS_ADMIN_PASSWORD: 'Home-Testing-7!', MICROSOFT_REQUIRE_SSO: 'false', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' },
  stdio: ['ignore', 'ignore', 'inherit'],
});

// A deterministic multi-site fleet layered over the real API response, so the overview renders populated.
const hierarchy = [['Sydney', 'Australia', 'New South Wales'], ['Canberra', 'Australia', 'Australian Capital Territory'], ['Melbourne', 'Australia', 'Victoria'], ['Auckland', 'New Zealand', 'Auckland'], ['Singapore', 'Singapore', 'Singapore'], ['Warehouse B', '', '']]
  .map(([location, country, area]) => ({ location, region: 'APAC', country, area }));
const statuses = ['Assigned', 'Assigned', 'Assigned', 'Assigned', 'Available', 'Available', 'In Repair', 'Assigned', 'Lost', 'Decommissioned'];
const types = ['Laptop', 'Laptop', 'Laptop', 'Monitor', 'Monitor', 'Dock', 'Desktop', 'Mobile phone', 'Keyboard'];
const day = 86400000;
const iso = offset => new Date(Date.now() + offset * day).toISOString().slice(0, 10);
const assets = Array.from({ length: 236 }, (_, i) => ({ id: `a${i}`, assetTag: `AST-${String(1000 + i)}`, assetType: types[i % types.length], status: statuses[(i * 7) % statuses.length], location: hierarchy[(i * 5) % 11 % hierarchy.length].location,
  purchaseDate: i % 13 ? iso(-((i * 37) % 1900)) : '', warrantyEndDate: i % 11 ? iso(((i * 29) % 1400) - 500) : '', purchasePriceMinor: String(90000 + (i % 9) * 25000), purchaseCurrency: i % 5 ? 'AUD' : 'NZD' }));
const employees = Array.from({ length: 140 }, (_, i) => ({ id: `e${i}`, status: i % 17 ? 'Active' : 'Inactive', location: hierarchy[i % 5].location, fullName: `Employee ${i}` }));
const assigned = assets.filter(asset => asset.status === 'Assigned');
const allocations = assigned.map((asset, i) => ({ id: `al${i}`, assetId: asset.id, employeeId: `e${i % 120}`, returnedAt: '', expectedReturnAt: i % 19 === 0 ? iso(-4) : '' }));
const dispatches = Array.from({ length: 5 }, (_, i) => ({ id: `d${i}`, employeeName: `Employee ${i}`, status: i < 3 ? 'pending' : 'dispatched', sourceLocation: hierarchy[i].location }));
const actions = ['asset_assigned', 'asset_returned', 'repair_opened', 'dispatch_requested', 'asset_created', 'stocktake_completed'];
const activityLog = Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, occurredAt: new Date(Date.now() - i * 5.5 * 3600000).toISOString(), action: actions[i % actions.length], assetTag: `AST-${1000 + i * 3}`, employeeName: `Employee ${i}`, actorName: ['Sam Lee', 'Priya Nair', 'System'][i % 3], result: 'Recorded', location: hierarchy[i % 5].location }));
const offboardingRecoveries = [{ recovered: 0 }, { recovered: 0 }, { recovered: 1 }];
const onboardings = [
  { id: 'on1', employeeName: 'Amelia Starter', joiningDate: iso(6), laptopType: 'Laptop', location: 'Sydney', status: 'received', missingFields: '[]', assetTag: '' },
  { id: 'on2', employeeName: 'Late Joiner', joiningDate: iso(-2), laptopType: 'Laptop', location: 'Melbourne', status: 'asset_assigned', missingFields: '["managerEmail"]', assetTag: 'AST-1001' },
  { id: 'on3', employeeName: 'Kiwi Starter', joiningDate: iso(10), laptopType: 'Laptop', location: 'Auckland', status: 'received', missingFields: '[]', assetTag: '' },
  { id: 'on4', employeeName: 'Done Already', joiningDate: iso(-30), laptopType: 'Laptop', location: 'Sydney', status: 'completed', missingFields: '[]', assetTag: 'AST-1002' },
  { id: 'on5', employeeName: 'Transferred Already', joiningDate: iso(-2), laptopType: 'Laptop', location: 'Sydney', status: 'transferred', missingFields: '["managerEmail"]', assetTag: '' },
  { id: 'on6', employeeName: 'Transferred Future', joiningDate: iso(3), laptopType: 'Laptop', location: 'Sydney', status: 'transferred', missingFields: '[]', assetTag: '' },
];
const offboardings = [
  { id: 'off1', data: { employeeName: 'Leaving Soon', location: 'Sydney' }, endDate: iso(3), status: 'received', reminderDue: true, items: [{ received: 0 }, { received: 1 }] },
  { id: 'off2', data: { employeeName: 'Already Left', location: 'Canberra' }, endDate: iso(-5), status: 'holding', reminderDue: false, items: [{ received: null }] },
];
const fleet = body => ({ ...body, assets, employees, allocations, dispatches, activityLog, offboardingRecoveries, referenceData: { ...body.referenceData, locations: hierarchy.map(row => row.location), locationHierarchy: hierarchy } });
const laptopCounts = (country = '', area = '', site = '') => {
  const rows = assets.filter(asset => {
    if (!/laptop|notebook/i.test(asset.assetType)) return false;
    const geo = hierarchy.find(row => row.location === asset.location);
    return (!country || geo?.country === country) && (!area || geo?.area === area) && (!site || geo?.location === site);
  });
  return { total: rows.length, stock: rows.filter(row => row.status === 'Available').length, assigned: rows.filter(row => row.status === 'Assigned').length, retired: rows.filter(row => ['Decommissioned', 'Disposed'].includes(row.status)).length };
};

let browser;
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(origin + '/login')).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  assert.ok(ready, 'Test server starts');
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'home@example.test', password: 'Home-Testing-7!' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: 'asset_session', value: cookie.slice(cookie.indexOf('=') + 1), url: origin }]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let readOnly = false;
  const mockApis = async target => {
  await target.route('**/api/assets', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = fleet(await response.json());
    if (readOnly) body.permissions = { ...body.permissions, canManageRecords: false, canAllocate: false, canViewFinancials: false };
    await route.fulfill({ response, json: body });
  });
  await target.route('**/api/onboarding', route => route.request().method() === 'GET' ? route.fulfill({ json: { onboardings, locations: [] } }) : route.continue());
  await target.route('**/api/offboarding', route => route.request().method() === 'GET' ? route.fulfill({ json: { requests: offboardings, locations: [] } }) : route.continue());
  };
  await mockApis(context);
  // Scroll the whole page so every scroll-revealed section has entered the viewport before capture.
  const settle = async () => {
    await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 400) { scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); } scrollTo(0, 0); });
    await page.waitForTimeout(1200);
  };
  const shot = async name => { await settle(); await mkdir(evidenceDir, { recursive: true }); await page.screenshot({ path: path.join(evidenceDir, `${name}.png`), fullPage: true }); };

  const lede = () => page.locator('.eo-lede').textContent();
  const sectionOrder = () => page.locator('.eo-section-head h2').allTextContents();
  await page.goto(origin + '/overview');
  await page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)$/ }).waitFor();
  await page.waitForFunction(() => /236 assets across 6 sites/.test(document.querySelector('.eo-lede')?.textContent || ''));
  for (const name of ['Today', 'People joining & leaving', 'Fleet health', 'Laptop inventory by location']) await page.getByRole('heading', { level: 2, name, exact: true }).waitFor();
  for (const name of ['Today’s priorities', 'Recent activity', 'Onboarding & offboarding', 'Equipment readiness Suggested', 'Fleet at a glance', 'Lifecycle & warranty']) await page.getByRole('heading', { level: 3, name, exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Across the application' }).count(), 0, 'Module map is not on the overview');
  const laptopSection = page.locator('.eo-section', { has: page.getByRole('heading', { name: 'Laptop inventory by location' }) });
  assert.equal(await laptopSection.getByRole('combobox', { name: 'Laptop state or region' }).isDisabled(), true);
  assert.equal(await laptopSection.getByRole('combobox', { name: 'Laptop place' }).isDisabled(), true);
  const allLaptopCounts = laptopCounts();
  await page.waitForFunction(expected => document.querySelector('.eo-laptop-total strong')?.textContent === String(expected), allLaptopCounts.total);
  assert.equal(await laptopSection.locator('.eo-laptop-stock strong').textContent(), String(allLaptopCounts.stock));
  assert.equal(await laptopSection.locator('.eo-laptop-assigned strong').textContent(), String(allLaptopCounts.assigned));
  assert.equal(await laptopSection.locator('.eo-laptop-retired strong').textContent(), String(allLaptopCounts.retired));
  await laptopSection.getByRole('combobox', { name: 'Laptop country' }).selectOption('Australia');
  assert.equal(await laptopSection.getByRole('combobox', { name: 'Laptop state or region' }).isDisabled(), false);
  const australiaCounts = laptopCounts('Australia');
  await page.waitForFunction(expected => document.querySelector('.eo-laptop-total strong')?.textContent === String(expected), australiaCounts.total);
  await laptopSection.getByRole('combobox', { name: 'Laptop state or region' }).selectOption('New South Wales');
  assert.equal(await laptopSection.getByRole('combobox', { name: 'Laptop place' }).isDisabled(), false);
  await laptopSection.getByRole('combobox', { name: 'Laptop place' }).selectOption('Sydney');
  const sydneyCounts = laptopCounts('Australia', 'New South Wales', 'Sydney');
  await page.waitForFunction(expected => document.querySelector('.eo-laptop-total strong')?.textContent === String(expected), sydneyCounts.total);
  assert.equal(await laptopSection.locator('.eo-laptop-stock strong').textContent(), String(sydneyCounts.stock));
  assert.equal(await laptopSection.locator('.eo-laptop-assigned strong').textContent(), String(sydneyCounts.assigned));
  assert.equal(await laptopSection.locator('.eo-laptop-retired strong').textContent(), String(sydneyCounts.retired));
  await laptopSection.getByRole('button', { name: 'Reset filters' }).click();
  assert.equal(await laptopSection.getByRole('combobox', { name: 'Laptop state or region' }).isDisabled(), true);
  assert.equal(await laptopSection.getByRole('combobox', { name: 'Laptop place' }).isDisabled(), true);
  await page.waitForFunction(expected => document.querySelector('.eo-laptop-total strong')?.textContent === String(expected), allLaptopCounts.total);
  for (const [label, href] of [['Overdue returns', '/allocations'], ['Pending dispatches', '/dispatch'], ['Warranties expire within 90 days', '/reports']])
    assert.equal(await page.locator('.eo-priorities a', { hasText: label }).getAttribute('href'), href, `${label} links to ${href}`);
  await page.locator('.eo-list a[href="/dispatch"]').first().waitFor();
  assert.ok(await page.locator('.eo-list a[href="/reports"]').count() > 0, 'Every queue appears in the priority list, not only overdue returns');

  // Onboarding and offboarding follow the geography; completed records stay out.
  const people = page.locator('.eo-section', { has: page.getByRole('heading', { name: 'People joining & leaving' }) });
  await people.getByRole('button', { name: 'Onboarding · 3' }).waitFor();
  assert.equal(await people.getByText('Done Already').count(), 0, 'Completed onboarding is hidden');
  assert.equal(await people.getByText(/Transferred Already|Transferred Future/).count(), 0, 'Transferred onboarding is hidden');
  await people.getByText('Amelia Starter').waitFor();
  await people.getByRole('button', { name: /^Offboarding · 2/ }).click();
  await people.getByText('1 of 2 assets returned').waitFor();
  await people.getByRole('button', { name: /^Notifications · 4/ }).click();
  await people.getByText('Missing details: Manager email').waitFor();
  assert.equal(await people.getByText('Transferred Already').count(), 0, 'Transferred onboarding has no overdue or missing-details alerts');
  assert.match(await people.locator('.eo-minis').first().textContent(), /2Assets to recover/, 'Unreturned leaver assets are counted');
  assert.match(await people.locator('.eo-ready').textContent(), /2 needed/, 'Upcoming joiners without assets show as needed laptops');

  await page.getByRole('combobox', { name: 'Country', exact: true }).selectOption('New Zealand');
  await page.waitForFunction(() => /across 1 site\b/.test(document.querySelector('.eo-lede')?.textContent || ''));
  await people.getByRole('button', { name: /^Onboarding · 1/ }).click();
  await people.getByText('Kiwi Starter').waitFor();
  await page.reload();
  await page.waitForFunction(() => /Showing New Zealand/.test(document.querySelector('.eo-lede')?.textContent || ''));
  await page.getByRole('button', { name: 'Reset' }).click();
  await page.waitForFunction(() => /236 assets/.test(document.querySelector('.eo-lede')?.textContent || ''));
  assert.equal(await page.getByRole('button', { name: 'Reset' }).count(), 0, 'Reset hides once scope is cleared');
  assert.match(await lede(), /Showing APAC/);

  // Sections reorder, hide and come back, and the layout survives a reload.
  await page.getByRole('button', { name: 'Move Fleet health up' }).click();
  assert.deepEqual(await sectionOrder(), ['Today', 'Fleet health', 'People joining & leaving', 'Laptop inventory by location']);
  await page.getByRole('button', { name: 'Hide Today' }).click();
  await page.reload();
  await page.getByRole('heading', { level: 2, name: 'Fleet health' }).waitFor();
  assert.deepEqual(await sectionOrder(), ['Fleet health', 'People joining & leaving', 'Laptop inventory by location'], 'Layout persists after reload');
  await page.getByRole('button', { name: 'Customise layout' }).click();
  await page.getByRole('button', { name: 'Show Today' }).click();
  await page.getByRole('button', { name: 'Reset layout' }).click();
  assert.deepEqual(await sectionOrder(), ['Today', 'People joining & leaving', 'Fleet health', 'Laptop inventory by location']);
  await page.getByRole('button', { name: 'Done' }).click();
  // Headless browsers do not emit native HTML5 drag events from mouse moves, so dispatch them with one shared DataTransfer.
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  const todaySection = page.locator('.eo-section', { has: page.getByRole('heading', { name: 'Today', exact: true }) });
  await page.locator('.eo-section', { has: page.getByRole('heading', { name: 'Fleet health' }) }).locator('.eo-grip').dispatchEvent('dragstart', { dataTransfer: transfer });
  await todaySection.dispatchEvent('dragover', { dataTransfer: transfer });
  await todaySection.dispatchEvent('drop', { dataTransfer: transfer });
  assert.deepEqual(await sectionOrder(), ['Fleet health', 'Today', 'People joining & leaving', 'Laptop inventory by location'], 'Sections can be dragged into a new order');
  await page.getByRole('button', { name: 'Customise layout' }).click();
  await page.getByRole('button', { name: 'Reset layout' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  assert.equal(await page.locator('.eo-money-block').count(), 1, 'Purchase value is shown to financial viewers');

  await page.locator('.eo-tools').getByRole('button', { name: 'Add asset' }).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();

  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await shot('home-desktop-light');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot('home-desktop-dark');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  for (const [width, height] of [[768, 1024], [375, 812], [320, 800]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `No horizontal overflow at ${width}px`);
    if (width !== 320) await shot(`home-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.locator('.eo-confidence > summary').click();
  await page.getByRole('heading', { name: 'Know what needs action now' }).waitFor();
  await page.locator('.eo-minis').getByRole('link', { name: /Ready to allocate$/ }).click();
  await page.waitForURL('**/assets');
  await page.getByRole('heading', { name: 'Asset register', exact: true }).waitFor();

  readOnly = true;
  await page.goto(origin + '/overview');
  await page.getByRole('heading', { name: 'Today’s priorities' }).waitFor();
  assert.equal(await page.locator('.eo-tools').count(), 0, 'Record actions are hidden for read-only roles');
  assert.equal(await page.locator('.eo-money-block').count(), 0, 'Purchase value is hidden without financial access');

  const reduced = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await reduced.addCookies([{ name: 'asset_session', value: cookie.slice(cookie.indexOf('=') + 1), url: origin }]);
  await mockApis(reduced);
  const still = await reduced.newPage();
  still.on('pageerror', error => errors.push(error.message));
  await still.goto(origin + '/overview');
  await still.getByRole('heading', { name: 'Equipment readiness' }).waitFor();
  assert.ok(await still.evaluate(() => { const bars = [...document.querySelectorAll('.eo-ready-track i')]; return bars.length > 0 && bars.every(bar => !bar.style.clipPath.includes('100%')); }), 'Reduced motion shows readiness bars without a sweep');
  await reduced.close();

  const legacy = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await legacy.addCookies([{ name: 'asset_session', value: cookie.slice(cookie.indexOf('=') + 1), url: origin }]);
  await legacy.addInitScript(() => localStorage.setItem('home-layout', JSON.stringify({ order: ['fleet', 'today', 'people'], hidden: ['people'] })));
  await mockApis(legacy);
  const legacyPage = await legacy.newPage();
  await legacyPage.goto(origin + '/overview');
  await legacyPage.waitForFunction(() => document.querySelectorAll('.eo-section').length === 3);
  assert.deepEqual(await legacyPage.locator('.eo-section-head h2').allTextContents(), ['Fleet health', 'Today', 'Laptop inventory by location'], 'Older three-section layouts keep their order and visibility while adding the laptop section');
  await legacy.close();

  assert.deepEqual(errors, [], 'No client errors on the overview');
  console.log(`PASS: home sections, laptop counts and cascading location filters, priorities, onboarding/offboarding, readiness, layout reorder/hide/persist, scope filters, dialogs, permissions, themes, reduced motion and responsive layout. Screenshots: ${evidenceDir}`);
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  await new Promise(resolve => server.exitCode !== null ? resolve() : server.once('exit', resolve));
  for (const [file, contents] of generatedFiles) await writeFile(file, contents);
  // Windows can keep the temp database locked briefly after the server exits; never mask the real test result.
  await rm(path.join(work, 'assets.sqlite'), { force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
  await rm(testDistPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
