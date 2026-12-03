// Smoke test for src/lib/database/backup-encryption.mjs (ADR-005 crypto core).
// Uses a disposable directory it owns; no real backups, keys, or databases.

import crypto from 'node:crypto';
import fs from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  BackupKeyError,
  decryptBuffer,
  decryptFile,
  encryptBuffer,
  encryptFile,
  generateKek,
  isEncryptedFile,
  loadOrCreateDek,
} from '../src/lib/database/backup-encryption.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-enc-smoke-'));
const keyDir = path.join(tmp, 'keys');
let failures = 0;

function check(name, cond, detail) {
  if (cond) process.stdout.write(`  ok   ${name}\n`);
  else { failures += 1; process.stdout.write(`  FAIL ${name}${detail ? ` — ${detail}` : ''}\n`); }
}

async function expectThrow(name, fn) {
  try { await fn(); check(name, false, 'did not throw'); }
  catch { check(name, true); }
}

try {
  process.stdout.write('backup-encryption smoke\n');

  const kek = generateKek();
  const keks1 = { current: Buffer.from(kek, 'base64') };

  // DEK creation + reload stability
  const dek = await loadOrCreateDek(keyDir, keks1);
  const dek2 = await loadOrCreateDek(keyDir, keks1);
  check('DEK is stable across loads', dek.id === dek2.id && dek.key.equals(dek2.key));
  check('DEK file written 0600', (fs.statSync(path.join(keyDir, `dek-${dek.id}.json`)).mode & 0o777) === 0o600);
  check('DEK is never stored in the clear', !JSON.parse(fs.readFileSync(path.join(keyDir, `dek-${dek.id}.json`), 'utf8')).key);

  // File round-trip with a multi-chunk payload (exercise streaming)
  const plainPath = path.join(tmp, 'db.bin');
  const encPath = path.join(tmp, 'db.bin.enc');
  const outPath = path.join(tmp, 'db.out.bin');
  const payload = crypto.randomBytes(5 * 1024 * 1024 + 123); // ~5 MB, non-block-aligned
  await writeFile(plainPath, payload);
  await encryptFile(plainPath, encPath, dek);
  check('encrypted file is detected by magic', await isEncryptedFile(encPath));
  check('plaintext file is not detected as encrypted', !(await isEncryptedFile(plainPath)));
  check('ciphertext differs from plaintext', !(await readFile(encPath)).subarray(32, 32 + payload.length).equals(payload));
  await decryptFile(encPath, outPath, { keyDir, keks: keks1 });
  check('file round-trips exactly', (await readFile(outPath)).equals(payload));

  // Buffer round-trip (sidecar blobs)
  const blobPlain = crypto.randomBytes(2048);
  const blob = encryptBuffer(blobPlain, dek);
  check('buffer round-trips exactly', (await decryptBuffer(blob, { keyDir, keks: keks1 })).equals(blobPlain));

  // Tamper detection: flip a ciphertext byte -> auth failure
  const tampered = path.join(tmp, 'tampered.enc');
  const encBytes = Buffer.from(await readFile(encPath));
  encBytes[40] ^= 0xff; // inside the ciphertext region
  await writeFile(tampered, encBytes);
  await expectThrow('tampered ciphertext fails authentication', () =>
    decryptFile(tampered, path.join(tmp, 'tampered.out'), { keyDir, keks: keks1 }));

  // Wrong KEK cannot unwrap the DEK
  const wrongKeks = { current: Buffer.from(generateKek(), 'base64') };
  await expectThrow('wrong KEK cannot decrypt', () =>
    decryptFile(encPath, path.join(tmp, 'wrong.out'), { keyDir, keks: wrongKeks }));

  // KEK rotation: new current + old as previous re-wraps the DEK, same key, still decrypts
  const newKek = generateKek();
  const rotKeks = { current: Buffer.from(newKek, 'base64'), previous: Buffer.from(kek, 'base64') };
  const rotatedDek = await loadOrCreateDek(keyDir, rotKeks);
  check('rotation keeps the same DEK id + key', rotatedDek.id === dek.id && rotatedDek.key.equals(dek.key));
  // After re-wrap, the NEW KEK alone (no previous) must work; the OLD KEK alone must not.
  const newOnly = { current: Buffer.from(newKek, 'base64') };
  const rotOut = path.join(tmp, 'rot.out');
  await decryptFile(encPath, rotOut, { keyDir, keks: newOnly });
  check('after rotation, new KEK alone decrypts old backups', (await readFile(rotOut)).equals(payload));
  await expectThrow('after rotation, old KEK alone no longer unwraps', () =>
    loadOrCreateDek(keyDir, { current: Buffer.from(kek, 'base64') }));

  // Invalid KEK length is rejected clearly
  let keyErr = false;
  try { await loadOrCreateDek(keyDir, { current: Buffer.alloc(16) }); } catch (e) { keyErr = e instanceof BackupKeyError || e instanceof Error; }
  check('short KEK is rejected', keyErr);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures > 0) { process.stderr.write(`\n${failures} check(s) failed.\n`); process.exit(1); }
process.stdout.write('\nAll checks passed.\n');
