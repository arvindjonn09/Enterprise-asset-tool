import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { geographyFromAddress } from '../src/lib/assets/location-address.ts';

// Disposable database and loopback server only. The form is never submitted.
const work = await mkdtemp(path.join(tmpdir(), 'location-address-ui-'));
const probe = createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const email = 'location-address@example.test', password = 'Location-Address-7!';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--webpack', '-p', String(port), '-H', '127.0.0.1'], {
  cwd: process.cwd(), env: { ...process.env, ASSETS_TEST_DIST_DIR: '.next-' + path.basename(work), ASSETS_DB_PATH: path.join(work, 'assets.sqlite'),
    AUTH_SECRET: 'location-address-isolated-secret-at-least-32', ASSETS_ADMIN_EMAIL: email, ASSETS_ADMIN_PASSWORD: password,
    NEXT_PUBLIC_APP_URL: origin, SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' }, stdio: ['ignore', 'ignore', 'inherit'],
});
let startupError; server.on('error', error => { startupError = error; });
try {
  let ready = false;
  for (let attempt = 0; attempt < 180 && !ready; attempt++) {
    if (startupError) throw startupError;
    if (server.exitCode !== null) throw Error(`Isolated server exited: ${server.exitCode}`);
    try { ready = (await fetch(origin + '/login', { signal: AbortSignal.timeout(2000) })).ok; } catch {}
    if (!ready) await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(ready, 'Isolated server starts');
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge', headless: true });
  try {
    const context = await browser.newContext(); const separator = cookie.indexOf('=');
    await context.addCookies([{ name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: origin }]);
    const page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/admin');
    await page.getByRole('button', { name: /Organisation lists/ }).click();
    await page.getByRole('button', { name: /Locations/, pressed: false }).click();
    const form = page.locator('form.location-form').first();
    const address = form.getByRole('textbox', { name: 'Postal / IT desk address' });
    const field = name => form.locator(`[name="${name}"]`);
    const mapLink = value => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(value)}`;
    const expectFilled = async (value, how) => {
      const parsed = geographyFromAddress(value);
      assert.equal(await address.inputValue(), value, `${how}: no newline added`);
      assert.deepEqual([await field('region').inputValue(), await field('country').inputValue(), await field('area').inputValue(), await field('name').inputValue()],
        [parsed.region, parsed.country, parsed.area, parsed.place], `${how}: geography for ${value}`);
    };
    await address.waitFor();
    assert.match(await form.getByRole('status').textContent(), /Press Enter/);

    const hyderabad = 'Plot 12, HITEC City, Madhapur, Hyderabad, Telangana 500081, India';
    await address.fill(hyderabad); await address.press('Enter');
    await expectFilled(hyderabad, 'Enter');
    assert.equal(await field('link').inputValue(), mapLink(hyderabad), 'Enter fills map link');
    assert.match(await form.getByRole('status').textContent(), /Review the detected geography/);

    // Replacing the address with Enter must replace stale autofilled values.
    const auckland = '100 Queen Street, Auckland 1010, New Zealand';
    await address.fill(auckland); await address.press('Enter');
    await expectFilled(auckland, 'Enter replaces');
    assert.equal(await field('name').inputValue(), 'Auckland');
    assert.equal(await field('link').inputValue(), mapLink(auckland));

    // Shift+Enter keeps a newline and does not parse.
    await address.press('Shift+Enter');
    assert.equal(await address.inputValue(), auckland + '\n', 'Shift+Enter adds a line');
    assert.equal(await field('country').inputValue(), 'New Zealand');

    // A link the admin typed is never replaced.
    const ownLink = 'https://maps.example.test/igt-office';
    await field('link').fill(ownLink);
    const sydney = '1 Martin Place, Sydney NSW 2000, Australia';
    await address.fill(sydney); await address.press('Enter');
    await expectFilled(sydney, 'Enter after manual link');
    assert.equal(await field('link').inputValue(), ownLink, 'Manual link kept');
    await field('link').fill('');

    // Blur still parses, as before.
    const fyshwick = '12 Mort Street, Fyshwick ACT 2609';
    await address.fill(fyshwick); await field('facilitiesEmail').focus();
    await expectFilled(fyshwick, 'Blur');
    assert.equal(await field('link').inputValue(), mapLink(fyshwick));

    // Unparseable input clears autofilled values and changes the hint.
    await address.fill('10 Main Street'); await address.press('Enter');
    assert.deepEqual([await field('region').inputValue(), await field('country').inputValue(), await field('area').inputValue(), await field('name').inputValue()], ['', '', '', '']);
    assert.match(await form.getByRole('status').textContent(), /Enter the geography below/);
    assert.equal(await field('link').inputValue(), mapLink('10 Main Street'));

    await address.fill(auckland); await address.press('Enter');
    const evidence = path.resolve('.agent-evidence/screenshots/location-address-enter-20261201'); await mkdir(evidence, { recursive: true });
    for (const theme of ['dark', 'light']) for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await form.evaluate(element => element.scrollIntoView({ block: 'start' })); await form.screenshot({ path: path.join(evidence, `locations-form-${theme}-${width}.png`) });
    }
    assert.deepEqual(errors, [], 'No browser runtime errors');
    console.log('PASS: Enter, Shift+Enter, blur, stale replacement, manual link kept, unparseable reset, six screenshots.');
  } finally { await browser.close(); }
} finally {
  if (process.platform === 'win32') await new Promise(resolve => spawn('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' }).once('exit', resolve));
  else { server.kill('SIGTERM'); if (server.exitCode === null) await new Promise(resolve => server.once('exit', resolve)); }
}
