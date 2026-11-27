'use strict';
// Runs inside Electron against the actual window and IPC implementation.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { once } = require('node:events');

async function smoke() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'assethalo-desktop-test-'));
  app.setPath('userData', directory);
  dialog.showMessageBox = async () => ({ response: 0 });
  const setupWindow = once(app, 'browser-window-created');
  require('./main.cjs');
  const timeout = setTimeout(() => { console.error('Desktop smoke test timed out'); app.exit(1); }, 20000);
  try {
    await app.whenReady();
    const [, setup] = await setupWindow;
    await once(setup.webContents, 'did-finish-load');
    const preview = path.join(__dirname, '../dist/setup-preview.png');
    await fs.mkdir(path.dirname(preview), { recursive: true });
    await fs.writeFile(preview, (await setup.webContents.capturePage()).toPNG());
    const invalid = await setup.webContents.executeJavaScript("window.assetHaloSetup.configure('http://insecure.example')");
    assert.equal(invalid.ok, false);
    assert.equal(setup.webContents.isDevToolsOpened(), false);
    const nextWindow = once(app, 'browser-window-created');
    const result = await setup.webContents.executeJavaScript("window.assetHaloSetup.configure('https://127.0.0.1:1')");
    assert.equal(result.ok, true);
    const [, remote] = await nextWindow;
    const preferences = remote.webContents.getLastWebPreferences();
    assert.equal(preferences.nodeIntegration, false);
    assert.equal(preferences.contextIsolation, true);
    assert.equal(preferences.sandbox, true);
    assert.ok(!preferences.preload);
    remote.webContents.openDevTools();
    assert.equal(remote.webContents.isDevToolsOpened(), false);
    let prevented = false;
    remote.webContents.emit('will-navigate', { preventDefault() { prevented = true; } }, 'https://evil.example');
    assert.equal(prevented, true);
    assert.equal(JSON.parse(await fs.readFile(path.join(directory, 'server.json'), 'utf8')).origin, 'https://127.0.0.1:1');
    // Confirm the setup bridge is absent even before the remote server responds.
    const globals = await remote.webContents.executeJavaScript('({ bridge: typeof window.assetHaloSetup, node: typeof require })');
    assert.deepEqual(globals, { bridge: 'undefined', node: 'undefined' });
    console.log('Desktop smoke passed: real setup IPC, HTTPS validation, isolated remote window, disabled developer tools, blocked navigation, no native bridge.');
    clearTimeout(timeout);
    app.exit(0);
  } catch (error) {
    console.error(error);
    clearTimeout(timeout);
    app.exit(1);
  }
}
smoke().catch(error => { console.error(error); app.exit(1); });
