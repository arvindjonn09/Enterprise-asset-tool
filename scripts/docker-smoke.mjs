import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(`${process.cwd()}/package.json`);
const Database = require('better-sqlite3');
const db = new Database(process.env.ASSETS_DB_PATH, { readonly: true, fileMustExist: true });
assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
assert.ok(db.prepare('select 1 from users where lower(email)=? and role=?')
  .get(process.env.ASSETS_ADMIN_EMAIL.toLowerCase(), 'company_admin'));
if (process.env.ASSETS_EXPECT_FRESH === 'true') {
  assert.equal(db.prepare('select count(*) as count from assets').get().count, 0);
  assert.equal(db.prepare('select count(*) as count from users').get().count, 1);
  assert.equal(db.prepare('select count(*) as count from companies').get().count, 1);
}
db.close();
const origin = 'http://localhost:3210';
assert.equal((await fetch(`${origin}/api/health/live`)).status, 200);
assert.equal((await fetch(`${origin}/api/health/ready`)).status, 200);
const page = await fetch(`${origin}/login`);
assert.equal(page.status, 200);
assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
assert.match(page.headers.get('content-security-policy'), /nonce-/);
const html = await page.text();
const staticPath = html.match(/src="([^" ]*\/_next\/static\/[^" ]+\.js)"/)?.[1];
assert.ok(staticPath, 'Login page references a JavaScript bundle');
assert.equal((await fetch(new URL(staticPath, origin))).status, 200);
const body = JSON.stringify({ email: process.env.ASSETS_ADMIN_EMAIL, password: process.env.ASSETS_ADMIN_PASSWORD });
assert.equal((await fetch(`${origin}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.example' }, body,
})).status, 403);
const login = await fetch(`${origin}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body,
});
assert.equal(login.status, 200, await login.clone().text());
const cookie = login.headers.get('set-cookie');
assert.match(cookie, /HttpOnly/i);
assert.match(cookie, /Secure/i);
assert.match(cookie, /SameSite=lax/i);
assert.equal((await fetch(`${origin}/assets`, { headers: { Cookie: cookie.split(';')[0] }, redirect: 'manual' })).status, 200);
const logout = await fetch(`${origin}/api/auth/logout`, {
  method: 'POST', headers: { Origin: origin, Cookie: cookie.split(';')[0] },
});
assert.equal(logout.status, 200);
console.log('Docker smoke passed: database integrity, administrator, health, static bundle, login, authenticated page, logout, and CSRF.');
