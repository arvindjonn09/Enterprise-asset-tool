import 'server-only';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export async function appReleaseResponse(platform: 'android' | 'windows') {
  try {
    const downloads = path.join(process.cwd(), 'public', 'downloads');
    const release = JSON.parse(await readFile(path.join(downloads, `${platform}-release.json`), 'utf8'));
    const filename = platform === 'android' ? `AssetHalo-${release.versionCode}.apk` : `AssetManagement-Setup-${release.versionCode}.exe`;
    if (release.platform !== platform || !Number.isSafeInteger(release.versionCode) || release.versionCode < 1 || !/^\d+\.\d+\.\d+$/.test(release.versionName) || !/^[a-f0-9]{64}$/.test(release.sha256) || release.downloadUrl !== `/downloads/${filename}`) throw Error('Invalid release manifest');
    const binary = await stat(path.join(downloads, filename));
    if (!binary.isFile() || binary.size !== release.size || binary.size === 0) throw Error('Release binary is not ready');
    return Response.json(release, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'No complete release is available.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
