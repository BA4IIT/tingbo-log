'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const versionArg = process.argv.find((arg) => String(arg).startsWith('--tingbo-app-version='));
let appVersion = '';
try {
  appVersion = versionArg ? decodeURIComponent(String(versionArg).split('=').slice(1).join('=')) : '';
} catch {
  appVersion = '';
}

contextBridge.exposeInMainWorld('tingboDesktop', {
  isDesktop: true,
  platform: process.platform,
  version: appVersion || process.versions.electron || '',
  storageGet: (key) => ipcRenderer.invoke('tingbo:storage:get', String(key)),
  storageSet: (key, value) => ipcRenderer.invoke('tingbo:storage:set', String(key), String(value)),
  storageRemove: (key) => ipcRenderer.invoke('tingbo:storage:remove', String(key)),
  saveFile: (name, data) => ipcRenderer.invoke('tingbo:file:save', String(name), data),
  openExternal: (url) => ipcRenderer.invoke('tingbo:shell:openExternal', String(url)),
  runTqslUpload: (args) => ipcRenderer.invoke('tingbo:tqsl:upload', args),
});
