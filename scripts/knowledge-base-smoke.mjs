import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import Database from 'better-sqlite3';
import { chromium } from 'playwright';
import writeXlsx from 'write-excel-file/node';
import contract from '../src/lib/database/schema-v11-contract.json' with { type: 'json' };
import { migrateKnowledgeBase } from '../src/lib/knowledge-base/core.mjs';

const root = process.cwd();
const scratch = await realpath(tmpdir());
const work = await mkdtemp(path.join(scratch, 'igt-knowledge-base-'));
const project = path.join(work, 'project');
const databasePath = path.join(work, 'fixture.sqlite');
const dependencies = path.join(project, 'node_modules');
const category = 'Licenses & access';
const email = 'kb-admin@example.test';
const password = 'Knowledge-Testing-Only-7!';
let server;
let db;
let browser;
let linked = false;

async function checkBackupContract() {
  const file = await readFile(new URL('../src/lib/database/schema-v11-compatibility.ts', import.meta.url), 'utf8');
  const code = stripTypeScriptTypes(file.slice(file.indexOf('export function')).replace('export function', 'function'));
  const compatible = new Function('contract', code + '\nreturn schemaV11IsCompatible;')(contract);
  const backup = new Database(':memory:');
  try {
    for (const [name, columns] of Object.entries(contract)) {
      if (name.startsWith('kb_')) continue;
      backup.exec(`CREATE TABLE "${name}" (${columns.map(column => `"${column.name}" ${column.type}`).join(', ')})`);
    }
    assert.equal(compatible(backup), true, 'Pre-feature schema remains compatible');
    backup.exec('CREATE TABLE kb_pins (company_id TEXT)');
    assert.equal(compatible(backup), false, 'Partial Knowledge base schema is rejected');
    backup.exec('DROP TABLE kb_pins');
    migrateKnowledgeBase(backup);
    assert.equal(compatible(backup), true, 'Complete Knowledge base schema is compatible');
  } finally {
    backup.close();
  }
}

