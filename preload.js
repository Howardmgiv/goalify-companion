'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const id = value => { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new TypeError('Invalid account'); return value; };
const bool = value => { if (typeof value !== 'boolean') throw new TypeError('Invalid setting'); return value; };
contextBridge.exposeInMainWorld('goalify', Object.freeze({
  about: () => ipcRenderer.invoke('about'), updates: () => ipcRenderer.invoke('updates'),
  list: () => ipcRenderer.invoke('list'), choose: () => ipcRenderer.invoke('choose'),
  finishSetup: () => ipcRenderer.invoke('setup-finish'), openSetup: () => ipcRenderer.invoke('setup-open'),
  migrate: () => ipcRenderer.invoke('migrate'),
  installedApps: () => ipcRenderer.invoke('installed-apps'),
  removeRoot: value => { if (!Number.isInteger(value) || value < 0 || value > 19) throw new TypeError('Invalid folder'); return ipcRenderer.invoke('remove-root', value); },
  preview: value => ipcRenderer.invoke('preview', id(value)), send: value => ipcRenderer.invoke('send', id(value)),
  auto: () => ipcRenderer.invoke('auto'),
  mode: value => { if (value !== 'auto' && value !== 'manual') throw new TypeError('Invalid send mode'); return ipcRenderer.invoke('mode', value); },
  consent: (account, value) => ipcRenderer.invoke('consent', { id: id(account), value: bool(value) }),
  stop: value => ipcRenderer.invoke('stop', bool(value)),
  credit: value => { if (value !== null && (typeof value !== 'string' || value.length > 64)) throw new TypeError('Invalid display name'); return ipcRenderer.invoke('credit', value); },
  deleteData: () => ipcRenderer.invoke('delete'),
  external: value => { if (typeof value !== 'string' || value.length > 2048) throw new TypeError('Invalid link'); return ipcRenderer.invoke('external', value); }
}));
