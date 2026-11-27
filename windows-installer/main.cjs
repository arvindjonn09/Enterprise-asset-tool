'use strict';

const { app, BrowserWindow, Menu, ipcMain, dialog, session } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { validateServer, sameOrigin, rendererOptions } = require('./policy.cjs');
const version = require('./version.json');
let window;
let serverOrigin;
const setupUrl = pathToFileURL(path.join(__dirname, 'setup.html')).href;

// Never enable debugging flags, including flags forwarded by another process.
if (process.argv.some(arg => /^--(remote-debugging|inspect|inspect-brk)/.test(arg))) app.exit(1);
app.enableSandbox();
const locked = app.requestSingleInstanceLock();
if (!locked) app.quit();
app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
app.on('window-all-closed', () => app.quit());

function lockWindow(win, allowed) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (!allowed(url)) event.preventDefault(); });
  win.webContents.on('will-redirect', (event, url) => { if (!allowed(url)) event.preventDefault(); });
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' || ((input.control || input.meta) && input.shift && ['i', 'j', 'c'].includes(input.key.toLowerCase()))) event.preventDefault();
  });
}

async function openApplication(origin) {
  serverOrigin = origin;
  const previous = window;
  window = new BrowserWindow({ width: 1440, height: 940, minWidth: 900, minHeight: 640,
    title: 'AssetHalo', autoHideMenuBar: true, show: false, backgroundColor: '#f5f7fb',
    webPreferences: { ...rendererOptions(), partition: 'persist:assethalo' } });
  lockWindow(window, url => sameOrigin(url, origin));
  window.webContents.setUserAgent(`${window.webContents.getUserAgent()} AssetHaloWindows/${version.versionCode}`);
  window.on('page-title-updated', event => { event.preventDefault(); window.setTitle('AssetHalo'); });
  window.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    dialog.showMessageBox(window, { type: 'error', title: 'Server unavailable',
      message: 'AssetHalo could not connect securely to your server.',
      detail: 'Check the network and server certificate, then restart the application. Contact your administrator if the problem continues.' });
  });
  window.once('ready-to-show', () => window.show());
  window.show();
  if (previous) previous.destroy();
  await window.loadURL(origin + '/login').catch(() => {});
}

async function openSetup() {
  window = new BrowserWindow({ width: 560, height: 520, resizable: false, title: 'Set up AssetHalo',
    autoHideMenuBar: true, webPreferences: { ...rendererOptions(), preload: path.join(__dirname, 'setup-preload.cjs') } });
  lockWindow(window, url => url === setupUrl);
  await window.loadFile(path.join(__dirname, 'setup.html'));
}

ipcMain.handle('configure-server', async (event, value) => {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== setupUrl) {
    throw new Error('Setup is unavailable.');
  }
  try {
    if (typeof value !== 'string' || value.length > 2048) throw new Error('Enter a valid server address.');
    const origin = validateServer(value.trim());
    await fs.mkdir(app.getPath('userData'), { recursive: true });
    await fs.writeFile(path.join(app.getPath('userData'), 'server.json'), JSON.stringify({ origin }), { mode: 0o600 });
    // Let the local renderer receive its response before destroying the setup window.
    setTimeout(() => { void openApplication(origin); }, 100);
    return { ok: true };
  } catch (error) { return { ok: false, error: error.message }; }
});

if (locked) app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  const appSession = session.fromPartition('persist:assethalo');
  const permissionAllowed = (contents, permission, details) => contents === window?.webContents
    && permission === 'media' && sameOrigin(details.requestingUrl || details.securityOrigin, serverOrigin)
    && Array.isArray(details.mediaTypes) && details.mediaTypes.length === 1 && details.mediaTypes[0] === 'video';
  appSession.setPermissionRequestHandler((contents, permission, callback, details) => callback(permissionAllowed(contents, permission, details)));
  appSession.setPermissionCheckHandler((contents, permission, origin, details) => contents === window?.webContents
    && permission === 'media' && details.mediaType === 'video' && sameOrigin(origin, serverOrigin));
  // Download only from our server and always let the user select a destination.
  appSession.on('will-download', (event, item, contents) => {
    if (contents !== window?.webContents || !item.getURLChain().every(url => sameOrigin(url, serverOrigin))) event.preventDefault();
  });
  appSession.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url);
    const allowed = sameOrigin(details.url, serverOrigin)
      || (url.protocol === 'wss:' && url.host === new URL(serverOrigin || 'https://invalid.local').host)
      || ['blob:', 'data:'].includes(url.protocol);
    callback({ cancel: !allowed });
  });
  let origin;
  try { origin = validateServer(JSON.parse(await fs.readFile(path.join(app.getPath('userData'), 'server.json'), 'utf8')).origin); }
  catch { /* First launch or invalid configuration: show setup. */ }
  if (origin) await openApplication(origin); else await openSetup();
}).catch(() => { dialog.showErrorBox('AssetHalo', 'The application could not start.'); app.quit(); });
