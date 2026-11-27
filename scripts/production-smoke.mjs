import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const work = await mkdtemp(path.join(tmpdir(), 'assets-production-'));
const port = 42000 + Math.floor(Math.random() * 1000);
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server.js'], {
  cwd: path.join(process.cwd(), '.next', 'standalone'),
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    HOSTNAME: '127.0.0.1',
    AUTH_SECRET: 'production-smoke-auth-secret-32-characters',
    ASSETS_ADMIN_EMAIL: 'production@example.test',
    ASSETS_ADMIN_PASSWORD: 'Production-Smoke-7!',
    ASSETS_DB_PATH: path.join(work, 'assets.sqlite'),
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${origin}/login`);
      if (response.ok) return response;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Production server did not start.');
}

try {
  const response = await waitForServer();
  const html = await response.text();
  const csp = response.headers.get('content-security-policy') || '';
  const nonce = csp.match(/script-src[^;]*'nonce-([^']+)'/)?.[1];
  assert.ok(nonce);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(response.headers.get('x-request-id'));
  assert.match(response.headers.get('strict-transport-security') || '', /max-age=/);
  const scripts = html.match(/<script\b[^>]*>/g) || [];
  assert.ok(scripts.length);
  for (const script of scripts) assert.match(script, new RegExp(`nonce=["']${nonce}["']`));
  assert.equal((await fetch(`${origin}/api/health`)).status, 200);
  console.log('Production security smoke test passed.');
} finally {
  server.kill('SIGTERM');
  await rm(work, { recursive: true, force: true });
}
