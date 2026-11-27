import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import sharp from 'sharp';

const work = await mkdtemp(path.join(tmpdir(), 'assets-profile-'));
const nextDistPath = await mkdtemp(path.join(process.cwd(), '.next-profile-test-'));
const nextDistDir = path.basename(nextDistPath);
const databasePath = path.join(work, 'assets.sqlite');
const legacyDatabase = new Database(databasePath);
legacyDatabase.exec(`create table user_profiles (
  user_id text primary key references users(id) on delete cascade,
  avatar text not null default '', about text not null default '',
  job_title text not null default '', department text not null default '',
  location text not null default '', phone text not null default '', updated_at text not null
)`);
legacyDatabase.close();
const origin = `http://127.0.0.1:${45000 + Math.floor(Math.random() * 1000)}`;
const password = 'Profile-Smoke-7!';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', new URL(origin).port, '-H', '127.0.0.1'], {
  cwd: process.cwd(),
  env: { ...process.env, ASSETS_TEST_DIST_DIR: nextDistDir, ASSETS_DB_PATH: databasePath,
    ASSETS_HTTP_ORIGINS: origin, AUTH_SECRET: 'profile-smoke-secret-at-least-32-characters',
    ASSETS_ADMIN_EMAIL: 'admin@example.test', ASSETS_ADMIN_PASSWORD: password,
    SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' },
  stdio: ['ignore', 'ignore', 'inherit'],
});
let database;
let browser;
async function login(email) {
  const response = await fetch(`${origin}/api/auth/login`, { method: 'POST',
    headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  assert.equal(response.status, 200);
  const result = await response.json();
  return { cookie: response.headers.get('set-cookie').split(';')[0], welcomeAfterLogin: result.welcomeAfterLogin };
}
const get = cookie => fetch(`${origin}/api/profile`, { headers: { cookie } });
const put = (cookie, body) => fetch(`${origin}/api/profile`, { method: 'PUT',
  headers: { cookie, origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

try {
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
    try { if ((await fetch(`${origin}/login`)).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(ready, 'Server should start.');
  assert.equal((await get('')).status, 401);
  const adminLogin = await login('admin@example.test');
  const adminCookie = adminLogin.cookie;
  assert.equal(adminLogin.welcomeAfterLogin, true);
  database = new Database(databasePath);
  const companyId = database.prepare('select id from companies').pluck().get();
  const now = new Date().toISOString();
  database.prepare(`insert into users
    (id,company_id,first_name,last_name,email,role,status,password_hash,must_change_password,email_verified_at,created_at,updated_at)
    values ('viewer',?,'Test','Viewer','viewer@example.test','read_only','active',?,0,?,?,?)`)
    .run(companyId, bcrypt.hashSync(password, 4), now, now, now);
  const viewerLogin = await login('viewer@example.test');
  const viewerCookie = viewerLogin.cookie;
  assert.equal(viewerLogin.welcomeAfterLogin, true);
  const profile = await (await get(viewerCookie)).json();
  assert.equal(profile.welcomeVideoEnabled, true);
  const avatar = `data:image/png;base64,${(await sharp({ create: { width: 192, height: 192, channels: 4, background: '#665cf6' } }).png().toBuffer()).toString('base64')}`;
  const update = { ...profile, avatar, about: 'I help the team manage inventory.', jobTitle: 'IT analyst',
    department: 'Technology', location: 'Sydney', phone: '+61 400 123 456', welcomeVideoEnabled: false,
    id: 'someone-else', role: 'company_admin', email: 'changed@example.test' };
  assert.equal((await put(viewerCookie, update)).status, 200);
  const saved = await (await get(viewerCookie)).json();
  assert.equal(saved.about, update.about);
  assert.equal(saved.avatar, avatar);
  assert.equal(saved.welcomeVideoEnabled, false);
  assert.equal(saved.role, 'read_only');
  assert.equal(saved.email, 'viewer@example.test');
  const adminProfile = await (await get(adminCookie)).json();
  assert.equal(adminProfile.about, '');
  assert.equal(adminProfile.welcomeVideoEnabled, true);
  assert.equal((await login('viewer@example.test')).welcomeAfterLogin, false);
  assert.equal((await put(viewerCookie, { ...saved, welcomeVideoEnabled: true })).status, 200);
  assert.equal((await (await get(viewerCookie)).json()).welcomeVideoEnabled, true);
  assert.equal((await login('viewer@example.test')).welcomeAfterLogin, true);
  assert.equal((await put(viewerCookie, { ...update, avatar: 'https://example.test/image.png' })).status, 400);
  assert.equal((await put(viewerCookie, { ...update, about: 'a'.repeat(1001) })).status, 400);
  assert.equal((await put(viewerCookie, { ...update, welcomeVideoEnabled: 'false' })).status, 400);
  assert.equal((await put(viewerCookie, { ...update, avatar: 'data:image/png;base64,aGVsbG8=' })).status, 400);
  assert.equal((await put(viewerCookie, { ...update, avatar: '' })).status, 200);
  assert.equal((await (await get(viewerCookie)).json()).avatar, '');
  database.prepare("update users set must_change_password=1 where id='viewer'").run();
  assert.equal((await get(viewerCookie)).status, 403);
  database.prepare("update users set must_change_password=0 where id='viewer'").run();
  database.prepare("update companies set status='suspended' where id=?").run(companyId);
  assert.equal((await put(viewerCookie, update)).status, 403);
  database.prepare("update companies set status='active' where id=?").run(companyId);
  assert.equal((await fetch(`${origin}/profile`, { headers: { cookie: viewerCookie } })).status, 200);

  if (process.env.PROFILE_TEST_BROWSER_CHANNEL) {
    const { chromium } = await import('playwright');
    browser = await chromium.launch({ channel: process.env.PROFILE_TEST_BROWSER_CHANNEL, headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
    await context.addInitScript(() => localStorage.setItem('assets-theme', 'dark'));
    await context.addCookies([{ name: 'asset_session', value: viewerCookie.split('=')[1], url: origin }]);
    const page = await context.newPage();
    await page.goto(`${origin}/profile`);
    const welcomeVideo = page.getByRole('checkbox', { name: 'Play the welcome video after sign-in' });
    assert.equal(await welcomeVideo.isChecked(), false);
    await welcomeVideo.check();
    await page.getByLabel('Choose profile photo or logo').setInputFiles('public/logo.png');
    await page.getByRole('img', { name: 'Your profile photo or logo' }).waitFor();
    await page.getByLabel('Job title', { exact: true }).fill('Inventory specialist');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Your profile has been saved.' }).waitFor();
    await page.getByRole('link', { name: 'Open your profile' }).getByText('Test Viewer').waitFor();
    assert.ok((await (await get(viewerCookie)).json()).avatar.startsWith('data:image/png;base64,'));
    if (process.env.PROFILE_TEST_SCREENSHOT) await page.screenshot({ path: process.env.PROFILE_TEST_SCREENSHOT, fullPage: true });
    await page.reload();
    assert.equal(await page.getByLabel('Job title', { exact: true }).inputValue(), 'Inventory specialist');
    assert.equal(await welcomeVideo.isChecked(), true);
    await welcomeVideo.uncheck();
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Your profile has been saved.' }).waitFor();
    await page.reload();
    assert.equal(await welcomeVideo.isChecked(), false);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('dialog').getByRole('link', { name: 'My profile', exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Mobile page should not overflow.');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${origin}/welcome`);
    await page.getByRole('heading', { name: 'Welcome to Asset Management' }).waitFor();
    const welcomeVideoElement = page.locator('video');
    assert.equal(await welcomeVideoElement.isVisible(), true);
    assert.equal(await welcomeVideoElement.evaluate(video => video.controls), false, 'The browser timeline is hidden.');
    assert.equal(await page.getByRole('button', { name: 'Play welcome video' }).isVisible(), true, 'Reduced motion offers manual playback.');
    assert.equal(await page.getByRole('button', { name: 'Skip to workspace' }).isVisible(), true);
    assert.equal(new URL(page.url()).pathname, '/welcome');
    await page.getByRole('button', { name: 'Play welcome video' }).click();
    await page.waitForFunction(() => {
      const video = document.querySelector('video');
      return video && video.readyState >= 2 && !video.paused;
    });
    const screenshotDirectory = path.join(process.cwd(), '.agent-evidence', 'screenshots', 'welcome-video');
    await mkdir(screenshotDirectory, { recursive: true });
    for (const [width, height] of [[1440, 900], [768, 1024], [375, 812]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const bounds = await welcomeVideoElement.boundingBox();
      assert.equal(Math.round(bounds.width), width, 'Video fills the browser width.');
      assert.equal(Math.round(bounds.height), height, 'Video fills the browser height.');
      await page.screenshot({ path: path.join(screenshotDirectory, `welcome-${width}.png`) });
    }
    if (process.env.WELCOME_TEST_SCREENSHOT) await page.screenshot({ path: process.env.WELCOME_TEST_SCREENSHOT, fullPage: true });

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.route('**/first-login-welcome.mp4', route => route.abort());
    await page.goto(`${origin}/welcome`);
    await page.getByRole('status').filter({ hasText: 'The video could not be loaded.' }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/welcome');
    await page.getByRole('button', { name: 'Skip to workspace' }).click();
    await page.waitForURL('**/assets');
  }
  console.log('Profile preferences, persistence, image validation, identity protection and account isolation passed.');
} finally {
  await browser?.close();
  if (process.platform === 'win32') {
    try { execFileSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  } else { server.kill('SIGTERM'); }
  await new Promise(resolve => {
    if (server.exitCode !== null || server.signalCode !== null) return resolve();
    const timeout = setTimeout(resolve, 5000);
    server.once('exit', () => { clearTimeout(timeout); resolve(); });
  });
  database?.close();
  await rm(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
  await rm(nextDistPath, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
}
