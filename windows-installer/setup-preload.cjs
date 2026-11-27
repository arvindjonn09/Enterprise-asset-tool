'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('assetHaloSetup', {
  configure: value => ipcRenderer.invoke('configure-server', value),
});
