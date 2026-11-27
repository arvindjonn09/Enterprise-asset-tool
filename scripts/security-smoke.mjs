import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';

const work = await mkdtemp(path.join(tmpdir(), 'assets-security-'));
const port = 41000 + Math.floor(Math.random() * 1000);
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    AUTH_SECRET: 'security-smoke-auth-secret-32-characters',
    ASSETS_ADMIN_EMAIL: 'security@example.test',
    ASSETS_ADMIN_PASSWORD: 'Correct-Horse-7!',
    ASSETS_DB_PATH: path.join(work, 'assets.sqlite'),
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      if ((await fetch(`${origin}/login`)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Test server did not start.');
}

try {
  await waitForServer();
  const page = await fetch(`${origin}/login`);
  const pageHtml = await page.text();
  const csp = page.headers.get('content-security-policy') || '';
  const nonce = csp.match(/script-src[^;]*'nonce-([^']+)'/)?.[1];
  assert.ok(nonce);
  assert.match(pageHtml, new RegExp(`nonce=["']${nonce}["']`));
  assert.doesNotMatch(csp.match(/script-src[^;]*/)?.[0] || '', /unsafe-inline/);

  const oversized = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ email: `${'x'.repeat(70 * 1024)}@example.test`, password: 'wrong' }),
  });
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).error, 'Request body is too large.');

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ email: 'security@example.test', password: 'wrong' }),
    });
    assert.equal(response.status, 401);
  }

  const blocked = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ email: 'security@example.test', password: 'wrong' }),
  });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);

  const malformedOrigin = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', referer: 'not a URL' },
    body: '{}',
  });
  assert.equal(malformedOrigin.status, 403);

  const database = new Database(path.join(work, 'assets.sqlite'));
  database.exec('drop table login_attempts');
  database.close();
  const internalFailure = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ email: 'other@example.test', password: 'wrong' }),
  });
  const internalBody = await internalFailure.json();
  assert.equal(internalFailure.status, 500);
  assert.equal(internalBody.error, 'Unable to login.');
  assert.ok(internalBody.requestId);
  assert.doesNotMatch(JSON.stringify(internalBody), /login_attempts|sqlite/i);
  console.log('Security smoke test passed.');
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    await new Promise((resolve) => {
      server.once('exit', resolve);
      server.kill('SIGTERM');
    });
  }
  await rm(work, { recursive: true, force: true });
}
