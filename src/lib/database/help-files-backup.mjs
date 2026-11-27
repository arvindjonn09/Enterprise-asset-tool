import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, copyFile, link, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const helpFilesDirectory = (databasePath) => path.join(path.dirname(databasePath), 'help-resources');
export const helpSnapshotDirectory = (backupPath) => `${backupPath}.help-resources`;

function references(db) {
  if (!db.prepare("select 1 from sqlite_master where type='table' and name='help_resource_items'").get()) return [];
  return db.prepare("select storage_name,size from help_resource_items where kind='file'").all().map((row) => {
    if (!uuid.test(row.storage_name) || !Number.isSafeInteger(row.size) || row.size < 1) throw new Error('Invalid documentation file metadata in backup.');
    return row;
  });
}

async function directory(directoryPath, create = false) {
  if (create) await mkdir(directoryPath, { recursive: true, mode: 0o700 });
  const info = await lstat(directoryPath);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Documentation storage must be a real directory.');
}

async function digest(filePath, size) {
  const info = await lstat(filePath);
  if (!info.isFile() || info.isSymbolicLink() || info.size !== size) throw new Error('Documentation file is missing, unsafe or has an incorrect size.');
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function copyImmutable(source, destination, size, expected, shareSnapshot = false) {
  try {
    if (await digest(destination, size) !== expected) throw new Error('Refusing to overwrite a conflicting documentation file.');
    return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const partial = `${destination}.${crypto.randomUUID()}.partial`;
  try {
    if (shareSnapshot) {
      try { await link(source, partial); }
      catch (error) {
        if (!['EXDEV', 'EPERM', 'ENOSYS'].includes(error.code)) throw error;
        await copyFile(source, partial, 1);
      }
    } else await copyFile(source, partial, 1);
    await chmod(partial, 0o600);
    if (await digest(partial, size) !== expected) throw new Error('Documentation file changed while being copied.');
    try { await link(partial, destination); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (await digest(destination, size) !== expected) throw new Error('Refusing to overwrite a conflicting documentation file.');
    }
  } finally { await rm(partial, { force: true }); }
}

export async function snapshotHelpFiles(db, sourceDirectory, backupPath, shareSnapshot = false) {
  const files = references(db);
  if (!files.length) return;
  await directory(sourceDirectory);
  const target = helpSnapshotDirectory(backupPath);
  await directory(target, true);
  for (const file of files) {
    const source = path.join(sourceDirectory, file.storage_name);
    const hash = await digest(source, file.size);
    await copyImmutable(source, path.join(target, file.storage_name), file.size, hash, shareSnapshot);
    const hashPath = path.join(target, `${file.storage_name}.sha256`);
    try { await writeFile(hashPath, `${hash}\n`, { flag: 'wx', mode: 0o600 }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const info = await lstat(hashPath);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 128) throw new Error('Unsafe documentation checksum.');
      if ((await readFile(hashPath, 'utf8')).trim() !== hash) throw new Error('Documentation snapshot checksum conflicts.');
    }
  }
}

export async function validateHelpFiles(db, directoryPath, checksums = false) {
  const files = references(db);
  if (!files.length) return [];
  await directory(directoryPath);
  const validated = [];
  for (const file of files) {
    const hash = await digest(path.join(directoryPath, file.storage_name), file.size);
    if (checksums) {
      const checksumPath = path.join(directoryPath, `${file.storage_name}.sha256`);
      const info = await lstat(checksumPath);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 128) throw new Error('Unsafe documentation checksum.');
      if ((await readFile(checksumPath, 'utf8')).trim() !== hash) throw new Error('Documentation snapshot checksum mismatch.');
    }
    validated.push({ ...file, hash });
  }
  return validated;
}

export async function restoreHelpFiles(db, backupPath, destinationDirectory) {
  const source = helpSnapshotDirectory(backupPath);
  const files = await validateHelpFiles(db, source, true);
  if (!files.length) return;
  await directory(destinationDirectory, true);
  // Validate every existing destination before copying any missing files.
  for (const file of files) {
    try {
      if (await digest(path.join(destinationDirectory, file.storage_name), file.size) !== file.hash) throw new Error('Refusing to overwrite a conflicting documentation file.');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const file of files) await copyImmutable(path.join(source, file.storage_name), path.join(destinationDirectory, file.storage_name), file.size, file.hash);
}
