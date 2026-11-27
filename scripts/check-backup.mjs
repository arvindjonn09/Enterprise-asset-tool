import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import { helpSnapshotDirectory, validateHelpFiles } from '../src/lib/database/help-files-backup.mjs';

const backupDir = process.env.ASSETS_BACKUP_DIR || path.join(process.cwd(), 'data', 'backup');
const maxAgeMinutes = Number(process.env.ASSETS_BACKUP_MAX_AGE_MINUTES || 3);
if (!Number.isFinite(maxAgeMinutes) || maxAgeMinutes <= 0) throw new Error('ASSETS_BACKUP_MAX_AGE_MINUTES must be positive.');
const latest = path.join(backupDir, 'latest.sqlite');
const manifest = JSON.parse(await readFile(path.join(backupDir, 'manifest.json'), 'utf8'));
const age = Date.now() - (await stat(latest)).mtimeMs;
if (age > maxAgeMinutes * 60 * 1000) throw new Error('The latest database backup is stale.');

const backup = new Database(latest, { readonly: true, fileMustExist: true });
try {
  await validateHelpFiles(backup, helpSnapshotDirectory(latest), true);
  const integrity = backup.pragma('integrity_check', { simple: true });
  if (integrity !== 'ok') throw new Error(`Latest backup integrity check failed: ${integrity}`);
  const schemaVersion = backup.prepare("select version from schema_migrations where name='asset-management'").pluck().get() || 0;
  if (schemaVersion !== manifest.latest?.schemaVersion) throw new Error('Backup manifest schema version does not match latest.sqlite.');
} finally {
  backup.close();
}

