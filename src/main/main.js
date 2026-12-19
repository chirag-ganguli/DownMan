'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, shell, clipboard, Notification, nativeImage, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { Store, deepMerge } = require('./engine/store');
const { Manager, classify } = require('./engine/manager');
const { AppUpdater, replaceModeFromArgs } = require('./updater');

const DEFAULTS = {
  downloadDir: '',
  maxConcurrent: 3,
  connectionsPerNetwork: 6,
  globalLimitKB: 0,
  categorize: true,
  theme: 'light',
  clipboardWatch: true,
  notifications: true,
  closeToTray: true,
  launchAtLogin: false,
  afterAll: 'none',
  autoUpdateCheck: true,
  schedule: { enabled: false, start: '01:00', end: '07:00' },
  extension: { enabled: true, port: 6860, token: '' },
  interfaces: {},
  usage: { date: '', bytes: {} }
};

let win = null, tray = null, manager = null, quitting = false, extServer = null, updater = null;
let lastClip = '';

// Never let a stray error in one download take the whole app down; log it instead.
function logError(kind, e) {
  const line = `[${new Date().toISOString()}] ${kind}: ${e && e.stack || e}\n`;
  console.error(line);
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), line); } catch { /* ignore */ }
}
process.on('uncaughtException', e => logError('uncaughtException', e));
process.on('unhandledRejection', e => logError('unhandledRejection', e));

const replacing = replaceModeFromArgs(process.argv); // finishing a portable update; no UI
if (!replacing && !app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', (_e, argv) => {
  showWindow();
  handleArgs(argv);
});

function iconPath() { return path.join(__dirname, '..', '..', 'build', 'icon.png'); }

