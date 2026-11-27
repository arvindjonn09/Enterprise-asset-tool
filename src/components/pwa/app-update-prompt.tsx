'use client';

import { useEffect, useRef, useState } from 'react';

type Release = { platform: 'android' | 'windows'; versionCode: number; versionName: string; downloadUrl: string; sha256: string };

export function AppUpdatePrompt() {
  const [release, setRelease] = useState<Release | null>(null);
  const [downloadedVersion, setDownloadedVersion] = useState(0);
  const dismissedVersion = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const installed = navigator.userAgent.match(/AssetHalo(Android|Windows)\/(\d+)/) || navigator.userAgent.match(/AssetManagement(Android)\/(\d+)/);
    const platform = installed?.[1].toLowerCase() || 'android';
    const installedCode = Number(installed?.[2] || 0);
    let disposed = false;
    let checking = false;
    async function check() {
      if (checking || disposed || document.visibilityState === 'hidden' || !navigator.onLine) return;
      checking = true;
      try {
        const response = await fetch(`/api/app-release/${platform}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
        if (!response.ok) return;
        const next = await response.json();
        const filename = platform === 'android' ? `AssetHalo-${next.versionCode}.apk` : `AssetManagement-Setup-${next.versionCode}.exe`;
        if (disposed || next.platform !== platform || !Number.isSafeInteger(next.versionCode) || next.versionCode < 1 || !/^\d+\.\d+\.\d+$/.test(next.versionName) || !/^[a-f0-9]{64}$/.test(next.sha256) || next.downloadUrl !== `/downloads/${filename}`) return;
        if (platform === 'android') document.documentElement.dataset.apkAvailable = 'true';
        // Downloading is not proof of installation. Only the running binary's version clears the reminder.
        setRelease(installed && next.versionCode > installedCode ? next : null);
      } catch { /* Keep the last confirmed update during temporary network failures. */ }
      finally { checking = false; }
    }
    void check();
    const timer = window.setInterval(() => void check(), 60000);
    const resume = () => void check();
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);

  useEffect(() => {
    if (release && dismissedVersion.current !== release.versionCode && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [release]);

  if (!release) return null;
  const downloaded = downloadedVersion === release.versionCode;
  return <>
    <div className="app-update-banner" role="status">
      Asset Management {release.versionName} is available.
      <button type="button" onClick={() => dialog.current?.showModal()}>View update</button>
    </div>
    <dialog ref={dialog} className="app-update-dialog" aria-labelledby="app-update-title" aria-describedby="app-update-description" onClose={() => { dismissedVersion.current = release.versionCode; }}>
      <span className="app-update-label">{release.platform === 'windows' ? 'Windows' : 'Android'} app update</span>
      <h2 id="app-update-title">A new Asset Management version is ready</h2>
      <p id="app-update-description">Version {release.versionName} is available. Download and install it to get the latest improvements.</p>
      <ol>{release.platform === 'android' ? <><li>Download the APK, then open it from Downloads.</li><li>Choose Update or Install, then reopen Asset Management.</li></> : <><li>Download the EXE, then close all Asset Management windows.</li><li>Run the downloaded installer, then reopen Asset Management.</li></>}</ol>
      <p className="app-update-help">This reminder disappears after the updated app is installed and reopened.</p>
      {downloaded && <p role="status">Download requested. Open the downloaded file to finish installing the update.</p>}
      <div className="app-update-actions">
        <a href={release.downloadUrl} download onClick={() => setDownloadedVersion(release.versionCode)}>{downloaded ? 'Download again' : 'Download update'}</a>
        <button type="button" onClick={() => dialog.current?.close()}>{downloaded ? 'Continue working' : 'Remind me later'}</button>
      </div>
    </dialog>
  </>;
}
