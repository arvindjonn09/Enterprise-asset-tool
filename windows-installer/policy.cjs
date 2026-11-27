'use strict';

function validateServer(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Enter an HTTPS server address without a path, password, query, or fragment.');
  }
  return url.origin;
}

function sameOrigin(value, origin) {
  try { return new URL(value).origin === origin; } catch { return false; }
}

function rendererOptions() {
  return {
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    devTools: false,
    navigateOnDragDrop: false,
    webviewTag: false,
    spellcheck: false,
  };
}

module.exports = { validateServer, sameOrigin, rendererOptions };
