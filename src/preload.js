'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('watcher', {
  get: () => ipcRenderer.invoke('get'),
  refresh: () => ipcRenderer.invoke('refresh'),
  refreshPaper: id => ipcRenderer.invoke('refresh-paper', id),
  openPaper: id => ipcRenderer.invoke('open-paper', id),
  copyTitle: id => ipcRenderer.invoke('copy-title', id),
  openUpdate: () => ipcRenderer.invoke('open-update'),
  stopAlarm: () => ipcRenderer.invoke('stop-alarm'),
  login: () => ipcRenderer.invoke('login'),
  track: (id, value) => ipcRenderer.invoke('track', id, value),
  language: value => ipcRenderer.invoke('language', value),
  save: settings => ipcRenderer.invoke('save', settings),
  previewDecision: status => ipcRenderer.invoke('preview-decision', status),
  onOpenSettings: callback => ipcRenderer.on('open-settings', () => callback()),
  subscribe: callback => ipcRenderer.on('state', (_event, state) => callback(state))
});
