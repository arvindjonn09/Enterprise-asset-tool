import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { publishAppRelease } from './publish-app-release.mjs';

const work = await mkdtemp(path.join(tmpdir(), 'assethalo-updates-'));
const artifact = path.join(work, 'test.apk');
const downloads = path.join(work, 'downloads');
await writeFile(artifact, 'test installer version one');
const input = { platform: 'android', artifact, versionCode: 1, versionName: '1.0.0', downloads };
const first = await publishAppRelease(input);
assert.match(first.sha256, /^[a-f0-9]{64}$/);
assert.equal((await publishAppRelease(input)).sha256, first.sha256, 'Identical release may be republished');
await writeFile(artifact, 'test installer version two');
await assert.rejects(publishAppRelease(input), /Increase the app version code/);
assert.equal(JSON.parse(await readFile(path.join(downloads, 'android-release.json'))).sha256, first.sha256, 'Rejected build does not announce an update');
await publishAppRelease({ ...input, versionCode: 2, versionName: '1.0.1' });
assert.equal(await readFile(path.join(downloads, 'AssetHalo-1.apk'), 'utf8'), 'test installer version one', 'Old versioned downloads remain unchanged');
await assert.rejects(publishAppRelease(input), /Increase the app version code/);

const generated = await Promise.all(['tsconfig.json', 'next-env.d.ts'].map(async file => [file, await readFile(file, 'utf8')]));
const port = 49500 + Math.floor(Math.random() * 300);
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
  env: { ...process.env, ASSETS_TEST_DIST_DIR: '.next-update-test', ASSETS_DB_PATH: path.join(work, 'assets.sqlite'), AUTH_SECRET: 'updates-test-secret-at-least-32-characters', ASSETS_ADMIN_EMAIL: 'updates@example.test', ASSETS_ADMIN_PASSWORD: 'Updates-Testing-7!', MICROSOFT_REQUIRE_SSO: 'false', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' },
  stdio: ['ignore', 'ignore', 'inherit'],
});
let browser;
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(origin + '/login')).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  assert.ok(ready, 'Test server starts');
  browser = await chromium.launch({ headless: true });
  for (const platform of ['windows', 'android']) {
    const response = await fetch(origin + '/api/app-release/' + platform);
    assert.equal(response.status, 200, platform + ' release API is ready');
    assert.match(response.headers.get('cache-control'), /no-store/);
    const published = await response.json();
    const actual = JSON.parse(await readFile(`public/downloads/${platform}-release.json`, 'utf8'));
    assert.equal(published.sha256, actual.sha256, 'API advertises the published binary');
    const installedCode = published.versionCode;
    const marker = platform === 'android' ? 'Android' : 'Windows';
    let announced = published;
    const context = await browser.newContext({ userAgent: `Mozilla/5.0 AssetHalo${marker}/${installedCode}`, viewport: { width: 390, height: 844 } });
    await context.route('**/api/app-release/' + platform, route => route.fulfill({ json: announced }));
    await context.route('**/downloads/*', route => route.fulfill({ contentType: 'application/octet-stream', headers: { 'content-disposition': 'attachment; filename="test-update.bin"' }, body: 'test download' }));
    const page = await context.newPage();
    await page.clock.install();
    await Promise.all([page.waitForResponse('**/api/app-release/' + platform), page.goto(origin + '/login')]);
    assert.equal(await page.getByRole('dialog').count(), 0, 'Current app has no update notification');
    const nextRelease = code => ({ ...published, versionCode: code, versionName: '9.0.0', downloadUrl: `/downloads/${platform === 'android' ? 'AssetHalo' : 'AssetManagement-Setup'}-${code}.${platform === 'android' ? 'apk' : 'exe'}` });
    announced = nextRelease(installedCode + 1);
    await page.clock.runFor(60001);
    await page.getByRole('dialog').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Update popup fits a phone');
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download update', exact: true }).click();
    await download;
    await page.getByText('Download requested.', { exact: false }).waitFor();
    assert.ok(await page.locator('.app-update-banner').isVisible(), 'Downloading does not clear update reminder');
    await page.getByRole('button', { name: 'Continue working' }).click();
    await page.clock.runFor(60001);
    assert.equal(await page.getByRole('dialog').isVisible(), false, 'Same release does not repeatedly interrupt after Later');
    assert.ok(await page.locator('.app-update-banner').isVisible());
    announced = nextRelease(installedCode + 2);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.getByRole('dialog').waitFor();
    await context.close();
    const updated = await browser.newContext({ userAgent: `Mozilla/5.0 AssetHalo${marker}/${installedCode + 2}` });
    await updated.route('**/api/app-release/' + platform, route => route.fulfill({ json: announced }));
    const updatedPage = await updated.newPage();
    await Promise.all([updatedPage.waitForResponse('**/api/app-release/' + platform), updatedPage.goto(origin + '/login')]);
    assert.equal(await updatedPage.getByRole('dialog').count(), 0, 'Installing latest binary clears update prompt');
    assert.equal(await updatedPage.locator('.app-update-banner').count(), 0, 'Installing latest binary clears reminder');
    await updated.close();
  }
  console.log('PASS: release publication, immutable downloads, version guards, both APIs, live update popup, download reminder, later, foreground checks, and notification clearance after installation.');
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  await new Promise(resolve => server.exitCode !== null ? resolve() : server.once('exit', resolve));
  for (const [file, contents] of generated) await writeFile(file, contents);
  await rm(work, { recursive: true, force: true });
}
