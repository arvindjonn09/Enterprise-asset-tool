import crypto from 'node:crypto';
import { chmod, copyFile, link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import { helpFilesDirectory, helpSnapshotDirectory, snapshotHelpFiles } from '../src/lib/database/help-files-backup.mjs';

const databasePath = process.env.ASSETS_DB_PATH || path.join(process.cwd(), 'data', 'assets.sqlite');
const backupDir = process.env.ASSETS_BACKUP_DIR || path.join(path.dirname(databasePath), 'backup');
const hourlyCount = positiveInteger('ASSETS_BACKUP_HOURLY_COUNT', 48);
const dailyCount = positiveInteger('ASSETS_BACKUP_DAILY_COUNT', 30);
const now = process.env.ASSETS_BACKUP_NOW ? new Date(process.env.ASSETS_BACKUP_NOW) : new Date();
if (Number.isNaN(now.getTime())) throw new Error('ASSETS_BACKUP_NOW must be a valid date.');

const hourlyDir = path.join(backupDir, 'hourly');
const dailyDir = path.join(backupDir, 'daily');
const manualDir = path.join(backupDir, 'manual');
const latest = path.join(backupDir, 'latest.sqlite');
const partial = `${latest}.partial`;

await Promise.all([
  mkdir(hourlyDir, { recursive: true, mode: 0o700 }),
  mkdir(dailyDir, { recursive: true, mode: 0o700 }),
  mkdir(manualDir, { recursive: true, mode: 0o700 }),
]);
await cleanupPartial(partial);

try {
  const source = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    await source.backup(partial);
  } finally {
    source.close();
  }

  const candidate = new Database(partial, { fileMustExist: true });
  let schemaVersion = 0;
  try {
    candidate.pragma('journal_mode = DELETE');
    const integrity = candidate.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') throw new Error(`Backup integrity check failed: ${integrity}`);
    await snapshotHelpFiles(candidate, helpFilesDirectory(databasePath), latest);
    schemaVersion = candidate.prepare("select version from schema_migrations where name='asset-management'").pluck().get() || 0;
  } finally {
    candidate.close();
  }

  await chmod(partial, 0o600);
  await rename(partial, latest);
  await cleanupSidecars(partial);

  const iso = now.toISOString();
  await snapshotOnce(latest, path.join(hourlyDir, `assets-${iso.slice(0, 13)}-00-00Z.sqlite`));
  await snapshotOnce(latest, path.join(dailyDir, `assets-${iso.slice(0, 10)}.sqlite`));
  const hourly = await retain(hourlyDir, hourlyCount);
  const daily = await retain(dailyDir, dailyCount);
  const latestStat = await stat(latest);
  const sha256 = crypto.createHash('sha256').update(await readFile(latest)).digest('hex');
  const manifest = {
    latest: { file: 'latest.sqlite', createdAt: iso, size: latestStat.size, sha256, schemaVersion, integrity: 'ok' },
    retention: { hourly: hourlyCount, daily: dailyCount },
    hourly,
    daily,
  };
  const manifestPartial = path.join(backupDir, 'manifest.json.partial');
  await writeFile(manifestPartial, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  await rename(manifestPartial, path.join(backupDir, 'manifest.json'));
  console.log(latest);
} catch (error) {
  await cleanupPartial(partial);
  throw error;
}

function positiveInteger(name, fallback) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer.`);
  return value;
}

async function cleanupSidecars(filePath) {
  await Promise.all([rm(`${filePath}-shm`, { force: true }), rm(`${filePath}-wal`, { force: true })]);
}

async function cleanupPartial(filePath) {
  await Promise.all([rm(filePath, { force: true }), cleanupSidecars(filePath)]);
}

async function snapshotOnce(source, destination) {
  try {
    await link(source, destination);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      const snapshot = new Database(destination, { readonly: true, fileMustExist: true });
      try { await snapshotHelpFiles(snapshot, helpSnapshotDirectory(source), destination, true); }
      finally { snapshot.close(); }
      return;
    }
    if (!(error instanceof Error) || !('code' in error) || !['EXDEV', 'EPERM', 'ENOSYS'].includes(String(error.code))) throw error;
    await copyFile(source, destination, 0x1);
  }
  await chmod(destination, 0o600);
  const snapshot = new Database(destination, { readonly: true, fileMustExist: true });
  try { await snapshotHelpFiles(snapshot, helpSnapshotDirectory(source), destination, true); }
  finally { snapshot.close(); }
}

async function retain(directory, count) {
  const names = (await readdir(directory)).filter((name) => /^assets-.*\.sqlite$/.test(name)).sort();
  for (const name of names.slice(0, Math.max(0, names.length - count))) await rm(path.join(directory, name));
  return names.slice(-count);
}


