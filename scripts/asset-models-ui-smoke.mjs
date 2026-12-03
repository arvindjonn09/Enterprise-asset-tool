import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, realpath, rm, symlink, unlink } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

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
  await Promise.all(['src', 'package.json', 'next.config.ts', 'tsconfig.json', 'postcss.config.mjs', 'public/igt-logo.png', 'public/Back ground.jpg']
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
  for (const item of [
    { type: 'brand', name: 'Fixture Brand A' }, { type: 'brand', name: 'Fixture Brand B' },
    { type: 'model', brand: 'Fixture Brand A', name: 'Fixture Model One' },
    { type: 'model', brand: 'fixture brand a', name: 'Fixture Model Two' },
    { type: 'model', brand: 'Fixture Brand B', name: 'Fixture Model Three' },
  ]) {
    const response = await request('/api/assets', { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify({ action: 'saveReference', ...item }) });
    assert.equal(response.status, 201, await response.text());
  }

  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined), headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  await context.addCookies([{ name: 'asset_session', value: cookie.slice('asset_session='.length), url: origin }]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/admin');
  await page.getByRole('button', { name: /^Organisation lists/ }).click();
  await page.getByRole('navigation', { name: 'Organisation list types' }).getByRole('button', { name: /^Asset Models/ }).click();
  const panel = page.locator('.reference-groups > article');
  const first = panel.locator('summary').filter({ hasText: 'Fixture Brand A' });
  const second = panel.locator('summary').filter({ hasText: 'Fixture Brand B' });
  await first.getByText('2 models').waitFor();
  await second.getByText('1 model', { exact: true }).waitFor();
  assert.equal(await panel.locator('details[open]').count(), 0);
  assert.equal(await panel.getByRole('button', { name: /^Remove Fixture Model/ }).count(), 0);
  await first.focus();
  await page.keyboard.press('Enter');
  await panel.getByRole('button', { name: 'Remove Fixture Model Two' }).waitFor();
  assert.equal(await panel.getByRole('button', { name: 'Remove Fixture Model Three' }).count(), 0);
  await page.keyboard.press('Enter');
  await panel.getByRole('button', { name: 'Remove Fixture Model Two' }).waitFor({ state: 'hidden' });
  await page.clock.install();
  await panel.getByLabel('Asset Brand').selectOption('Fixture Brand A');
  await panel.getByLabel('Asset Model', { exact: true }).fill('Fixture Model Added');
  await panel.getByRole('button', { name: 'Add Asset Model' }).click();
  const notice = panel.getByText('Added Fixture Model Added.', { exact: true });
  await notice.waitFor();
  await first.getByText('3 models').waitFor();
  assert.ok(await notice.evaluate(element => element.getBoundingClientRect().top >=
    element.closest('form').querySelector('button').getBoundingClientRect().bottom), 'Feedback stays below the form controls');
  assert.equal(await panel.locator('details[open]').count(), 0);
  await page.clock.fastForward(2000);
  assert.ok(await notice.isVisible(), 'Success remains visible for two seconds');
  await page.clock.fastForward(701);
  await notice.waitFor({ state: 'hidden' });
  await first.click();
  await panel.getByRole('button', { name: 'Remove Fixture Model Added' }).waitFor();
  const evidence = path.join(root, '.agent-evidence', 'screenshots', 'asset-model-brand-groups');
  await mkdir(evidence, { recursive: true });
  for (const theme of ['light', 'dark']) for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    assert.ok(await panel.evaluate(element => element.scrollWidth <= element.clientWidth), `No panel overflow at ${width}px`);
    await panel.screenshot({ path: path.join(evidence, `models-${theme}-${width}.png`), animations: 'disabled' });
  }
  assert.deepEqual(errors, []);
  console.log('PASS: collapsed brand counts, keyboard expansion, saved model, brief confirmation, and six responsive screenshots.');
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
