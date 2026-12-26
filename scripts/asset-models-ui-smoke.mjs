import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, realpath, rm, symlink, unlink } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import Database from 'better-sqlite3';
import { readSheet } from 'read-excel-file/node';

const root = process.cwd();
const scratch = await realpath(tmpdir());
const work = await mkdtemp(path.join(scratch, 'igt-models-ui-'));
const project = path.join(work, 'project');
const dependencies = path.join(project, 'node_modules');
let linked = false;
let server;
let browser;
try {
  // A fresh project and environment keep the browser and reference writes away from the running app.
  await mkdir(path.join(project, 'public'), { recursive: true });
  await Promise.all(['src', 'package.json', 'next.config.ts', 'tsconfig.json', 'postcss.config.mjs']
    .map(name => cp(path.join(root, name), path.join(project, name), { recursive: true })));
  await symlink(path.join(root, 'node_modules'), dependencies, process.platform === 'win32' ? 'junction' : 'dir');
  linked = true;
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const email = 'asset-models@example.test', password = 'Asset-Models-Isolated-7!';
  const env = Object.fromEntries(['Path', 'PATH', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  Object.assign(env, { NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1',
    ASSETS_DB_PATH: path.join(work, 'fixture.sqlite'), ASSETS_ADMIN_EMAIL: email, ASSETS_ADMIN_PASSWORD: password,
    AUTH_SECRET: 'isolated-asset-models-smoke-secret-32' });
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--webpack', '-p', String(port), '-H', '127.0.0.1'],
    { cwd: project, env, stdio: ['ignore', 'ignore', 'inherit'] });
  const request = (route, options) => fetch(origin + route, { signal: AbortSignal.timeout(30000), ...options });
  let ready = false;
  for (let attempt = 0; attempt < 100 && server.exitCode === null; attempt++) {
    try { if ((await request('/login')).ok) { ready = true; break; } } catch {}
    await delay(300);
  }
  assert.ok(ready, 'Isolated server starts');
  const headers = { origin, 'Content-Type': 'application/json' };
  const login = await request('/api/auth/login', { method: 'POST', headers, body: JSON.stringify({ email, password }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const post = body => request('/api/assets', {
    method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify(body),
  });
  const save = item => post({ action: 'saveReference', ...item });
  for (const item of [
    { type: 'brand', name: 'Fixture Brand A' }, { type: 'brand', name: 'Fixture Brand B' },
    { type: 'model', brand: 'Fixture Brand A', name: 'Fixture Model One' },
    { type: 'model', brand: 'fixture brand a', name: 'Fixture Brand A - Fixture Model Two', category: 'Monitor' },
    { type: 'model', brand: 'Fixture Brand B', name: 'Fixture Model Three' },
  ]) {
    const response = await save(item);
    assert.equal(response.status, 201, await response.text());
  }
  const brandA = 'Fixture Brand A';
  const brandB = 'Fixture Brand B';
  for (const [name, brand, expected] of [
    ['', brandA, 400], ['  ', brandA, 400], ['Fixture Missing Brand', '', 400],
    ['Fixture\tTab', brandA, 400], ['Fixture\nNewline', brandA, 400], ['x'.repeat(101), brandA, 400],
    ['  fixture model one  ', brandA, 409],
  ]) {
    const response = await save({ type: 'model', brand, name });
    assert.equal(response.status, expected);
  }
  const competing = await Promise.all([1, 2].map(() => save({ type: 'model', brand: brandB, name: 'Fixture Concurrent' })));
  assert.deepEqual(competing.map(response => response.status).sort(), [201, 409]);
  const duplicate = competing.find(response => response.status === 409);
  assert.equal((await duplicate.json()).error, 'That model already exists for this brand.');
  const db = new Database(env.ASSETS_DB_PATH, { fileMustExist: true });
  try {
    assert.throws(() => db.prepare(`insert into company_reference_items (id, company_id, type, name, parent_name, created_at)
      select 'duplicate-fixture', company_id, type, ' fixture model one ', ' fixture brand a ', created_at
      from company_reference_items where name = 'Fixture Model One'`).run(), /idx_reference_model_brand_name/);
  } finally {
    db.close();
  }

  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined), headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  await context.addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: origin }]);
  const page = await context.newPage();
  const evidence = path.join(root, '.agent-evidence', 'screenshots', 'monitor-serial-required');
  await mkdir(evidence, { recursive: true });
  const errors = [];
  const dialogs = [];
  const modelPosts = [];
  page.on('request', request => {
    if (request.url() === origin + '/api/assets' && request.method() === 'POST' && request.postDataJSON()?.action === 'saveReference')
      modelPosts.push(request.postDataJSON().name);
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => { dialogs.push(dialog.type()); void dialog.dismiss(); });
  await page.goto(origin + '/admin');
  await page.locator('.ac-modules a[href*=lists]').click();
  await page.getByRole('navigation', { name: 'Organisation list types' }).getByRole('button', { name: /^Asset Models/ }).click();
  const panel = page.locator('.reference-groups > article');
  const first = panel.locator('summary').filter({ hasText: 'Fixture Brand A' });
  const second = panel.locator('summary').filter({ hasText: 'Fixture Brand B' });
  const search = panel.getByRole('searchbox', { name: 'Search models' });
  await search.fill('fixture model');
  await panel.getByRole('table', { name: 'Fixture Brand A models' }).waitFor();
  await panel.getByRole('table', { name: 'Fixture Brand B models' }).waitFor();
  assert.equal(await panel.locator('details[open]').count(), 2);
  assert.ok(await panel.locator('mark').count());
  const tableA = panel.getByRole('table', { name: 'Fixture Brand A models' });
  await tableA.getByRole('rowheader', { name: 'Fixture Model Two' }).waitFor();
  await tableA.getByRole('button', { name: 'Model', exact: true }).click();
  const sorted = panel.getByRole('table', { name: 'Asset models', exact: true });
  assert.deepEqual(await sorted.getByRole('rowheader').allTextContents(), ['Fixture Model One', 'Fixture Model Three', 'Fixture Model Two']);
  await sorted.getByRole('button', { name: 'Brand', exact: true }).click();
  await panel.getByLabel('Filter by brand').selectOption(brandA);
  await panel.getByLabel('Filter by category').selectOption('Monitor');
  assert.equal(await panel.getByRole('rowheader').count(), 1);
  const modelCategory = tableA.getByLabel('Category for Fixture Brand A Fixture Model Two');
  await modelCategory.selectOption('Dock');
  await panel.getByText('No models match your filters.').waitFor();
  await panel.getByLabel('Filter by category').selectOption('Dock');
  await modelCategory.waitFor();
  assert.equal(await modelCategory.inputValue(), 'Dock');
  await panel.getByLabel('Filter by category').selectOption('');
  await panel.getByLabel('Filter by brand').selectOption('');
  await search.fill('');
  await first.getByText('2 models').waitFor();
  await second.getByText('2 models', { exact: true }).waitFor();
  assert.equal(await panel.locator('details[open]').count(), 0);
  assert.equal(await panel.getByRole('button', { name: /^Remove Fixture Model/ }).count(), 0);
  await first.focus();
  await page.keyboard.press('Enter');
  await panel.getByRole('button', { name: 'Remove Fixture Brand A - Fixture Model Two' }).waitFor();
  assert.equal(await panel.getByRole('button', { name: 'Remove Fixture Model Three' }).count(), 0);
  await page.keyboard.press('Enter');
  await panel.getByRole('button', { name: 'Remove Fixture Brand A - Fixture Model Two' }).waitFor({ state: 'hidden' });
  await page.clock.install();
  const brand = panel.getByLabel('Asset Brand');
  const model = panel.getByLabel('Asset Model', { exact: true });
  const add = panel.getByRole('button', { name: 'Add Asset Model' });
  await add.click();
  await panel.getByText('Choose a brand for this model.').waitFor();
  assert.ok(await brand.evaluate(element => element.matches(':focus')));
  await brand.selectOption(brandA);
  for (const invalid of ['', '   ', 'x'.repeat(101)]) {
    await model.fill(invalid);
    await add.click();
    await panel.getByText(invalid.length > 100
      ? 'Asset model names must be 100 characters or fewer.' : 'Enter an asset model name.').waitFor();
    assert.ok(await model.evaluate(element => element.matches(':focus')));
  }
  await model.fill('  fixture model one  ');
  await model.press('Enter');
  await panel.getByText('That model already exists for this brand.').waitFor();
  assert.equal(await model.inputValue(), '  fixture model one  ');
  assert.ok(await model.evaluate(element => element.matches(':focus')));
  await model.fill('');
  const pasteTest = await model.evaluate(element => {
    const data = new DataTransfer();
    data.setData('text/plain', 'Fixture Model\r\nAdded');
    return element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  assert.equal(pasteTest, false);
  assert.equal(await model.inputValue(), '');
  await panel.getByText('Paste one model at a time.').waitFor();
  await model.fill('  Fixture Model Added  ');
  await model.press('Enter');
  const notice = panel.getByText('Added Fixture Model Added.', { exact: true });
  await notice.waitFor();
  assert.equal(await model.inputValue(), '');
  assert.equal(await brand.inputValue(), brandA);
  await first.getByText('3 models').waitFor();
  assert.equal(await notice.evaluate(element => getComputedStyle(element).position), 'fixed');
  assert.equal(await panel.locator('details[open]').count(), 0);
  await page.clock.fastForward(2000);
  assert.ok(await notice.isVisible(), 'Success remains visible for two seconds');
  await page.clock.fastForward(701);
  await notice.waitFor({ state: 'hidden' });
  const addedNames = Array.from({ length: 20 }, (_, index) => `Fixture Rapid ${index + 1}`);
  for (const [index, value] of addedNames.entries()) {
    // Two submit events in the same JS task stress the synchronous pending guard.
    await model.evaluate((input, name) => {
      input.value = name;
      input.form.requestSubmit();
      input.form.requestSubmit();
    }, value);
    await panel.getByText(`Added ${value}.`, { exact: true }).waitFor();
    assert.equal(await model.inputValue(), '');
    assert.equal(await brand.inputValue(), brandA);
    await first.getByText(`${index + 4} models`, { exact: true }).waitFor();
    await add.waitFor();
  }
  const fetched = await (await request('/api/assets', { headers: { cookie } })).json();
  assert.deepEqual(modelPosts.filter(name => name.startsWith('Fixture Rapid ')), addedNames);
  assert.deepEqual(fetched.referenceData.modelsByBrand[brandA].filter(name => name.startsWith('Fixture Rapid ')).sort(), addedNames.sort());
  await brand.selectOption(brandB);
  await model.fill('Fixture Model One');
  await add.click();
  await second.getByText('3 models').waitFor();
  const location = 'Fixture Import Location';
  assert.equal((await save({ type: 'location', name: location, isDraft: true })).status, 201);
  const asset = { action: 'saveAsset', assetType: 'Monitor', brand: brandB, model: 'Fixture Model One', location,
    serialNumber: 'FIXTURE-CATALOGUE-MONITOR', status: 'Available', condition: 'Good' };
  const createdAsset = await post(asset);
  assert.equal(createdAsset.status, 201, await createdAsset.clone().text());
  const { result: { id, version } } = await createdAsset.json();
  const blocked = await post({ action: 'deleteReference', type: 'model', name: 'Fixture Model One', brand: brandB });
  assert.equal(blocked.status, 409, await blocked.text());
  await page.reload();
  await page.getByRole('navigation', { name: 'Organisation list types' }).getByRole('button', { name: /^Asset Models/ }).click();
  await search.fill('fixture model');
  await modelCategory.waitFor();
  assert.equal(await modelCategory.inputValue(), 'Dock');
  const inUse = second.locator('..').getByRole('row').filter({ hasText: 'Fixture Model One' });
  assert.ok(await inUse.getByRole('button', { name: 'Remove Fixture Model One' }).isDisabled());
  assert.equal(await inUse.getByRole('cell').nth(2).textContent(), '1');
  const remove = first.locator('..').getByRole('button', { name: 'Remove Fixture Model One' });
  await remove.click();
  const modal = page.getByRole('dialog', { name: 'Remove?' });
  await modal.waitFor();
  await modal.screenshot({ path: path.join(evidence, 'confirm-remove-desktop.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  assert.ok(await remove.evaluate(element => element.matches(':focus')));
  await remove.click();
  await modal.getByRole('button', { name: 'Remove', exact: true }).click();
  await first.getByText('2 models').waitFor();
  const updatedAsset = await post({ ...asset, id, expectedVersion: version, notes: 'Fixture note after blocked catalogue removal' });
  assert.equal(updatedAsset.status, 200, await updatedAsset.text());
  await search.fill('');
  await brand.selectOption(brandB);
  await first.click();
  await panel.getByRole('button', { name: 'Remove Fixture Model Added' }).waitFor();
  await page.route(origin + '/api/assets?modelCatalogue=1', route => route.request().method() === 'GET'
    ? route.fulfill({ status: 503, json: { error: 'Fixture catalogue refresh unavailable.' } }) : route.continue());
  await model.fill('Fixture Refresh Failure');
  await add.click();
  await panel.getByText('Added Fixture Refresh Failure.', { exact: true }).waitFor();
  await page.getByText('Fixture catalogue refresh unavailable.', { exact: true }).waitFor();
  assert.equal(await model.inputValue(), '');
  assert.equal(await brand.inputValue(), brandB);
  await page.unroute(origin + '/api/assets?modelCatalogue=1');
  await page.clock.fastForward(2701);
  await panel.getByText('Added Fixture Refresh Failure.', { exact: true }).waitFor({ state: 'hidden' });
  const monitor = { assetType: 'Monitor', brand: brandB, location, barcode: 'FIXTURE-MONITOR-BARCODE', status: 'Available' };
  const missingSerial = await post({ action: 'saveAsset', ...monitor });
  assert.equal(missingSerial.status, 400);
  assert.match((await missingSerial.json()).error, /serial number is required/);
  const serialOnly = await post({ action: 'saveAsset', ...monitor, barcode: '', serialNumber: 'FIXTURE-MANUAL-MONITOR' });
  assert.equal(serialOnly.status, 201, await serialOnly.clone().text());
  const { result: manualMonitor } = await serialOnly.json();
  const clearSerial = await post({ action: 'saveAsset', ...monitor, id: manualMonitor.id, expectedVersion: manualMonitor.version });
  assert.equal(clearSerial.status, 400);
  const legacyDb = new Database(env.ASSETS_DB_PATH, { fileMustExist: true });
  try {
    legacyDb.prepare('update assets set serial_number=?, barcode=? where id=?').run(null, monitor.barcode, manualMonitor.id);
  } finally {
    legacyDb.close();
  }
  const legacyEdit = await post({ action: 'saveAsset', ...monitor, id: manualMonitor.id, expectedVersion: manualMonitor.version });
  assert.equal(legacyEdit.status, 200, await legacyEdit.text());
  const monitorTemplate = await request('/api/assets?format=import-template&assetType=Monitor', { headers: { cookie } });
  assert.equal(monitorTemplate.status, 200);
  const monitorChoices = await readSheet(Buffer.from(await monitorTemplate.arrayBuffer()), 'Choices');
  assert.equal(monitorChoices.find(row => row[2] === 'Manufacturer Serial Number')[3], 'Yes');
  assert.equal(monitorChoices.find(row => row[2] === 'Model Number')[3], 'Optional');
  const monitorImport = { action: 'bulkImport', kind: 'assets', assetType: 'Monitor' };
  const barcodeOnly = await (await post({ ...monitorImport, rows: [{ ...monitor, barcode: 'FIXTURE-NEW-BARCODE', status: 'Instock' }], dryRun: true })).json();
  assert.equal(barcodeOnly.result.errors, 1);
  assert.match(barcodeOnly.result.results[0].message, /serial number is required/);
  const byBarcode = await (await post({ ...monitorImport, mode: 'update', rows: [{ barcode: monitor.barcode, condition: 'Good' }], dryRun: true })).json();
  assert.equal(byBarcode.result.update, 1, JSON.stringify(byBarcode));
  const monitorRows = [{ ...monitor, status: 'Instock', barcode: '', serialNumber: 'FIXTURE-IMPORTED-MONITOR' }];
  const monitorPreview = await (await post({ ...monitorImport, rows: monitorRows, dryRun: true })).json();
  assert.equal(monitorPreview.result.create, 1, JSON.stringify(monitorPreview));
  const monitorCommit = await (await post({ ...monitorImport, rows: monitorRows, dryRun: false })).json();
  assert.equal(monitorCommit.result.imported, 1, JSON.stringify(monitorCommit));
  const addCategory = panel.locator('select[name="category"]');
  const categoryOptions = await addCategory.locator('option').allTextContents();
  for (const type of ['Dock', 'Keyboard', 'Mouse', 'Headset', 'Printer', 'Charger', 'Other accessory']) {
    assert.ok(categoryOptions.includes(type), `Missing ${type} in ${categoryOptions.join(', ')}`);
  }
  for (const type of ['Dock', 'Keyboard', 'Mouse', 'Headset']) {
    const name = `Fixture Import ${type}`;
    await model.fill(name);
    await addCategory.selectOption(type);
    await add.click();
    await panel.getByText(`Added ${name}.`, { exact: true }).waitFor();
    const template = await request(`/api/assets?format=import-template&assetType=${type}`, { headers: { cookie } });
    assert.equal(template.status, 200);
    const choices = await readSheet(Buffer.from(await template.arrayBuffer()), 'Choices');
    assert.ok(choices.some(row => row[0] === name), `${type} model appears in its workbook`);
    const optional = type === 'Keyboard' || type === 'Mouse';
    const rows = [{
      brand: brandB, model: name, location, status: 'Instock', serialNumber: `MODEL-${type}`,
    }, ...(optional ? [{
      brand: brandB, location, status: 'Instock', serialNumber: `NO-MODEL-${type}`,
    }] : [])];
    const bulk = { action: 'bulkImport', kind: 'assets', assetType: type, rows };
    const preview = await (await post({ ...bulk, dryRun: true })).json();
    assert.equal(preview.result.create, rows.length, JSON.stringify(preview));
    const committed = await (await post({ ...bulk, dryRun: false })).json();
    assert.equal(committed.result.imported, rows.length, JSON.stringify(committed));
  }
  const catalogue = await (await request('/api/assets?modelCatalogue=1', { headers: { cookie } })).json();
  assert.equal(catalogue.assets.find(asset => asset.serialNumber === 'FIXTURE-IMPORTED-MONITOR')?.model, '');
  for (const type of ['Dock', 'Keyboard', 'Mouse', 'Headset']) {
    const name = `Fixture Import ${type}`;
    const entry = catalogue.referenceData.modelCatalogue.find(entry => entry.name === name);
    assert.equal(entry?.category, type);
    const stored = catalogue.assets.find(asset => asset.serialNumber === `MODEL-${type.toUpperCase()}`);
    assert.equal(stored?.assetType, type);
    assert.equal(stored?.model, name);
    assert.equal((await save({ type: 'model', modelId: entry.id, previousCategory: 'Peripheral', category: '' })).status, 409);
  }
  await page.clock.fastForward(2701);
  await panel.getByText('Added Fixture Import Headset.', { exact: true }).waitFor({ state: 'hidden' });
  await search.fill('fixture import');
  await panel.getByRole('rowheader', { name: 'Fixture Import Headset' }).waitFor();
  for (const theme of ['light', 'dark']) for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    const overflow = await panel.evaluate(element => ({
      scroll: element.scrollWidth, width: element.clientWidth,
      elements: [...element.querySelectorAll('*')].filter(child => child.getBoundingClientRect().right > element.getBoundingClientRect().right + 1)
        .map(child => child.className?.baseVal ?? child.className ?? child.tagName).slice(0, 10),
    }));
    assert.ok(overflow.scroll <= overflow.width, `No panel overflow at ${width}px: ${JSON.stringify(overflow)}`);
    await panel.screenshot({ path: path.join(evidence, `models-${theme}-${width}.png`), animations: 'disabled' });
  }
  await page.goto(origin + '/assets');
  await page.getByRole('button', { name: 'Add asset', exact: true }).click();
  const addAsset = page.getByRole('dialog');
  await addAsset.locator('select[name="assetType"]').selectOption('Monitor');
  await addAsset.locator('select[name="brand"]').selectOption(brandB);
  assert.equal(await addAsset.locator('select[name="model"] option').filter({ hasText: 'Fixture Import Dock' }).count(), 0);
  const wrongType = await post({ ...asset, model: 'Fixture Import Dock', location, serialNumber: 'FIXTURE-WRONG-TYPE' });
  assert.equal(wrongType.status, 400);
  assert.match(await wrongType.text(), /compatible with the selected asset type/);
  await addAsset.locator('select[name="assetType"]').selectOption('Dock');
  await addAsset.locator('select[name="model"]').selectOption('Fixture Import Dock');
  await addAsset.locator('select[name="assetType"]').selectOption('Monitor');
  assert.equal(await addAsset.locator('[name="model"]').inputValue(), '');
  await addAsset.getByText('Model (optional)', { exact: true }).waitFor();
  assert.ok(await addAsset.locator('input[name="serialNumber"]').evaluate(input => input.required));
  for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await addAsset.screenshot({ path: path.join(evidence, `monitor-add-${width}.png`), animations: 'disabled' });
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(dialogs, []);
  console.log('PASS: model catalogue, accessory categories, template downloads, bulk import preview and commit, and responsive screenshots.');
} finally {
  await browser?.close();
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'exit');
    if (process.platform === 'win32') {
      try { execFileSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    } else server.kill('SIGTERM');
    await Promise.race([closed, delay(5000, undefined, { ref: false })]);
  }
  assert.equal(path.dirname(await realpath(work)), scratch);
  assert.ok(path.basename(work).startsWith('igt-models-ui-'));
  if (linked) await unlink(dependencies);
  await rm(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}
