'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('setup', {
  info: () => ipcRenderer.invoke('setup:info'),
  install: () => ipcRenderer.invoke('setup:install'),
  launch: () => ipcRenderer.invoke('setup:launch'),
  quit: () => ipcRenderer.invoke('setup:quit'),
  onStatus: (cb) => ipcRenderer.on('setup:status', (_e, v) => { try { cb(v); } catch {} }),
});
