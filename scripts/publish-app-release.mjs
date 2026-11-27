import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ponytail: release builds for each platform run serially; CI should serialize them too.
// Publish the versioned binary before changing the manifest that announces it.
export async function publishAppRelease({ platform, artifact, versionCode, versionName, downloads, releaseNotes = [] }) {
  if (!['android', 'windows'].includes(platform) || !Number.isSafeInteger(versionCode) || versionCode < 1 || !/^\d+\.\d+\.\d+$/.test(versionName)) throw Error('A platform, positive version code, and x.y.z version name are required.');
  const base = platform === 'android' ? 'AssetHalo' : 'AssetManagement-Setup';
  const extension = platform === 'android' ? 'apk' : 'exe';
  const manifestFile = path.join(downloads, `${platform}-release.json`);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(artifact)) hash.update(chunk);
  const sha256 = hash.digest('hex');
  const size = (await stat(artifact)).size;
  if (!size) throw Error('Cannot publish an empty installer.');
  let previous;
  try { previous = JSON.parse(await readFile(manifestFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous && (versionCode < previous.versionCode || (versionCode === previous.versionCode && sha256 !== previous.sha256))) throw Error('Increase the app version code before publishing a different build.');
  await mkdir(downloads, { recursive: true });
  const filename = `${base}-${versionCode}.${extension}`;
  const versionedFile = path.join(downloads, filename);
  await copyFile(artifact, versionedFile + '.new');
  await rename(versionedFile + '.new', versionedFile);
  const alias = path.join(downloads, `${base}.${extension}`);
  await copyFile(artifact, alias + '.new');
  await rename(alias + '.new', alias);
  const release = { platform, versionCode, versionName, downloadUrl: `/downloads/${filename}`, ...(platform === 'android' ? { apkUrl: `/downloads/${filename}` } : {}), sha256, size, releaseNotes, publishedAt: previous?.versionCode === versionCode ? previous.publishedAt : new Date().toISOString() };
  await writeFile(manifestFile + '.new', JSON.stringify(release, null, 2) + '\n');
  await rename(manifestFile + '.new', manifestFile);
  return release;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const platform = process.argv[2];
  let version;
  if (platform === 'windows') version = JSON.parse(await readFile(path.join(root, 'windows-installer/version.json'), 'utf8'));
  else if (platform === 'android') {
    const metadata = JSON.parse(await readFile(path.join(root, 'android/app/build/outputs/apk/release/output-metadata.json'), 'utf8'));
    version = metadata.elements[0];
  } else throw Error('Usage: node scripts/publish-app-release.mjs android|windows');
  const release = await publishAppRelease({ platform, artifact: path.join(root, 'dist', platform === 'android' ? 'AssetHalo.apk' : 'AssetManagement-Setup.exe'), versionCode: version.versionCode, versionName: version.versionName, downloads: path.join(root, 'public/downloads') });
  console.log(`Published ${platform} ${release.versionName} (build ${release.versionCode}): ${release.downloadUrl}`);
}