try {
  await checkBackupContract();
  // Run Next in a fresh project so it cannot load the application's .env files.
  await mkdir(project);
  await Promise.all(['src', 'package.json', 'next.config.ts', 'tsconfig.json', 'postcss.config.mjs'].map(
    name => cp(path.join(root, name), path.join(project, name), { recursive: true }),
  ));
  await mkdir(path.join(project, 'public'));
  await Promise.all(['igt-logo.png', 'Back ground.jpg'].map(
    name => cp(path.join(root, 'public', name), path.join(project, 'public', name)),
  ));
  await symlink(path.join(root, 'node_modules'), dependencies, process.platform === 'win32' ? 'junction' : 'dir');
  linked = true;

  const reservation = net.createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const env = Object.fromEntries(['Path', 'PATH', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  Object.assign(env, {
    NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1', ASSETS_HTTP_ORIGINS: origin,
    ASSETS_DB_PATH: databasePath, ASSETS_ADMIN_EMAIL: email, ASSETS_ADMIN_PASSWORD: password,
    AUTH_SECRET: 'isolated-knowledge-base-test-secret-32',
  });
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--webpack', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: project, env, stdio: ['ignore', 'inherit', 'inherit'],
  });
  async function local(route, options) {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(origin + route, { signal: AbortSignal.timeout(45000), ...options });
      // Webpack dev can read its regenerated manifest mid-write. This failure precedes route execution.
      if (attempt === 2 || response.status !== 500 || !(await response.clone().text()).includes('loadManifestFromRelativePath')) return response;
      await response.body?.cancel();
      await delay(300);
    }
  }

  let ready = false;
  for (let attempt = 0; attempt < 120 && server.exitCode === null; attempt++) {
    try {
      const response = await local('/login', { signal: AbortSignal.timeout(12000) });
      if (response.ok) { ready = true; break; }
    } catch (error) {
      if (error.name !== 'TimeoutError' && !(error instanceof TypeError)) throw error;
    }
    await delay(500);
  }
  assert.ok(ready, 'Isolated server starts');

  async function login(userEmail) {
    const response = await local('/api/auth/login', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ email: userEmail, password }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    return response.headers.get('set-cookie').split(';')[0];
  }
  const admin = await login(email);
  const endpoint = '/api/knowledge-base';
  const importEndpoint = endpoint + '/import';
  async function api({ route = endpoint, cookie = admin, method = 'GET', input, status = 200 } = {}) {
    const response = await local(route, {
      method, headers: { cookie, origin, 'content-type': 'application/json' },
      body: input === undefined ? undefined : JSON.stringify(input),
    });
    const raw = await response.text();
    assert.equal(response.status, status, `${method} ${route}: ${raw}`);
    return raw ? JSON.parse(raw) : undefined;
  }

  db = new Database(databasePath, { fileMustExist: true });
  db.pragma('foreign_keys = ON');
  migrateKnowledgeBase(db);
  migrateKnowledgeBase(db);
  for (const [table, columns] of Object.entries(contract).filter(([name]) => name.startsWith('kb_'))) {
    assert.deepEqual(db.pragma(`table_info(${table})`).map(({ name, type }) => ({ name, type })), columns);
  }
  const adminRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(adminRow.company_id);
  function clone(table, row, changes) {
    const value = { ...row, ...changes };
    const keys = Object.keys(value);
    db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(value));
  }
  clone('companies', company, { id: 'kb-other', slug: 'kb-other' });
  for (const [id, role, companyId] of [
    ['finance', 'financial', company.id], ['reader', 'read_only', company.id], ['audit', 'auditor', company.id],
    ['engineer', 'engineer', company.id], ['other', 'company_admin', 'kb-other'],
  ]) clone('users', adminRow, { id, role, company_id: companyId, email: `kb-${id}@example.test` });
  const finance = await login('kb-finance@example.test');
  const engineer = await login('kb-engineer@example.test');
  const other = await login('kb-other@example.test');
  await api({ cookie: '', status: 401 });
  await api({ route: endpoint + '?access=1', status: 204 });
  assert.equal((await api({ cookie: engineer })).entries.length, 0);
  for (const cookie of [finance, await login('kb-reader@example.test'), await login('kb-audit@example.test')]) {
    await api({ cookie, status: 403 });
    await api({ route: endpoint + '?access=1', cookie, status: 403 });
    await api({ cookie, method: 'POST', input: {}, status: 403 });
    await api({ cookie, method: 'PATCH', input: {}, status: 403 });
    await api({ route: importEndpoint, cookie, method: 'POST', input: {}, status: 403 });
  }
  const financePage = await local('/knowledge-base', { headers: { cookie: finance }, redirect: 'manual' });
  assert.equal(financePage.status, 307);
  assert.equal(financePage.headers.get('location'), '/financials');

  if (process.env.KB_UI_CHECK === '1') {
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined) });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await context.addCookies([{ name: 'asset_session', value: admin.slice('asset_session='.length), url: origin }]);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/knowledge-base');
    await page.getByText('No entries yet.', { exact: false }).waitFor();
    await page.getByRole('link', { name: 'Knowledge base', exact: true }).waitFor();
    await page.keyboard.press('/');
    assert.equal(await page.locator(':focus').getAttribute('id'), 'kb-search');
    await page.getByRole('button', { name: 'New Entry' }).click();
    const evidence = path.join(root, '.agent-evidence', 'screenshots', 'knowledge-base');
    await mkdir(evidence, { recursive: true });
    for (const theme of ['light', 'dark']) for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(value => { document.documentElement.dataset.theme = value; window.scrollTo(0, 0); }, theme);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `No horizontal overflow at ${width}px in ${theme}`);
      await page.screenshot({ path: path.join(evidence, `new-entry-${theme}-${width}.png`), fullPage: true, animations: 'disabled' });
    }
    await page.getByRole('button', { name: /Troubleshooting/ }).click();
    assert.equal(await page.getByLabel('Value', { exact: true }).count(), 4);
    await page.getByRole('button', { name: /License \/ access/ }).click();
    await page.getByLabel('Value', { exact: true }).nth(1).fill('isolated-group');
    await page.getByRole('button', { name: 'Blank' }).click();
    assert.equal(await page.getByLabel('Value', { exact: true }).count(), 1);
    await page.getByRole('textbox', { name: /Title/ }).fill('Browser workflow fixture');
    await page.getByLabel('Notes', { exact: true }).fill('Gateway error returned HTTP 502.');
    await page.getByRole('button', { name: 'Save entry' }).click();
    await page.getByRole('heading', { name: 'Browser workflow fixture' }).waitFor();
    await page.getByRole('searchbox', { name: 'Search entries' }).fill('502 ERROR');
    const result = page.getByRole('list', { name: 'Search results' }).getByRole('button', { name: /Browser workflow fixture/ });
    await result.locator('mark').filter({ hasText: '502' }).waitFor();
    assert.deepEqual(await result.locator('mark').allTextContents(), ['error', '502']);
    await page.getByRole('searchbox', { name: 'Search entries' }).clear();
    await page.getByRole('button', { name: /Copy Azure group/ }).click();
    await page.getByText('Copied to clipboard.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'isolated-group');

    const { entries } = await api({ route: endpoint + '?q=Browser+workflow+fixture' });
    const fixture = entries[0];
    const { entry: original } = await api({ route: endpoint + '?id=' + fixture.id });
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await api({ method: 'PATCH', input: { ...original, action: 'edit', body: 'Newer revision', related: [] } });
    await page.getByRole('textbox', { name: /Title/ }).fill('Unsaved fixture draft');
    await page.getByRole('button', { name: 'Save entry' }).click();
    await page.getByText('This entry changed.', { exact: false }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: /Title/ }).inputValue(), 'Unsaved fixture draft');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    assert.equal(await page.getByLabel('Steps or notes').inputValue(), 'Newer revision');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByText('Entry history (2)').click();
    await page.getByRole('button', { name: /^Created ·/ }).click();
    await page.getByText('isolated-group', { exact: true }).last().waitFor();

    const workbook = path.join(work, 'fixture.xlsx');
    await writeXlsx([
      ['Application', 'Azure group 1', 'Azure group 2', 'Azure group Object ID'],
      ['Workbook fixture', 'group-a', null, null],
      ['Workbook fixture', null, 'group-b', null],
    ]).toFile(workbook);
    await page.getByRole('button', { name: 'Import Excel' }).click();
    await page.getByLabel('Excel workbook').setInputFiles(workbook);
    await page.getByRole('button', { name: 'Preview import' }).click();
    await page.getByRole('heading', { name: 'Review import' }).waitFor();
    await page.getByText('Workbook fixture', { exact: true }).click();
    await page.getByText('group-a', { exact: true }).waitFor();
    await page.getByText('group-b', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Confirm import (1)' }).click();
    await page.getByText('1 entry imported.', { exact: true }).waitFor();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole('list', { name: 'Search results' }).getByRole('button', { name: /Browser workflow fixture/ }).click();
    await page.locator('h2:focus').filter({ hasText: 'Browser workflow fixture' }).waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    await context.addCookies([{ name: 'asset_session', value: finance.slice('asset_session='.length), url: origin }]);
    await page.goto(origin + '/knowledge-base');
    await page.waitForURL(origin + '/financials');
    assert.equal(await page.getByRole('link', { name: 'Knowledge base', exact: true }).count(), 0);
    assert.deepEqual(errors, [], 'No browser runtime errors');
    console.log('PASS: New Entry templates, save, Copy, Excel upload and import, Finance navigation, and six responsive screenshots.');
  }

  const draft = {
    title: 'License fixture', category, details: [{ label: 'Azure group', value: 'Example_100% Group' }],
    tags: ['search-tag'], body: 'First version',
  };
  const created = await api({ method: 'POST', input: { ...draft, companyId: 'kb-other' }, status: 201 });
  assert.deepEqual((await api({ route: endpoint + '?q=' + encodeURIComponent('_100%') })).entries.map(row => row.id), [created.id]);
  assert.equal((await api({ route: endpoint + '?q=exampleX100' })).entries.length, 0);
  assert.equal((await api({ route: endpoint + '?q=search-tag' })).counts[category], 1);
  const searchEntries = [];
  for (const draft of [
    { title: 'Gateway error', body: 'The response was HTTP 502.' },
    { title: 'HTTP 502 reference', tags: ['error'] },
    { title: 'Gateway error with another code', body: 'The response was HTTP 5020.' },
  ]) searchEntries.push(await api({ method: 'POST', input: { ...draft, category: 'Troubleshooting' }, status: 201 }));
  for (const q of ['error 502', '502\tERROR error']) {
    const result = await api({ route: endpoint + '?q=' + encodeURIComponent(q) });
    assert.deepEqual(new Set(result.entries.map(row => row.id)), new Set(searchEntries.slice(0, 2).map(row => row.id)));
    assert.equal(result.counts.Troubleshooting, 2);
  }
  assert.equal((await api({ route: endpoint + '?q=error+502', cookie: other })).entries.length, 0);
  assert.equal((await api({ cookie: other })).entries.length, 0);
  await api({ route: endpoint + '?id=' + created.id, cookie: other, status: 404 });
  await api({ route: endpoint + '?id=' + created.id + '&revision=1', cookie: other, status: 404 });
  await api({ cookie: other, method: 'PATCH', input: { action: 'pin', id: created.id, pinned: true }, status: 404 });
  await api({ cookie: other, method: 'POST', input: { ...draft, related: [created.id] }, status: 404 });

  await api({ method: 'PATCH', input: { action: 'pin', id: created.id, pinned: true } });
  await api({ method: 'PATCH', input: { action: 'pin', id: created.id, pinned: true } });
  assert.equal((await api({ route: endpoint + '?pinned=1' })).entries.length, 1);
  assert.equal((await api({ route: endpoint + '?pinned=1', cookie: engineer })).entries.length, 0);
  const edit = { ...draft, id: created.id, revision: created.revision, action: 'edit', body: 'Second version' };
  const updated = await api({ method: 'PATCH', input: edit });
  await api({ method: 'PATCH', input: edit, status: 409 });
  let { entry } = await api({ route: endpoint + '?id=' + created.id });
  assert.deepEqual(entry.events.map(event => event.revision), [2, 1]);
  assert.equal((await api({ route: endpoint + '?id=' + created.id + '&revision=1' })).snapshot.body, 'First version');
  assert.throws(() => db.prepare('UPDATE kb_entry_events SET action = ? WHERE entry_id = ?').run('changed', created.id), /immutable/);
  assert.throws(() => db.prepare('DELETE FROM kb_entry_events WHERE entry_id = ?').run(created.id), /immutable/);

  const rows = [
    { number: 2, title: draft.title, body: 'Imported note\n\nMore detail\n\nMore detail', details: [{ label: 'Azure group', value: 'second-group' }] },
    { number: 3, title: 'LICENSE   FIXTURE', details: [{ label: 'Azure group', value: 'third-group' }] },
    { number: 4, title: 'New import fixture', details: [{ label: 'Azure group', value: 'first-group' }] },
  ];
  const review = input => api({ route: importEndpoint, method: 'POST', input: { category, mode: 'preview', rows, ...input } });
  const commit = (token, status = 200, source = rows) => api({ route: importEndpoint, method: 'POST', status, input: { category, mode: 'commit', rows: source, token } });
  const invalidRows = [...rows, { number: 5, title: '', body: 'Needs a title' }];
  const invalid = await review({ rows: invalidRows });
  assert.equal(invalid.preview.at(-1).status, 'check');
  await commit(invalid.token, 400, invalidRows);
  assert.equal((await api({ route: endpoint + '?q=New+import+fixture' })).entries.length, 0);
  const firstReview = await review();
  assert.deepEqual(firstReview.preview.map(item => [item.status, item.rows]), [['update', [2, 3]], ['new', [4]]]);
  await api({ method: 'PATCH', input: { ...edit, revision: updated.revision, body: 'Intervening version' } });
  await commit(firstReview.token, 409);
  assert.equal((await api({ route: endpoint + '?q=New+import+fixture' })).entries.length, 0);
  const secondReview = await review();
  assert.equal((await commit(secondReview.token)).imported, 2);
  await commit(secondReview.token, 409);
  assert.deepEqual((await review()).preview.map(item => item.status), ['unchanged', 'unchanged']);
  ({ entry } = await api({ route: endpoint + '?id=' + created.id }));
  assert.equal(entry.details.length, 3);
  assert.equal(entry.body, 'Intervening version\n\nImported note\n\nMore detail\n\nMore detail');
  await api({ method: 'PATCH', input: { action: 'archive', id: created.id, revision: entry.revision } });
  assert.equal((await api({ route: endpoint + '?q=License+fixture' })).entries.length, 0);
  assert.equal((await api({ route: endpoint + '?archived=1' })).entries[0].id, created.id);
  assert.equal((await api({ route: endpoint + '?id=' + created.id })).entry.events[0].action, 'Archived');
  assert.equal((await review()).preview[0].status, 'check');
  const multiple = Array.from({ length: 21 }, (_, index) => ({ number: index + 2, title: `Paging fixture ${index}` }));
  const paginationReview = await review({ rows: multiple });
  await commit(paginationReview.token, 200, multiple);
  const first = await api({ route: endpoint + '?q=Paging+fixture' });
  const next = await api({ route: endpoint + '?q=Paging+fixture&page=2' });
  assert.equal(first.total, 21);
  assert.equal(first.pages, 2);
  assert.equal(first.entries.length, 20);
  assert.equal(next.entries.length, 1);
  assert.equal((await api({ route: endpoint + '?q=Paging+fixture&page=3' })).page, 2);
  console.log('PASS: Isolated migration, permissions, company scoping, personal pins, revision checks, history, import transaction, and archive.');
} finally {
  await browser?.close();
  db?.close();
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'exit');
    if (process.platform === 'win32') {
      try { execFileSync('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' }); } catch {}
    } else server.kill('SIGTERM');
    await Promise.race([closed, delay(5000, undefined, { ref: false })]);
  }
  assert.equal(path.dirname(await realpath(work)), scratch);
  assert.ok(path.basename(work).startsWith('igt-knowledge-base-'));
  if (linked) await unlink(dependencies);
  await rm(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}
