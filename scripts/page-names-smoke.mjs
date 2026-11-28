import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { chromium } from 'playwright';

// Only an isolated bootstrap account is created; no business records or external integrations.
const work = await mkdtemp(path.join(tmpdir(), 'page-names-'));
const probe = createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--webpack', '-p', String(port), '-H', '127.0.0.1'], {
  cwd: process.cwd(), env: { ...process.env, ASSETS_TEST_DIST_DIR: '.next-' + path.basename(work), ASSETS_DB_PATH: path.join(work, 'assets.sqlite'),
    AUTH_SECRET: 'page-names-isolated-secret-at-least-32', ASSETS_ADMIN_EMAIL: 'page-names@example.test', ASSETS_ADMIN_PASSWORD: 'Page-Names-7!',
    NEXT_PUBLIC_APP_URL: origin, SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' }, stdio: ['ignore', 'ignore', 'inherit'],
});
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
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'page-names@example.test', password: 'Page-Names-7!' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const separator = cookie.indexOf('='); await context.addCookies([{ name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: origin }]);
    const page = await context.newPage(); page.setDefaultNavigationTimeout(120000); page.setDefaultTimeout(60000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const names = [['/overview', 'Overview'], ['/employees', 'Employees'], ['/m365-users', 'Microsoft 365 users'], ['/allocations', 'Assignments & returns'], ['/activity', 'Activity log']];
    await page.goto(origin + '/employees'); await page.getByRole('heading', { level: 1, name: 'Employees', exact: true }).waitFor();
    for (const [href, label] of names) assert.equal((await page.locator('.nav-list').locator(`a[href="${href}"]`).textContent()).trim(), label, href);
    for (const [href, name] of names.slice(1)) {
      await page.goto(origin + href); await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, href);
    }
    await page.goto(origin + '/onboarding'); await page.getByRole('heading', { level: 1, name: 'Onboarding', exact: true }).waitFor();
    await page.getByText('Review the information, then transfer each person to Employees when it is approved.', { exact: false }).waitFor();
    await page.goto(origin + '/employees'); await page.getByRole('heading', { level: 1, name: 'Employees', exact: true }).waitFor();
    const evidence = path.resolve('.agent-evidence/screenshots/page-names-readiness-20261126'); await mkdir(evidence, { recursive: true });
    for (const theme of ['dark', 'light']) for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const more = page.getByRole('button', { name: 'More', exact: true });
      if (await more.isVisible()) {
        await more.click(); const drawer = page.getByRole('dialog', { name: 'All sections', exact: true }); await drawer.waitFor();
        for (const [href, label] of names.slice(1)) assert.equal((await drawer.locator(`a[href="${href}"]`).textContent()).trim(), label, `mobile ${href}`);
      }
      await page.screenshot({ fullPage: true, path: path.join(evidence, `names-${theme}-${width}.png`) });
      const close = page.getByRole('button', { name: 'Close navigation', exact: true }); if (await close.isVisible()) await close.click();
    }
    assert.deepEqual(errors, [], 'No browser runtime errors');
    console.log('PASS: renamed navigation labels with unchanged URLs, page headings, onboarding Employees copy, desktop/mobile navigation and six theme/viewport screenshots.');
  } finally { await browser.close(); }
} finally {
  if (process.platform === 'win32') await new Promise(resolve => spawn('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' }).once('exit', resolve));
  else { server.kill('SIGTERM'); if (server.exitCode === null) await new Promise(resolve => server.once('exit', resolve)); }
}
