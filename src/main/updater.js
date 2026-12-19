'use strict';
/** In-app updates: state for the UI, scheduled checks, and installing on Windows and macOS. */
const { app, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { Updater } = require('./updater-core');

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

// Written by CI before packaging (see release.yml). Missing in local builds -> "dev" channel.
function buildInfo() {
  let info = {};
  try { info = require('./build-info.json'); } catch { /* local build */ }
  return {
    repo: process.env.DOWNMAN_UPDATE_REPO || info.repo || '',
    channel: process.env.DOWNMAN_UPDATE_CHANNEL || info.channel || 'dev',
    commit: info.commit || ''
  };
}

/** How this copy was installed decides which release file replaces it. */
function installKind() {
  if (process.platform === 'win32') {
    if (process.env.PORTABLE_EXECUTABLE_FILE) return 'portable';
    const uninstaller = path.join(path.dirname(process.execPath), `Uninstall ${app.getName()}.exe`);
    return fs.existsSync(uninstaller) ? 'installed' : 'unpacked';
  }
  if (process.platform === 'darwin') return appBundle() ? 'installed' : 'unpacked';
  return 'unpacked';
}

/** /Applications/DownMan.app/Contents/MacOS/DownMan -> /Applications/DownMan.app */
function appBundle() {
  const macos = path.dirname(process.execPath);
  const contents = path.dirname(macos);
  const bundle = path.dirname(contents);
  return path.basename(macos) === 'MacOS' && path.basename(contents) === 'Contents' && bundle.endsWith('.app') ? bundle : null;
}

const updateDir = () => path.join(os.tmpdir(), 'downman-update');
const run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { maxBuffer: 1 << 20 }, (e, out, err) => (e ? reject(new Error(String(err || e.message).trim())) : resolve(out))));

class AppUpdater {
  /** getSettings() -> settings object; send(state) pushes to the UI; quit() exits the app for install. */
  constructor({ getSettings, send, quit }) {
    this.getSettings = getSettings; this.send = send; this.quit = quit;
    this.info = buildInfo();
    this.kind = installKind();
    this.core = new Updater({
      repo: this.info.repo, channel: this.info.channel, commit: this.info.commit, version: app.getVersion(),
      env: { platform: process.platform, arch: process.arch, installKind: this.kind },
      base: process.env.DOWNMAN_UPDATE_BASE, userAgent: `DownMan/${app.getVersion()} (${process.platform})`
    });
    this.state = { status: 'idle' };
    this.cleanup();
  }

  /** Removes leftovers from a previous update. */
  cleanup() {
    try { fs.rmSync(updateDir(), { recursive: true, force: true }); } catch { /* ignore */ }
  }

  get canAutoCheck() { return this.core.configured && this.info.channel !== 'dev' && this.getSettings().autoUpdateCheck !== false; }

  start() {
    setTimeout(() => { if (this.canAutoCheck) this.check(false); }, 8000);
    this.timer = setInterval(() => { if (this.canAutoCheck && this.state.status !== 'downloading') this.check(false); }, CHECK_EVERY_MS);
  }

  publicState() {
    const s = this.state;
    return {
      status: s.status, error: s.error || '', checkedAt: s.checkedAt || 0,
      progress: s.progress || null,
      update: s.update ? { label: s.update.label, notes: s.update.notes, pageUrl: s.update.pageUrl, size: s.update.asset ? s.update.asset.size : 0, canInstall: !!s.update.asset && this.kind !== 'unpacked' } : null,
      current: {
        version: app.getVersion(), channel: this.info.channel, commit: this.info.commit.slice(0, 7), kind: this.kind,
        configured: this.core.configured, releasesPage: this.core.configured ? this.core.releasesPage() : ''
      }
    };
  }

  set(patch) {
    this.state = { ...this.state, ...patch };
    const pub = this.publicState();
    if (process.env.DOWNMAN_UPDATE_LOG) try { fs.appendFileSync(process.env.DOWNMAN_UPDATE_LOG, JSON.stringify(pub) + '\n'); } catch { /* ignore */ }
    this.send(pub);
  }

  async check(manual = true) {
    if (['checking', 'downloading', 'installing'].includes(this.state.status)) return this.publicState();
    this.set({ status: 'checking', error: '' });
    try {
      const r = await this.core.check();
      this.set(r.available ? { status: 'available', update: r, checkedAt: Date.now() } : { status: 'uptodate', update: null, checkedAt: Date.now() });
    } catch (e) {
      // Background checks fail quietly (offline, nothing released yet); manual checks explain why.
      this.set(manual ? { status: 'error', error: e.message, checkedAt: Date.now() } : { status: this.state.update ? 'available' : 'idle' });
    }
    return this.publicState();
  }

