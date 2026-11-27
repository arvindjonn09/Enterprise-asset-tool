import { access, chmod, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import { helpFilesDirectory, validateHelpFiles } from '../src/lib/database/help-files-backup.mjs';

const databasePath = process.env.ASSETS_DB_PATH || path.join(process.cwd(), 'data', 'assets.sqlite');
const backupDir = process.env.ASSETS_ADMIN_BACKUP_DIR || path.join(path.dirname(databasePath), 'backup', 'manual');
const pending = path.join(backupDir, 'restore-pending.sqlite');
const previous = `${databasePath}.restore-previous-${Date.now()}-${crypto.randomUUID()}`;

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

if (await exists(pending)) {
  const backup = new Database(pending, { readonly: true, fileMustExist: true });
  try {
    await validateHelpFiles(backup, helpFilesDirectory(databasePath));
    const integrity = backup.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') throw new Error(`Pending restore integrity check failed: ${integrity}`);
    for (const table of ['companies', 'users', 'sessions', 'assets', 'schema_migrations']) {
      if (!backup.prepare("select 1 from sqlite_master where type='table' and name=?").get(table)) {
        throw new Error(`Pending restore is missing table: ${table}`);
      }
    }
  } finally {
    backup.close();
  }

  await mkdir(path.dirname(databasePath), { recursive: true, mode: 0o700 });
  const hadDatabase = await exists(databasePath);
  if (hadDatabase) await rename(databasePath, previous);
  const movedSidecars = [];
  try {
    for (const suffix of ['-wal', '-shm']) {
      if (await exists(`${databasePath}${suffix}`)) {
        await rename(`${databasePath}${suffix}`, `${previous}${suffix}`);
        movedSidecars.push(suffix);
      }
    }
    await rename(pending, databasePath);
    await chmod(databasePath, 0o600);
    if (hadDatabase) console.log(`Original database preserved: ${previous}`);
    console.log(`Applied pending database restore: ${databasePath}`);
  } catch (error) {
    if (await exists(databasePath)) await rename(databasePath, pending);
    for (const suffix of movedSidecars) await rename(`${previous}${suffix}`, `${databasePath}${suffix}`);
    if (hadDatabase && await exists(previous)) await rename(previous, databasePath);
    throw error;
  }
}