function createWindow() {
  win = new BrowserWindow({
    width: 1200, height: 780, minWidth: 1040, minHeight: 620,
    show: false,
    title: 'DownMan',
    backgroundColor: '#ffffff',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath()) ? iconPath() : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  win.removeMenu?.();
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  if (process.env.DOWNMAN_TEST_CLICKS) { // dev aid: "ms:selector,ms:selector" clicks UI elements for end-to-end tests
    win.webContents.once('did-finish-load', () => {
      for (const step of process.env.DOWNMAN_TEST_CLICKS.split(',')) {
        const [ms, sel] = step.split(/:(.+)/);
        setTimeout(() => win.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(sel)})?.click()`).catch(() => {}), +ms);
      }
    });
  }
  if (process.env.DOWNMAN_SCREENSHOT) { // dev aid: capture the window after a few seconds, then quit
    const [file, view = 'downloads', delay = '6000'] = process.env.DOWNMAN_SCREENSHOT.split('|');
    win.webContents.on('did-finish-load', () => setTimeout(async () => {
      await win.webContents.executeJavaScript(`document.querySelector('[data-view="${view}"]').click(); document.querySelector('#updPanel')?.scrollIntoView({ block: 'end' })`);
      setTimeout(async () => {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(file, img.toPNG());
        quitting = true; app.quit();
      }, 700);
    }, +delay || 6000));
  }
  win.on('close', e => {
    if (!quitting && (process.platform === 'darwin' || manager.settings.closeToTray)) { e.preventDefault(); win.hide(); }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }

function handleArgs(argv) {
  for (const a of argv.slice(1)) {
    if (/^magnet:/i.test(a)) manager.addMany(a);
    else if (/\.torrent$/i.test(a) && fs.existsSync(a)) manager.addTorrentFile(a);
    else if (/^https?:\/\//i.test(a)) manager.addMany(a);
  }
}

function buildTray() {
  let img = nativeImage.createFromPath(iconPath());
  if (!img.isEmpty()) img = img.resize({ width: 18, height: 18 });
  tray = new Tray(img);
  tray.setToolTip('DownMan');
  const menu = Menu.buildFromTemplate([
    { label: 'Open DownMan', click: showWindow },
    { type: 'separator' },
    { label: 'Pause all', click: () => manager.pauseAll() },
    { label: 'Resume all', click: () => manager.resumeAll() },
    { type: 'separator' },
    { label: 'Check for updates…', click: () => { showWindow(); send('open-view', 'settings'); updater.check(true); } },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } }
  ]);
  tray.setContextMenu(menu);
  tray.on('click', showWindow);
}

function fmtSpeed(b) {
  if (b > 1048576) return (b / 1048576).toFixed(1) + ' MB/s';
  return Math.round(b / 1024) + ' KB/s';
}

function notify(title, body) {
  if (!manager.settings.notifications || !Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  n.on('click', showWindow);
  n.show();
}

// ---------- browser extension bridge ----------
function startExtensionServer() {
  const cfg = manager.settings.extension;
  if (!cfg.enabled) return;
  extServer = http.createServer((req, res) => {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'content-type,x-downman-token',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
    };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const ok = (code, obj) => { res.writeHead(code, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const tokenOk = (() => {
      const got = String(req.headers['x-downman-token'] || '');
      const want = cfg.token;
      return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
    })();
    if (req.url === '/ping') return ok(200, { app: 'DownMan', authorized: tokenOk });
    if (!tokenOk) return ok(401, { error: 'bad token' });
    if (req.method === 'POST' && req.url === '/add') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 100000) req.destroy(); });
      req.on('end', async () => {
        try {
          const j = JSON.parse(body);
          if (!classify(String(j.url || ''))) return ok(400, { error: 'unsupported url' });
          await manager.addMany(j.url, { referrer: j.referrer, cookie: j.cookie });
          send('toast', { text: 'Added from browser' });
          ok(200, { ok: true });
        } catch (e) { ok(400, { error: e.message }); }
      });
      return;
    }
    ok(404, { error: 'not found' });
  });
  extServer.on('error', e => console.error('extension server:', e.message));
  extServer.listen(cfg.port, '127.0.0.1');
}

// ---------- clipboard watcher ----------
function watchClipboard() {
  setInterval(() => {
    if (!manager.settings.clipboardWatch) return;
    const t = clipboard.readText().trim();
    if (!t || t === lastClip || t.length > 2000) return;
    lastClip = t;
    if (classify(t) && !/\s/.test(t)) send('clipboard-link', t);
  }, 1200);
}

function setupIpc() {
  const h = (name, fn) => ipcMain.handle(name, async (_e, ...a) => { try { return await fn(...a); } catch (e) { return { error: e.message }; } });

  h('state', () => ({
    settings: publicSettings(), items: [], interfaces: [],
    platform: process.platform, version: app.getVersion(), defaultDir: manager.baseDir()
  }));
  h('add', (text, opts) => manager.addMany(text, opts || {}));
  h('add-torrent-file', async () => {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Torrent', extensions: ['torrent'] }], properties: ['openFile', 'multiSelections'] });
    if (r.canceled) return [];
    for (const f of r.filePaths) await manager.addTorrentFile(f);
    return r.filePaths.length;
  });
  h('add-torrent-path', async p => { if (/\.torrent$/i.test(p)) await manager.addTorrentFile(p); });
  h('pause', id => manager.pause(id));
  h('resume', id => manager.resume(id));
  h('retry', id => manager.retry(id));
  h('remove', (id, del) => manager.remove(id, !!del));
  h('pause-all', () => manager.pauseAll());
  h('resume-all', () => manager.resumeAll());
  h('clear-completed', () => manager.clearCompleted());
  h('priority', (id, p) => manager.setPriority(id, p));
  h('open', id => {
    const it = manager.find(id); if (!it) return;
    const p = it.type === 'http' ? path.join(it.dir, it.filename) : path.join(it.dir, it.name);
    return shell.openPath(p);
  });
  h('show', id => {
    const it = manager.find(id); if (!it) return;
    const p = it.type === 'http' ? path.join(it.dir, it.filename) : path.join(it.dir, it.name);
    if (fs.existsSync(p)) shell.showItemInFolder(p); else shell.openPath(it.dir);
  });
  h('copy-link', id => { const it = manager.find(id); if (it) clipboard.writeText(it.url || it.source || ''); });
  h('pick-dir', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  h('set-settings', patch => {
    const s = manager.settings;
    const allowed = ['downloadDir', 'maxConcurrent', 'connectionsPerNetwork', 'globalLimitKB', 'categorize', 'theme', 'clipboardWatch', 'notifications', 'closeToTray', 'launchAtLogin', 'afterAll', 'schedule', 'autoUpdateCheck'];
    for (const k of allowed) if (k in patch) s[k] = k === 'schedule' ? deepMerge(s.schedule, patch.schedule) : patch[k];
    s.maxConcurrent = clamp(s.maxConcurrent, 1, 10);
    s.connectionsPerNetwork = clamp(s.connectionsPerNetwork, 1, 16);
    s.globalLimitKB = Math.max(0, +s.globalLimitKB || 0);
    if ('launchAtLogin' in patch) app.setLoginItemSettings({ openAtLogin: !!s.launchAtLogin });
    if ('theme' in patch) nativeTheme.themeSource = s.theme;
    manager.applyLimits(); manager.settingsStore.save(); manager.pump();
    return publicSettings();
  });
  h('set-interface', (id, patch) => {
    const cfg = manager.settings.interfaces[id];
    if (!cfg) return;
    for (const k of ['enabled', 'label', 'speedLimitKB', 'dailyLimitMB', 'stopAtLimit']) if (k in patch) cfg[k] = patch[k];
    if ('enabled' in patch) cfg.userSet = true;
    manager.applyLimits(); manager.settingsStore.save();
    if (patch.enabled) manager.checkHealth();
  });
  h('recheck-networks', async () => { await manager.refreshMeta(); await manager.checkHealth(); });
  h('multi-policy', () => getMultiPolicy());
  h('set-multi-policy', allow => setMultiPolicy(!!allow));
  h('reset-usage', id => { manager.settings.usage.bytes[id] = 0; manager.settingsStore.save(); });
  h('after-all-run', action => {
    if (action === 'quit') { quitting = true; app.quit(); }
    else if (action === 'shutdown') {
      if (process.platform === 'win32') execFile('shutdown', ['/s', '/t', '5']);
      else execFile('osascript', ['-e', 'tell application "System Events" to shut down']);
    } else if (action === 'sleep') {
      if (process.platform === 'win32') execFile('rundll32.exe', ['powrprof.dll,SetSuspendState', '0', '1', '0']);
      else execFile('pmset', ['sleepnow']);
    }
  });
  h('update-state', () => updater.publicState());
  h('update-check', () => updater.check(true));
  h('update-install', () => updater.install());
  h('update-cancel', () => updater.cancel());
  h('update-page', () => updater.openPage());
  h('open-external', url => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
  h('regen-token', () => {
    manager.settings.extension.token = crypto.randomBytes(16).toString('hex');
    manager.settingsStore.save(true);
    if (extServer) extServer.close();
    startExtensionServer();
    return publicSettings();
  });
  h('open-extension-folder', () => shell.openPath(app.isPackaged ? path.join(process.resourcesPath, 'extension') : path.join(__dirname, '..', '..', 'extension')));
}

// Windows drops extra connections by default ("Minimize the number of simultaneous connections",
// value 1). Setting the policy to 0 lets Wi-Fi, Ethernet and tethering stay connected together.
const WCM_KEY = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\WcmSvc\\GroupPolicy';
function getMultiPolicy() {
  if (process.platform !== 'win32') return Promise.resolve({ supported: false });
  return new Promise(resolve => {
    execFile('reg', ['query', WCM_KEY, '/v', 'fMinimizeConnections'], { windowsHide: true }, (err, out) => {
      const m = !err && /0x([0-9a-f]+)/i.exec(out || '');
      const value = m ? parseInt(m[1], 16) : null; // null = not configured (Windows default: minimize)
      resolve({ supported: true, allowed: value === 0 });
    });
  });
}
function setMultiPolicy(allow) {
  if (process.platform !== 'win32') return Promise.resolve({ supported: false });
  const regArgs = allow
    ? `'add','${WCM_KEY}','/v','fMinimizeConnections','/t','REG_DWORD','/d','0','/f'`
    : `'delete','${WCM_KEY}','/v','fMinimizeConnections','/f'`;
  // Start-Process -Verb RunAs shows the normal Windows admin (UAC) prompt.
  const ps = `try { Start-Process -FilePath reg.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList ${regArgs} } catch { exit 1 }`;
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true }, async () => resolve(await getMultiPolicy()));
  });
}

function clamp(v, a, b) { v = Math.round(+v || a); return Math.min(b, Math.max(a, v)); }
function publicSettings() { return JSON.parse(JSON.stringify(manager.settings)); }

app.whenReady().then(() => {
  if (replacing) return;
  const userData = app.getPath('userData');
  const settingsStore = new Store(path.join(userData, 'settings.json'), DEFAULTS);
  const itemsStore = new Store(path.join(userData, 'downloads.json'), []);
  if (!settingsStore.data.extension.token) settingsStore.data.extension.token = crypto.randomBytes(16).toString('hex');
  manager = new Manager({ settingsStore, itemsStore, defaultDir: path.join(app.getPath('downloads'), 'DownMan') });
  nativeTheme.themeSource = manager.settings.theme;
  settingsStore.save(true);

  updater = new AppUpdater({
    getSettings: () => manager.settings,
    send: state => send('update-state', state),
    quit: () => { quitting = true; app.quit(); }
  });

  setupIpc();
  createWindow();
  buildTray();
  startExtensionServer();
  watchClipboard();
  updater.start();
  app.setAsDefaultProtocolClient('magnet');
  handleArgs(process.argv.slice(app.isPackaged ? 0 : 1));
  if (process.env.DOWNMAN_SEED) manager.addMany(process.env.DOWNMAN_SEED.split(',').join('\n')); // dev aid

  manager.on('tick', snap => {
    send('tick', snap);
    if (tray) tray.setToolTip(snap.total > 0 ? `DownMan · ${fmtSpeed(snap.total)}` : 'DownMan');
    if (win && !win.isDestroyed()) win.setProgressBar(snapProgress(snap));
  });
  manager.on('completed', it => {
    notify('Download complete', it.filename || it.name);
    send('toast', { text: `Finished: ${it.filename || it.name}` });
  });
  manager.on('item-error', it => notify('Download failed', `${it.filename || it.name}: ${it.error}`));
  manager.on('queue-empty', () => {
    const a = manager.settings.afterAll;
    if (a && a !== 'none') send('after-all', a);
  });
});

function snapProgress(snap) {
  const act = snap.items.filter(i => i.status === 'downloading' && i.size > 0);
  if (!act.length) return -1;
  const size = act.reduce((a, i) => a + i.size, 0);
  const got = act.reduce((a, i) => a + i.downloaded, 0);
  return size ? got / size : -1;
}

app.on('open-url', (e, url) => { e.preventDefault(); if (manager) manager.addMany(url); });
app.on('activate', () => { if (manager) showWindow(); });
app.on('before-quit', async e => {
  if (quitting === 'done') return;
  e.preventDefault();
  quitting = true;
  await manager.shutdown();
  quitting = 'done';
  app.quit();
});
app.on('window-all-closed', () => { /* stay in tray */ });
