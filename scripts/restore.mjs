import { access, chmod, link, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import { helpFilesDirectory, restoreHelpFiles } from '../src/lib/database/help-files-backup.mjs';

const [backupPath, destinationPath] = process.argv.slice(2);
if (!backupPath || !destinationPath) throw new Error('Usage: npm run restore -- <backup.sqlite> <new-database.sqlite>');

try {
  await access(destinationPath);
  throw new Error(`Refusing to overwrite existing database: ${destinationPath}`);
} catch (error) {
  if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
}

await mkdir(path.dirname(destinationPath), { recursive: true, mode: 0o700 });
const partial = `${destinationPath}.restore-partial`;
try {
  const backup = new Database(backupPath, { readonly: true, fileMustExist: true });
  try {
    const integrity = backup.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') throw new Error(`Source backup integrity check failed: ${integrity}`);
    await restoreHelpFiles(backup, backupPath, helpFilesDirectory(destinationPath));
    await backup.backup(partial);
  } finally {
    backup.close();
  }
  await chmod(partial, 0o600);
  await link(partial, destinationPath);
  await rm(partial);
  console.log(destinationPath);
} catch (error) {
  await rm(partial, { force: true });
  throw error;
}