  async install() {
    const u = this.state.update;
    if (!u) return this.publicState();
    if (!u.asset || this.kind === 'unpacked') { this.openPage(); return this.publicState(); }
    this.abort = new AbortController();
    this.set({ status: 'downloading', error: '', progress: { done: 0, total: u.asset.size } });
    let last = 0;
    try {
      fs.rmSync(updateDir(), { recursive: true, force: true });
      fs.mkdirSync(updateDir(), { recursive: true });
      const file = await this.core.download(u, path.join(updateDir(), u.asset.name), {
        signal: this.abort.signal,
        onProgress: (done, total) => { if (Date.now() - last > 250) { last = Date.now(); this.set({ progress: { done, total } }); } }
      });
      this.set({ status: 'installing', progress: null });
      await this.apply(file);
    } catch (e) {
      this.set({ status: e.message === 'Update cancelled.' ? 'available' : 'error', error: e.message === 'Update cancelled.' ? '' : e.message, progress: null });
    }
    return this.publicState();
  }

  cancel() { if (this.abort) this.abort.abort(); }
  openPage() { const u = this.state.update; shell.openExternal(u ? u.pageUrl : this.core.releasesPage()); }

  /** Installs the verified file, starts the new version and quits this one. */
  async apply(file) {
    if (process.platform === 'win32' && this.kind === 'installed') {
      // electron-builder's NSIS installer: /S silent, --updated closes the running app, --force-run relaunches it.
      spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
      return this.quit();
    }
    if (process.platform === 'win32' && this.kind === 'portable') {
      // The portable launcher keeps its own .exe locked until DownMan exits. The new version does the
      // swap itself: started with --downman-replace it waits for the lock, copies itself over the old
      // file, starts it and exits (see replaceModeFromArgs).
      const target = process.env.PORTABLE_EXECUTABLE_FILE;
      try { fs.accessSync(path.dirname(target), fs.constants.W_OK); } catch {
        throw new Error(`No permission to update ${target}. Move DownMan to a folder you can write to, or download it manually.`);
      }
      spawn(file, [`--downman-replace=${target}`], { detached: true, stdio: 'ignore', cwd: path.dirname(file) }).unref();
      app.releaseSingleInstanceLock();
      return this.quit();
    }
    if (process.platform === 'darwin') return this.applyMac(file);
    throw new Error('Self-update is not supported for this copy. Download the new version from the releases page.');
  }

  async applyMac(zip) {
    const bundle = appBundle();
    const staging = path.join(updateDir(), 'extract');
    fs.mkdirSync(staging, { recursive: true });
    await run('/usr/bin/ditto', ['-x', '-k', zip, staging]);
    const name = fs.readdirSync(staging).find(n => n.endsWith('.app'));
    if (!name) throw new Error('The update archive does not contain DownMan.app.');
    // Swap bundles inside the same folder so both renames are atomic and on the same volume.
    const parent = path.dirname(bundle);
    const incoming = path.join(parent, `.DownMan-incoming-${process.pid}.app`);
    const backup = path.join(parent, `.DownMan-old-${process.pid}.app`);
    try { await run('/usr/bin/ditto', [path.join(staging, name), incoming]); } catch {
      fs.rmSync(incoming, { recursive: true, force: true });
      throw new Error(`No permission to update ${bundle}. Move DownMan to a folder you can write to, or download it manually.`);
    }
    try { fs.renameSync(bundle, backup); } catch (e) { fs.rmSync(incoming, { recursive: true, force: true }); throw new Error(`Could not replace ${bundle}: ${e.message}`); }
    try { fs.renameSync(incoming, bundle); } catch (e) {
      fs.renameSync(backup, bundle); // roll back
      fs.rmSync(incoming, { recursive: true, force: true });
      throw new Error('Could not install the update: ' + e.message);
    }
    fs.rmSync(backup, { recursive: true, force: true });
    app.releaseSingleInstanceLock();
    spawn('/usr/bin/open', ['-n', bundle], { detached: true, stdio: 'ignore' }).unref();
    return this.quit();
  }
}

/**
 * Second half of a portable Windows update. This process is the freshly downloaded portable exe:
 * copy it over the old one once DownMan has exited, start the updated copy, and exit.
 * Returns true when running in this mode, in which case the caller must not start the app.
 */
function replaceModeFromArgs(argv) {
  const arg = argv.find(a => a.startsWith('--downman-replace='));
  if (!arg) return false;
  const target = arg.slice('--downman-replace='.length);
  const self = process.env.PORTABLE_EXECUTABLE_FILE;
  if (process.platform !== 'win32' || !self || !/\.exe$/i.test(target) || !fs.existsSync(path.dirname(target))) { app.exit(1); return true; }
  let tries = 0;
  const attempt = () => {
    try {
      fs.copyFileSync(self, target);
    } catch {
      if (++tries < 240) return setTimeout(attempt, 500); // old copy still running; wait up to 2 minutes
    }
    spawn(target, [], { detached: true, stdio: 'ignore', cwd: path.dirname(target) }).unref();
    setTimeout(() => app.exit(0), 500);
  };
  app.whenReady().then(attempt);
  return true;
}

module.exports = { AppUpdater, replaceModeFromArgs };
