// Smoke test for scripts/instance-admin.mjs.
// Creates a disposable database it owns (mkdtemp + ASSETS_DB_PATH) and never
// touches a real database (AGENTS.md test-isolation rule).

import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, 'instance-admin.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'instance-admin-smoke-'));
const dbPath = path.join(tmpDir, 'assets.sqlite');
let failures = 0;

function check(name, condition, detail) {
  if (condition) {
    process.stdout.write(`  ok   ${name}\n`);
  } else {
    failures += 1;
    process.stdout.write(`  FAIL ${name}${detail ? ` — ${detail}` : ''}\n`);
  }
}

function run(args) {
  return execFileSync('node', [cli, ...args], {
    env: { ...process.env, ASSETS_DB_PATH: dbPath },
    encoding: 'utf8',
  });
}

function seed() {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  const now = new Date().toISOString();
  db.exec(`
    create table companies (
      id text primary key, name text not null, slug text not null unique,
      status text not null default 'active', created_at text not null, updated_at text not null
    );
    create table users (
      id text primary key, company_id text, first_name text not null, last_name text not null,
      email text not null unique, role text not null, status text not null default 'active',
      created_at text not null, updated_at text not null
    );
    create table assets (
      id text primary key, company_id text not null, name text not null,
      status text not null default 'Active', created_at text not null, updated_at text not null
    );
    create table audit_logs (
      id text primary key, company_id text, actor_user_id text, action text not null,
      target_type text, target_id text, ip_address text, metadata text, created_at text not null
    );
  `);
  const companyId = 'company_test';
  db.prepare('insert into companies (id,name,slug,status,created_at,updated_at) values (?,?,?,?,?,?)').run(
    companyId, 'Test Organisation', 'organisation', 'active', now, now,
  );
  const user = (suffix, status) =>
    db.prepare(
      'insert into users (id,company_id,first_name,last_name,email,role,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)',
    ).run(`user_${suffix}`, companyId, 'A', 'B', `${suffix}@example.com`, 'engineer', status, now, now);
  user('active1', 'active');
  user('active2', 'active');
  user('inactive1', 'inactive'); // must NOT count toward activeUsers
  const asset = (suffix, status) =>
    db.prepare('insert into assets (id,company_id,name,status,created_at,updated_at) values (?,?,?,?,?,?)').run(
      `asset_${suffix}`, companyId, `Asset ${suffix}`, status, now, now,
    );
  asset('a', 'Active');
  asset('b', 'In Repair');
  asset('c', 'Disposed'); // excluded from managedAssets
  asset('d', 'Decommissioned'); // excluded from managedAssets
  db.close();
  return { companyId };
}

function readCompany() {
  const db = new Database(dbPath, { readonly: true });
  const row = db.prepare('select status from companies where slug = ?').get('organisation');
  db.close();
  return row;
}

function countAudit(action) {
  const db = new Database(dbPath, { readonly: true });
  const row = db.prepare('select count(*) as n from audit_logs where action = ?').get(action);
  db.close();
  return row.n;
}

try {
  process.stdout.write('instance-admin smoke\n');
  seed();

  // usage
  const usageOut = JSON.parse(run(['usage', '--json']));
  check('usage.managedAssets excludes Disposed/Decommissioned', usageOut.managedAssets === 2, `got ${usageOut.managedAssets}`);
  check('usage.activeUsers counts only active', usageOut.activeUsers === 2, `got ${usageOut.activeUsers}`);
  check('usage.dbBytes is positive', usageOut.dbBytes > 0, `got ${usageOut.dbBytes}`);

  // suspend
  run(['suspend']);
  check('suspend sets status=suspended', readCompany().status === 'suspended');
  check('suspend writes one ops_suspend audit row', countAudit('ops_suspend') === 1);

  // suspend again is a no-op (idempotent, no second audit row)
  run(['suspend']);
  check('suspend is idempotent (no extra audit row)', countAudit('ops_suspend') === 1);

  // resume
  run(['resume']);
  check('resume sets status=active', readCompany().status === 'active');
  check('resume writes one ops_resume audit row', countAudit('ops_resume') === 1);

  // unknown command exits non-zero
  let unknownFailed = false;
  try { run(['bogus']); } catch { unknownFailed = true; }
  check('unknown command exits non-zero', unknownFailed);

  // not-yet commands exit non-zero
  let tokenFailed = false;
  try { run(['create-token']); } catch { tokenFailed = true; }
  check('create-token reports not-yet (non-zero)', tokenFailed);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

if (failures > 0) {
  process.stderr.write(`\n${failures} check(s) failed.\n`);
  process.exit(1);
}
process.stdout.write('\nAll checks passed.\n');
