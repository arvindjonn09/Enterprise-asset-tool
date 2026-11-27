import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const work = await mkdtemp(path.join(tmpdir(), 'assets-backup-'));
const sourcePath = path.join(work, 'source.sqlite');
const backupDir = path.join(work, 'backup');
const startupRestoredPath = path.join(work, 'startup-restored.sqlite');

try {
  const source = new Database(sourcePath);
  source.exec(`
    create table proof (value text not null);
    insert into proof values ('version-0');
    create table companies (id text primary key);
    create table users (id text primary key);
    create table sessions (id text primary key);
    create table assets (id text primary key);
    create table schema_migrations (name text primary key, version integer not null);
    insert into schema_migrations values ('asset-management', 4);
  `);
  source.close();

  for (let day = 0; day < 50; day += 1) {
    const changed = new Database(sourcePath);
    changed.prepare('update proof set value=?').run(`version-${day}`);
    changed.close();
    runBackup(new Date(Date.UTC(2026, 6, 1 + day, day % 24)).toISOString());
  }

  const latest = path.join(backupDir, 'latest.sqlite');
  const manifest = JSON.parse(await readFile(path.join(backupDir, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.retention, { hourly: 48, daily: 30 });
  assert.equal(manifest.hourly.length, 48);
  assert.equal(manifest.daily.length, 30);
  assert.equal(manifest.latest.integrity, 'ok');
  assert.equal(manifest.latest.schemaVersion, 4);
  assert.equal(manifest.latest.sha256, crypto.createHash('sha256').update(await readFile(latest)).digest('hex'));
  if (process.platform !== 'win32') assert.equal((await stat(latest)).mode & 0o777, 0o600);
  assert.ok(!(await readdir(backupDir)).some((name) => name.endsWith('.partial')));

  execFileSync(process.execPath, ['scripts/check-backup.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, ASSETS_BACKUP_DIR: backupDir },
    stdio: 'ignore',
  });

  const manual = path.join(backupDir, 'manual', 'manual.sqlite');
  await copyFile(latest, manual);
  const restoreSources = [
    latest,
    path.join(backupDir, 'hourly', manifest.hourly[0]),
    path.join(backupDir, 'daily', manifest.daily[0]),
    manual,
  ];
  for (const [index, sourceBackup] of restoreSources.entries()) {
    const restoredPath = path.join(work, `restored-${index}.sqlite`);
    execFileSync(process.execPath, ['scripts/restore.mjs', sourceBackup, restoredPath], {
      cwd: process.cwd(),
      stdio: 'ignore',
    });
    const restored = new Database(restoredPath, { readonly: true });
    assert.match(restored.prepare('select value from proof').pluck().get(), /^version-/);
    assert.equal(restored.pragma('integrity_check', { simple: true }), 'ok');
    restored.close();
  }

  const beforeFailure = crypto.createHash('sha256').update(await readFile(latest)).digest('hex');
  const corruptSource = path.join(work, 'corrupt.sqlite');
  await writeFile(corruptSource, 'not a sqlite database');
  assert.throws(() => execFileSync(process.execPath, ['scripts/backup.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, ASSETS_DB_PATH: corruptSource, ASSETS_BACKUP_DIR: backupDir },
    stdio: 'ignore',
  }));
  assert.equal(crypto.createHash('sha256').update(await readFile(latest)).digest('hex'), beforeFailure);
  assert.ok(!(await readdir(backupDir)).some((name) => name.endsWith('.partial')));

  await copyFile(latest, path.join(backupDir, 'manual', 'restore-pending.sqlite'));
  const oldDatabase = new Database(startupRestoredPath);
  oldDatabase.exec("create table old_proof (value text not null); insert into old_proof values ('old')");
  oldDatabase.close();
  execFileSync(process.execPath, ['scripts/apply-pending-restore.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, ASSETS_DB_PATH: startupRestoredPath, ASSETS_ADMIN_BACKUP_DIR: path.join(backupDir, 'manual') },
    stdio: 'ignore',
  });
  const startupRestored = new Database(startupRestoredPath, { readonly: true });
  assert.equal(startupRestored.prepare('select value from proof').pluck().get(), 'version-49');
  assert.equal(startupRestored.pragma('integrity_check', { simple: true }), 'ok');
  startupRestored.close();
  const originals = (await readdir(work)).filter((name) => name.startsWith('startup-restored.sqlite.restore-previous-'));
  assert.equal(originals.length, 1);
  const original = new Database(path.join(work, originals[0]), { readonly: true });
  assert.equal(original.prepare('select value from old_proof').pluck().get(), 'old');
  original.close();

  const compose = await readFile('docker-compose.yml', 'utf8');
  assert.match(compose, /assets-backups:\/app\/backup/);
  assert.match(compose, /scripts\/worker-loop\.mjs", "backup"/);
  assert.match(compose, /ASSETS_BACKUP_HOURLY_COUNT: 48/);
  assert.match(compose, /ASSETS_BACKUP_DAILY_COUNT: 30/);
  for (const config of ['deploy/nginx.conf', 'deploy/nginx-local.conf']) {
    const nginx = await readFile(config, 'utf8');
    assert.match(nginx, /location = \/api\/settings\/restore\s*\{[^}]*client_max_body_size 101m;/s);
  }
  console.log('Rolling backup, retention, restore, and failure smoke test passed.');
} finally {
  await rm(work, { recursive: true, force: true });
}

function runBackup(date) {
  execFileSync(process.execPath, ['scripts/backup.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, ASSETS_DB_PATH: sourcePath, ASSETS_BACKUP_DIR: backupDir, ASSETS_BACKUP_NOW: date },
    stdio: 'ignore',
  });
}
