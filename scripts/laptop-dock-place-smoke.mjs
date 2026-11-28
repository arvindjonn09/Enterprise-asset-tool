import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import Database from 'better-sqlite3';
import { readSheet } from 'read-excel-file/node';
import writeXlsxFile from 'write-excel-file/node';
import { chromium } from 'playwright';
import { assetImportColumns, importAssetTypes } from '../src/lib/assets/import-templates.ts';

// Every business record below exists only in this newly created disposable database.
const work = await mkdtemp(path.join(tmpdir(), 'laptop-dock-place-'));
const databasePath = path.join(work, 'assets.sqlite');
const probe = createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--webpack', '-p', String(port), '-H', '127.0.0.1'], {
  cwd: process.cwd(),
  env: { ...process.env, ASSETS_TEST_DIST_DIR: '.next-' + path.basename(work), ASSETS_DB_PATH: databasePath,
    AUTH_SECRET: 'laptop-dock-place-isolated-secret-32', ASSETS_ADMIN_EMAIL: 'place@example.test',
    ASSETS_ADMIN_PASSWORD: 'Place-Regression-7!', NEXT_PUBLIC_APP_URL: origin,
    SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' },
  stdio: ['ignore', 'ignore', 'inherit'],
});
let database;
let startupError;
server.on('error', error => { startupError = error; });
try {
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (startupError) throw startupError;
    if (server.exitCode !== null) throw Error(`Isolated server exited: ${server.exitCode}`);
    try { if ((await fetch(origin + '/login', { signal: AbortSignal.timeout(2000) })).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(ready, 'Isolated server starts');
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'place@example.test', password: 'Place-Regression-7!' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = async (url = '/api/assets') => { const response = await fetch(origin + url, { headers: { cookie } }); assert.equal(response.status, 200, url); return response; };
  const list = async () => (await (await get()).json()).assets;
  const post = async body => { const response = await fetch(origin + '/api/assets', { method: 'POST', headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() }; };
  await list();
  database = new Database(databasePath);
  for (const input of [{ type: 'asset_owner', name: 'QA owner' }, { type: 'brand', name: 'QA brand' }, { type: 'model', name: 'QA model', brand: 'QA brand' }, { type: 'location', name: 'QA location', isDraft: true }]) {
    const result = await post({ action: 'saveReference', ...input }); assert.equal(result.status, 201, JSON.stringify(result.body));
  }
  const base = { brand: 'QA brand', model: 'QA model', assetOwner: 'QA owner', location: 'QA location', condition: 'Good', status: 'Available', ownershipType: 'Company Owned', processor: 'i5', ram: '8 GB', storageKnown: true, storageDisks: [] };
  const ids = {};
  for (const assetType of ['Laptop', 'Dock', 'Desktop', 'Monitor']) {
    const exempt = ['Laptop', 'Dock'].includes(assetType);
    const invalid = await post({ action: 'saveAsset', ...base, assetType, serialNumber: `QA-${assetType}`, place: 'Invalid supplied place' });
    assert.equal(invalid.status, exempt ? 201 : 400, `${assetType}: ${JSON.stringify(invalid.body)}`);
    if (!exempt) { const valid = await post({ action: 'saveAsset', ...base, assetType, serialNumber: `QA-${assetType}`, place: 'Office' }); assert.equal(valid.status, 201, JSON.stringify(valid.body)); }
    const asset = (await list()).find(row => row.assetType === assetType); ids[assetType] = asset.id;
    if (exempt) {
      assert.equal(asset.place, ''); assert.ok(!asset.warnings.some(warning => warning.field === 'place'));
      database.prepare('update assets set place=?,review_warnings=? where id=?').run('Home', JSON.stringify([{ field: 'place', message: 'Place is unknown.' }]), asset.id);
      const savedWarnings = database.prepare('select review_warnings from assets where id=?').pluck().get(asset.id);
      const legacy = (await list()).find(row => row.id === asset.id);
      assert.equal(legacy.place, ''); assert.ok(!legacy.warnings.some(warning => warning.field === 'place'));
      const edited = await post({ action: 'saveAsset', ...legacy, expectedVersion: legacy.version, place: 'Still invalid' }); assert.equal(edited.status, 200, JSON.stringify(edited.body));
      assert.equal(database.prepare('select place from assets where id=?').pluck().get(asset.id), 'Home', 'Edits preserve legacy stored Place');
      assert.equal(database.prepare('select review_warnings from assets where id=?').pluck().get(asset.id), savedWarnings, 'Edits preserve legacy stored Place warnings');
    } else {
      assert.equal(asset.place, 'Office');
      database.prepare('update assets set place=? where id=?').run('', asset.id);
      assert.ok((await list()).find(row => row.id === asset.id).warnings.some(warning => warning.field === 'place'), `${assetType} still warns for missing Place`);
      database.prepare('update assets set place=? where id=?').run('Office', asset.id);
    }
  }
  for (const assetType of ['Laptop', 'Dock']) {
    const imported = await post({ action: 'bulkImport', kind: 'assets', assetType, rows: [{ ...base, assetType, serialNumber: `QA-${assetType}-IMPORT`, place: 'Invalid import place', storageDisks: '[]', storageKnown: 'true' }], dryRun: false });
    assert.equal(imported.body.result?.imported, 1, `${assetType} import: ${JSON.stringify(imported.body)}`);
    const importedAsset = (await list()).find(asset => asset.serialNumber === `QA-${assetType}-IMPORT`.toUpperCase());
    assert.equal(importedAsset.place, ''); assert.ok(!importedAsset.warnings.some(warning => warning.field === 'place'));
    for (const format of ['csv', 'xlsx', 'pdf']) {
      const response = await get(`/api/assets?format=${format}&assetType=${assetType}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (format === 'csv') assert.ok(!buffer.toString().split(/\r?\n/)[0].split(',').map(header => header.replaceAll('"', '')).includes('Place'), `${assetType} CSV omits Place`);
      if (format === 'xlsx') assert.ok(!(await readSheet(buffer))[0].includes('Place'), `${assetType} Excel omits Place`);
      if (format === 'pdf') assert.ok(!buffer.toString('latin1').includes('Place:'), `${assetType} PDF omits Place`);
    }
  }
  const mixed = await readSheet(Buffer.from(await (await get('/api/assets?format=xlsx')).arrayBuffer()));
  const placeColumn = mixed[0].indexOf('Place'); const typeColumn = mixed[0].indexOf('Asset Type');
  assert.ok(placeColumn >= 0);
  for (const row of mixed.slice(1)) assert.equal(row[placeColumn] || '', ['Laptop', 'Dock'].includes(row[typeColumn]) ? '' : 'Office');
  const all = await readSheet(Buffer.from(await (await get('/api/assets?format=all-xlsx')).arrayBuffer()), 'Assets');
  const allPlace = all[0].indexOf('Place'); const allType = all[0].indexOf('Type'); assert.ok(allPlace >= 0 && allType >= 0);
  for (const row of all.slice(1)) assert.equal(row[allPlace] || '', ['Laptop', 'Dock'].includes(row[allType]) ? '' : 'Office');
  console.log('PASS: Laptop/Dock input ignored, API/warnings masked, legacy values preserved; Desktop/Monitor unchanged; filtered/mixed/full exports verified.');

  if (process.env.PLACE_SKIP_BROWSER !== '1') {
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    const context = await browser.newContext(); const separator = cookie.indexOf('='); await context.addCookies([{ name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: origin }]);
    const page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    for (const type of ['Laptop', 'Dock']) {
      await page.goto(origin + '/assets/' + ids[type]); await page.getByRole('button', { name: 'Edit asset', exact: true }).waitFor();
      assert.equal(await page.locator('.asset-summary article > span').filter({ hasText: /^Place$/ }).count(), 0, `${type} detail hides Place`);
      await page.getByRole('button', { name: 'Edit asset', exact: true }).click();
      const dialog = page.getByRole('dialog'); await dialog.locator('[name=assetType]').waitFor();
      for (const selected of ['Desktop', 'Laptop', 'Dock', 'Monitor']) { await dialog.locator('[name=assetType]').selectOption(selected); assert.equal(await dialog.locator('[name=place]').count(), ['Laptop', 'Dock'].includes(selected) ? 0 : 1, `${selected} form Place policy`); }
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    }
    const evidence = path.resolve('.agent-evidence/screenshots/laptop-dock-place-20261118'); await mkdir(evidence, { recursive: true });
    for (const theme of ['dark', 'light']) for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.screenshot({ fullPage: true, path: path.join(evidence, `dock-detail-${theme}-${width}.png`) });
    }
    await page.goto(origin + '/assets'); await page.getByRole('button', { name: 'Bulk import', exact: true }).click();
    const headers = assetImportColumns.map(column => column.header);
    const dialog = page.getByRole('dialog');
    const input = dialog.locator('input[type=file]');
    const link = dialog.getByRole('link', { name: 'Download Excel template' });
    for (const type of importAssetTypes) {
      await dialog.getByRole('button', { name: type, exact: true }).click();
      const downloadEvent = page.waitForEvent('download');
      await link.click();
      const download = await downloadEvent;
      assert.equal(download.suggestedFilename(), `${type.toLowerCase()}-import-template.xlsx`);
      assert.deepEqual(await readSheet(await download.path(), 'Assets'), [headers]);
    }
    const before = (await list()).length;
    const asset = { rowNumber: 9000, barcode: '000017', brand: base.brand, model: base.model,
      location: base.location, status: 'Instock', purchaseDate: new Date('2026-03-18T00:00:00Z'),
      notes: 'QA import note', place: 'Ignored for Dock' };
    const assetRow = assetImportColumns.map(({key}) => {
      const value = asset[key] ?? null;
      return value instanceof Date ? {value, format: 'yyyy-mm-dd'} : value;
    });
    const xlsx = await writeXlsxFile([{ sheet: 'Assets', data: [headers, [42], assetRow] }]).toBuffer();
    await input.setInputFiles({ name: 'dock.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx });
    const confirm = dialog.getByRole('button', { name: 'Confirm Import (1)', exact: true });
    await confirm.waitFor();
    assert.equal(await dialog.getByRole('row').last().getByRole('cell').first().textContent(), '3');
    assert.equal((await list()).length, before, 'The preview does not add a record');
    await confirm.click();
    await dialog.waitFor({state: 'hidden'});
    const stored = (await list()).find(asset => asset.barcode === '000017');
    assert.equal(stored.place, '');
    assert.equal(stored.purchaseDate, '2026-03-18');
    assert.equal(stored.notes, 'QA import note');
    await page.getByRole('button', { name: 'Bulk import', exact: true }).click();
    await dialog.getByRole('button', { name: 'Monitor', exact: true }).click();
    await input.setInputFiles({ name: 'legacy.csv', mimeType: 'text/csv', buffer: Buffer.from(
      `Manufacturer Serial Number,Brand,Model,Location,Status\nQA-LEGACY,${base.brand},${base.model},${base.location},Instock`
    ) });
    await confirm.waitFor();
    for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: path.join(work, `bulk-import-${width}.png`) });
    }
    assert.deepEqual(errors, [], 'No browser runtime errors');
    console.log('PASS: Laptop/Dock forms, five downloads, XLSX import with S.NO, legacy CSV preview, and browser screenshots.');
  } finally { await browser.close(); }
  }
  const user = database.prepare("select id,role from users where email='place@example.test'").get();
  database.prepare("update users set role='financial' where id=?").run(user.id);
  assert.equal((await fetch(origin + '/api/assets', { headers: { cookie } })).status, 403, 'Financial role retains its existing asset-register restriction');
  for (const url of ['/api/reports/asset-costs', '/api/it-finance']) {
    const report = await (await get(url)).json();
    assert.ok(!/"place"\s*:/i.test(JSON.stringify(report)), `${url} does not expose Place`);
  }
  const financeCsv = await (await get('/api/it-finance?export=expenses')).text();
  assert.ok(!financeCsv.split(/\r?\n/)[0].split(',').map(header => header.replaceAll('"', '')).includes('Place'));
  console.log('PASS: financial role keeps asset-register restrictions and its report/API/CSV paths omit Place.');
} finally {
  database?.close();
  if (process.platform === 'win32') await new Promise(resolve => spawn('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' }).once('exit', resolve));
  else { server.kill('SIGTERM'); if (server.exitCode === null) await new Promise(resolve => server.once('exit', resolve)); }
}
