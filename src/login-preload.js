'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('edasLogin', {
  language: () => ipcRenderer.invoke('edas-login-language'),
  refresh: () => ipcRenderer.invoke('edas-login-refresh')
});
