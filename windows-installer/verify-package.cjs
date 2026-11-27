'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');

async function verify() {
  const { getCurrentFuseWire, FuseV1Options, FuseState } = await import('@electron/fuses');
  const asar = await import('@electron/asar');
  const output = path.join(__dirname, '../dist');
  const wire = await getCurrentFuseWire(path.join(output, 'win-unpacked/AssetHalo.exe'));
  for (const key of ['RunAsNode', 'EnableNodeOptionsEnvironmentVariable', 'EnableNodeCliInspectArguments']) {
    assert.equal(wire[FuseV1Options[key]], FuseState.DISABLE, key);
  }
  for (const key of ['EnableCookieEncryption', 'EnableEmbeddedAsarIntegrityValidation', 'OnlyLoadAppFromAsar']) {
    assert.equal(wire[FuseV1Options[key]], FuseState.ENABLE, key);
  }
  const packaged = asar.listPackage(path.join(output, 'win-unpacked/resources/app.asar'));
  const allowed = new Set(['main.cjs', 'policy.cjs', 'setup-preload.cjs', 'setup.html', 'setup.js', 'setup.css', 'version.json', 'package.json']);
  for (const file of packaged) assert.ok(allowed.has(file.replace(/^[/\\]/, '')), `Unexpected packaged file: ${file}`);
  const filename = 'AssetManagement-Setup.exe';
  const binary = await fs.readFile(path.join(output, filename));
  assert.equal(binary.subarray(0, 2).toString(), 'MZ');
  const sha256 = crypto.createHash('sha256').update(binary).digest('hex');
  await fs.writeFile(path.join(output, filename + '.sha256'), `${sha256}  ${filename}\n`);
  console.log(`Verified installer (${binary.length} bytes), six security fuses, and package allowlist. SHA-256: ${sha256}`);
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
