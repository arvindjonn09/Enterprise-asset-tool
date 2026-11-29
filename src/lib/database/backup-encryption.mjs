// Backup envelope encryption (ADR-005).
//
// Key hierarchy:
//   KEK  — ASSETS_BACKUP_KEK (base64, 32 bytes). Held by the vendor vault
//          (hosted) or the customer (Sovereign). Optional ASSETS_BACKUP_KEK_PREVIOUS
//          lets a rotation window re-wrap the DEK without touching history.
//   DEK  — 32 random bytes generated once per instance, stored ONLY wrapped at
//          <keyDir>/dek-<idHex>.json. Every backup file is encrypted under the DEK.
//
// File format (`.enc`): 32-byte header + AES-256-GCM ciphertext + 16-byte tag.
//   header = "AMB1" (4) + dekId (16 raw) + IV (12) = 32 bytes.
//
// Losing both the KEK and the vault = unrecoverable backups by design (ADR-005).

import crypto from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const MAGIC = Buffer.from('AMB1', 'ascii'); // 4 bytes
const MAGIC_LEN = 4;
const DEK_ID_LEN = 16; // raw bytes in the header
const IV_LEN = 12; // GCM nonce
const TAG_LEN = 16; // GCM tag
export const HEADER_LEN = MAGIC_LEN + DEK_ID_LEN + IV_LEN; // 32
const KEY_LEN = 32; // AES-256
const ALG = 'aes-256-gcm';

export class BackupKeyError extends Error {}

function decodeKey(value, name) {
  if (!value) throw new BackupKeyError(`${name} is not set.`);
  let buffer;
  try {
    buffer = Buffer.from(value, 'base64');
  } catch {
    throw new BackupKeyError(`${name} is not valid base64.`);
  }
  if (buffer.length !== KEY_LEN) {
    throw new BackupKeyError(`${name} must decode to exactly ${KEY_LEN} bytes (got ${buffer.length}).`);
  }
  return buffer;
}

// Resolve the current KEK and any previous KEK from the environment (or overrides).
export function resolveKeks({ kek = process.env.ASSETS_BACKUP_KEK, kekPrevious = process.env.ASSETS_BACKUP_KEK_PREVIOUS } = {}) {
  const current = decodeKey(kek, 'ASSETS_BACKUP_KEK');
  const previous = kekPrevious ? decodeKey(kekPrevious, 'ASSETS_BACKUP_KEK_PREVIOUS') : undefined;
  return { current, previous };
}

export function generateKek() {
  return crypto.randomBytes(KEY_LEN).toString('base64');
}

function wrapDek(dek, kek) {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALG, kek, iv);
  const wrapped = Buffer.concat([cipher.update(dek), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { iv: iv.toString('base64'), wrapped: wrapped.toString('base64'), tag: tag.toString('base64') };
}

function unwrapDek(record, kek) {
  const iv = Buffer.from(record.iv, 'base64');
  const wrapped = Buffer.from(record.wrapped, 'base64');
  const tag = Buffer.from(record.tag, 'base64');
  const decipher = crypto.createDecipheriv(ALG, kek, iv);
  decipher.setAuthTag(tag);
  const dek = Buffer.concat([decipher.update(wrapped), decipher.final()]);
  if (dek.length !== KEY_LEN) throw new BackupKeyError('Unwrapped DEK has the wrong length.');
  return dek;
}

function dekRecord(idHex, dek, kek) {
  return { id: idHex, alg: 'A256GCM', ...wrapDek(dek, kek), createdAt: new Date().toISOString() };
}

async function newestDekFile(keyDir) {
  let names;
  try {
    names = await readdir(keyDir);
  } catch (error) {
    if (error && error.code === 'ENOENT') return undefined;
    throw error;
  }
  const dekFiles = names.filter((name) => /^dek-[0-9a-f]{32}\.json$/.test(name)).sort();
  if (dekFiles.length === 0) return undefined;
  // Pick the most recently created by createdAt, falling back to name order.
  let chosen;
  for (const name of dekFiles) {
    const record = JSON.parse(await readFile(path.join(keyDir, name), 'utf8'));
    if (!chosen || String(record.createdAt) > String(chosen.record.createdAt)) chosen = { name, record };
  }
  return chosen;
}

// Load the instance DEK (unwrapping with the current KEK, else the previous KEK
// and re-wrapping with the current one), or create and persist a new one.
// Returns { id, idRaw, key }.
export async function loadOrCreateDek(keyDir, keks = resolveKeks()) {
  await mkdir(keyDir, { recursive: true, mode: 0o700 });
  const existing = await newestDekFile(keyDir);
  if (existing) {
    try {
      const key = unwrapDek(existing.record, keks.current);
      return { id: existing.record.id, idRaw: Buffer.from(existing.record.id, 'hex'), key };
    } catch {
      if (!keks.previous) throw new BackupKeyError(`Cannot unwrap DEK ${existing.record.id} with ASSETS_BACKUP_KEK.`);
      const key = unwrapDek(existing.record, keks.previous); // throws if previous is also wrong
      // Rotation: re-wrap under the current KEK, keeping the same DEK and id (history untouched).
      await writeDekFile(keyDir, existing.record.id, key, keks.current);
      return { id: existing.record.id, idRaw: Buffer.from(existing.record.id, 'hex'), key };
    }
  }
  const idRaw = crypto.randomBytes(DEK_ID_LEN);
  const idHex = idRaw.toString('hex');
  const key = crypto.randomBytes(KEY_LEN);
  await writeDekFile(keyDir, idHex, key, keks.current);
  return { id: idHex, idRaw, key };
}

async function writeDekFile(keyDir, idHex, dek, kek) {
  const file = path.join(keyDir, `dek-${idHex}.json`);
  const partial = `${file}.partial`;
  await writeFile(partial, `${JSON.stringify(dekRecord(idHex, dek, kek), null, 2)}\n`, { mode: 0o600 });
  const { rename } = await import('node:fs/promises');
  await rename(partial, file);
}

// Load the DEK whose id is in a file header (decrypt path), trying both KEKs.
async function loadDekById(keyDir, idHex, keks) {
  const record = JSON.parse(await readFile(path.join(keyDir, `dek-${idHex}.json`), 'utf8'));
  try {
    return unwrapDek(record, keks.current);
  } catch (error) {
    if (keks.previous) return unwrapDek(record, keks.previous);
    throw error;
  }
}

function buildHeader(dekIdRaw, iv) {
  return Buffer.concat([MAGIC, dekIdRaw, iv]);
}

function parseHeader(header) {
  if (header.length < HEADER_LEN || !header.subarray(0, MAGIC_LEN).equals(MAGIC)) {
    throw new BackupKeyError('Not a recognised encrypted backup (bad magic).');
  }
  const idRaw = header.subarray(MAGIC_LEN, MAGIC_LEN + DEK_ID_LEN);
  const iv = header.subarray(MAGIC_LEN + DEK_ID_LEN, HEADER_LEN);
  return { idHex: idRaw.toString('hex'), iv };
}

// Streaming file encryption: srcPath -> destPath (`.enc`), 0600.
export async function encryptFile(srcPath, destPath, dek) {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALG, dek.key, iv);
  await new Promise((resolve, reject) => {
    const source = createReadStream(srcPath);
    const out = createWriteStream(destPath, { mode: 0o600 });
    source.on('error', reject);
    out.on('error', reject);
    cipher.on('error', reject);
    out.write(buildHeader(dek.idRaw, iv));
    source.on('data', (chunk) => { if (!cipher.write(chunk)) source.pause(); });
    cipher.on('drain', () => source.resume());
    cipher.on('data', (chunk) => out.write(chunk));
    source.on('end', () => cipher.end());
    cipher.on('end', () => { out.end(cipher.getAuthTag()); });
    out.on('finish', resolve);
  });
  return destPath;
}

