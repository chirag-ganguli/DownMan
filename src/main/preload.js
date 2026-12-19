'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = name => (...args) => ipcRenderer.invoke(name, ...args);
const on = ch => cb => { const f = (_e, p) => cb(p); ipcRenderer.on(ch, f); return () => ipcRenderer.removeListener(ch, f); };

contextBridge.exposeInMainWorld('dm', {
  state: call('state'),
  add: call('add'),
  addTorrentFile: call('add-torrent-file'),
  addTorrentPath: call('add-torrent-path'),
  pause: call('pause'), resume: call('resume'), retry: call('retry'), remove: call('remove'),
  pauseAll: call('pause-all'), resumeAll: call('resume-all'), clearCompleted: call('clear-completed'),
  priority: call('priority'),
  open: call('open'), show: call('show'), copyLink: call('copy-link'),
  pickDir: call('pick-dir'),
  setSettings: call('set-settings'),
  setInterface: call('set-interface'),
  resetUsage: call('reset-usage'),
  afterAllRun: call('after-all-run'),
  openExternal: call('open-external'),
  regenToken: call('regen-token'),
  openExtensionFolder: call('open-extension-folder'),
  recheckNetworks: call('recheck-networks'),
  multiPolicy: call('multi-policy'),
  setMultiPolicy: call('set-multi-policy'),
  pathForFile: f => webUtils.getPathForFile(f),
  updateState: call('update-state'), checkUpdate: call('update-check'), installUpdate: call('update-install'),
  cancelUpdate: call('update-cancel'), openUpdatePage: call('update-page'),
  onTick: on('tick'), onToast: on('toast'), onClipboard: on('clipboard-link'), onAfterAll: on('after-all'),
  onUpdate: on('update-state'), onOpenView: on('open-view')
});
