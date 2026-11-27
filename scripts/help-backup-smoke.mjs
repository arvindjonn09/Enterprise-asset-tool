import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { helpFilesDirectory, helpSnapshotDirectory, restoreHelpFiles, snapshotHelpFiles, validateHelpFiles } from '../src/lib/database/help-files-backup.mjs';

// All bytes and metadata exist only in this newly-created disposable directory.
const work = await mkdtemp(path.join(tmpdir(), 'assets-help-backup-'));
const sourcePath = path.join(work, 'source', 'assets.sqlite');
await mkdir(path.dirname(sourcePath));
const source = new Database(sourcePath);
try {
  source.exec("create table help_resource_items (storage_name text,size integer,kind text); create table schema_migrations (name text,version integer); insert into schema_migrations values ('asset-management',11)");
  const name = crypto.randomUUID();
  const bytes = Buffer.from('isolated documentation backup test');
  await mkdir(helpFilesDirectory(sourcePath));
  await writeFile(path.join(helpFilesDirectory(sourcePath), name), bytes);
  source.prepare('insert into help_resource_items values (?,?,?)').run(name, bytes.length, 'file');
  const backupDir = path.join(work, 'backup');
  execFileSync(process.execPath, ['scripts/backup.mjs'], { env: { ...process.env, ASSETS_DB_PATH: sourcePath, ASSETS_BACKUP_DIR: backupDir }, stdio: 'pipe' });
  const latest = path.join(backupDir, 'latest.sqlite');
  const saved = new Database(latest, { readonly: true });
  try {
    await validateHelpFiles(saved, helpSnapshotDirectory(latest), true);
    const restoredPath = path.join(work, 'restored', 'assets.sqlite');
    execFileSync(process.execPath, ['scripts/restore.mjs', latest, restoredPath], { stdio: 'pipe' });
    assert.deepEqual(await readFile(path.join(helpFilesDirectory(restoredPath), name)), bytes);
    assert.throws(() => execFileSync(process.execPath, ['scripts/restore.mjs', latest, restoredPath], { stdio: 'pipe' }));
    const conflict = path.join(work, 'conflict');
    await mkdir(conflict);
    await writeFile(path.join(conflict, name), Buffer.alloc(bytes.length, 65));
    await assert.rejects(restoreHelpFiles(saved, latest, conflict), /overwrite/);
    assert.deepEqual(await readFile(path.join(conflict, name)), Buffer.alloc(bytes.length, 65));
    await writeFile(path.join(helpSnapshotDirectory(latest), name), Buffer.alloc(bytes.length, 66));
    await assert.rejects(validateHelpFiles(saved, helpSnapshotDirectory(latest), true), /checksum/);
    await assert.rejects(restoreHelpFiles(saved, latest, path.join(work, 'corrupt-destination')), /checksum/);
  } finally { saved.close(); }
  source.prepare('update help_resource_items set storage_name=?').run('../outside');
  await assert.rejects(snapshotHelpFiles(source, helpFilesDirectory(sourcePath), path.join(work, 'unsafe.sqlite')), /metadata/);
  source.prepare('delete from help_resource_items').run();
  await validateHelpFiles(source, path.join(work, 'absent'), true);
  console.log('Documentation backup snapshots, isolated CLI restore, conflicts, checksums and path rejection passed.');
} finally {
  source.close();
  const resolved = path.resolve(work);
  assert.ok(resolved.startsWith(path.resolve(tmpdir()) + path.sep) && path.basename(resolved).startsWith('assets-help-backup-'));
  await rm(resolved, { recursive: true, force: true });
}