// Streaming file decryption: srcPath (`.enc`) -> destPath, 0600. Verifies the tag.
export async function decryptFile(srcPath, destPath, { keyDir, keks = resolveKeks() }) {
  const size = (await stat(srcPath)).size;
  if (size < HEADER_LEN + TAG_LEN) throw new BackupKeyError('Encrypted backup is too small to be valid.');
  const header = Buffer.alloc(HEADER_LEN);
  const trailer = Buffer.alloc(TAG_LEN);
  const fh = await (await import('node:fs/promises')).open(srcPath, 'r');
  try {
    await fh.read(header, 0, HEADER_LEN, 0);
    await fh.read(trailer, 0, TAG_LEN, size - TAG_LEN);
  } finally {
    await fh.close();
  }
  const { idHex, iv } = parseHeader(header);
  const key = await loadDekById(keyDir, idHex, keks);
  const decipher = crypto.createDecipheriv(ALG, key, iv);
  decipher.setAuthTag(trailer);
  await new Promise((resolve, reject) => {
    const source = createReadStream(srcPath, { start: HEADER_LEN, end: size - TAG_LEN - 1 });
    const out = createWriteStream(destPath, { mode: 0o600 });
    source.on('error', reject);
    out.on('error', reject);
    decipher.on('error', reject);
    source.pipe(decipher).pipe(out);
    out.on('finish', resolve);
  });
  return destPath;
}

// Buffer encryption for individual sidecar blobs (help-resources files).
export function encryptBuffer(plaintext, dek) {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALG, dek.key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([buildHeader(dek.idRaw, iv), ciphertext, cipher.getAuthTag()]);
}

export async function decryptBuffer(blob, { keyDir, keks = resolveKeks() }) {
  if (blob.length < HEADER_LEN + TAG_LEN) throw new BackupKeyError('Encrypted blob is too small to be valid.');
  const { idHex, iv } = parseHeader(blob.subarray(0, HEADER_LEN));
  const tag = blob.subarray(blob.length - TAG_LEN);
  const ciphertext = blob.subarray(HEADER_LEN, blob.length - TAG_LEN);
  const key = await loadDekById(keyDir, idHex, keks);
  const decipher = crypto.createDecipheriv(ALG, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

// Whether backup encryption is active. Off is allowed only outside production
// (ADR-005): production refuses to disable it.
export function encryptionEnabled(env = process.env) {
  const flag = (env.ASSETS_BACKUP_ENCRYPTION || 'on').toLowerCase();
  if (flag === 'off') {
    if (env.NODE_ENV === 'production') {
      throw new BackupKeyError('ASSETS_BACKUP_ENCRYPTION=off is not allowed in production.');
    }
    return false;
  }
  return true;
}

// Cheap sniff of an existing file: is it one of our encrypted backups?
export async function isEncryptedFile(filePath) {
  try {
    const fh = await (await import('node:fs/promises')).open(filePath, 'r');
    try {
      const head = Buffer.alloc(MAGIC_LEN);
      await fh.read(head, 0, MAGIC_LEN, 0);
      return head.equals(MAGIC);
    } finally {
      await fh.close();
    }
  } catch {
    return false;
  }
}

export function defaultKeyDir(backupDir) {
  return path.join(backupDir, 'keys');
}

export async function ensureKeyDir(keyDir) {
  await mkdir(keyDir, { recursive: true, mode: 0o700 });
  await chmod(keyDir, 0o700).catch(() => {});
  return keyDir;
}
