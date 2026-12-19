'use strict';
const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Downloader } = require('./downloader');
const { Limiter, Meter } = require('./limiter');
const { listInterfaces } = require('./netif');
const { adapterMeta, checkInternet } = require('./netinfo');
const { categoryFor } = require('./categories');
const { TorrentEngine } = require('./torrent');

const MB = 1024 * 1024;
const today = () => new Date().toISOString().slice(0, 10);

/** Expands patterns like http://x/img[01-12].jpg into a list of URLs. */
function expandPattern(url) {
  const m = /\[(\d+)-(\d+)\]/.exec(url);
  if (!m) return [url];
  const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
  if (b < a || b - a > 999) return [url];
  const width = m[1].length;
  const out = [];
  for (let i = a; i <= b; i++) out.push(url.replace(m[0], String(i).padStart(width, '0')));
  return out;
}

function classify(text) {
  const s = text.trim();
  if (/^magnet:\?/i.test(s)) return 'torrent';
  if (/^https?:\/\/[^\s]+\.torrent(\?|$)/i.test(s)) return 'torrent-url';
  if (/^(https?|ftp):\/\//i.test(s)) return 'http';
  return null;
}

class Manager extends EventEmitter {
  constructor({ settingsStore, itemsStore, defaultDir }) {
    super();
    this.settingsStore = settingsStore;
    this.settings = settingsStore.data;
    this.itemsStore = itemsStore;
    this.items = itemsStore.data; // array of persisted items
    this.defaultDir = defaultDir;
    this.downloaders = new Map();
    this.torrents = new Map(); // id -> webtorrent torrent
    this.itemMeters = new Map(); // id -> Meter
    this.itemLane = new Map(); // id -> Map(laneId -> Meter)
    this.ifMeters = new Map(); // laneId -> Meter
    this.limiters = new Map(); // laneId -> Limiter
    this.globalLimiter = new Limiter(0);
    this.torrentEngine = new TorrentEngine();
    this.ifaces = [];
    this.meta = new Map();
    this.health = new Map();
    this.hadWork = false;
    this.lastSaved = 0;

    for (const it of this.items) {
      if (it.status === 'downloading' || it.status === 'verifying') it.status = it.autoResume === false ? 'paused' : 'queued';
    }
    this.applyLimits();
    this.refreshInterfaces();
    this.ifTimer = setInterval(() => this.refreshInterfaces(), 3000);
    this.healthTimer = setInterval(() => this.checkHealth(), 30000);
    this.metaTimer = setInterval(() => this.refreshMeta(), 60000); // Wi-Fi can switch hotspot without the IP changing
    this.tickTimer = setInterval(() => this.tick(), 500);
    this.pump();
  }

  // ---------- interfaces & limits ----------
  refreshInterfaces() {
    const next = listInterfaces().map(i => this.withMeta(i));
    const key = a => a.map(i => i.id + i.address).join('|');
    const changed = key(next) !== key(this.ifaces);
    this.ifaces = next;
    for (const i of next) {
      if (!this.settings.interfaces[i.id]) this.settings.interfaces[i.id] = { enabled: !i.virtual, label: '', speedLimitKB: 0, dailyLimitMB: 0, stopAtLimit: true };
    }
    if (changed) {
      this.settingsStore.save(); this.applyLimits(); this.emit('interfaces');
      this.refreshMeta();
      this.checkHealth();
    }
  }

  /** Adapter type, Wi-Fi name and virtual flag come from the OS; refreshed when the set of adapters changes. */
  async refreshMeta() {
    if (this.metaBusy) return;
    this.metaBusy = true;
    try {
      this.meta = await adapterMeta();
      this.ifaces = this.ifaces.map(i => this.withMeta(i));
      for (const i of this.ifaces) {
        const cfg = this.settings.interfaces[i.id];
        // Until the user touches a network, keep its on/off state in sync with what it really is.
        if (cfg && !cfg.userSet) cfg.enabled = !i.virtual;
      }
      this.settingsStore.save();
    } finally { this.metaBusy = false; }
  }

  withMeta(i) {
    const m = this.meta && this.meta.get(i.id);
    if (!m) return i;
    return { ...i, kind: m.kind || i.kind, virtual: i.virtual || m.virtual, description: m.description, ssid: m.ssid };
  }

  /** Confirms each enabled adapter reaches the internet when sockets are bound to it. */
  async checkHealth() {
    if (this.healthBusy) return;
    this.healthBusy = true;
    try {
      await Promise.all(this.ifaces.filter(i => !i.virtual || this.settings.interfaces[i.id]?.enabled).map(async i => {
        const ms = await checkInternet(i.address);
        this.health.set(i.id, ms >= 0 ? { online: true, latency: ms, at: Date.now() } : { online: false, at: Date.now() });
      }));
    } finally { this.healthBusy = false; }
    this.emit('interfaces');
  }

  isOnline(id) {
    const h = this.health.get(id);
    if (!h) return true; // not checked yet: allow, the downloader backs off failing lanes anyway
    if (h.online) return true;
    // If every enabled network looks offline the probe hosts are probably blocked; don't strand downloads.
    const enabled = this.ifaces.filter(i => this.settings.interfaces[i.id]?.enabled);
    return enabled.every(i => this.health.get(i.id) && !this.health.get(i.id).online);
  }

  applyLimits() {
    const s = this.settings;
    this.globalLimiter.setRate((s.globalLimitKB || 0) * 1024);
    this.torrentEngine.setDownloadLimit((s.globalLimitKB || 0) * 1024);
    for (const [id, cfg] of Object.entries(s.interfaces)) {
      if (!this.limiters.has(id)) this.limiters.set(id, new Limiter(0));
      this.limiters.get(id).setRate((cfg.speedLimitKB || 0) * 1024);
    }
  }

  usageFor(id) {
    const u = this.settings.usage;
    if (u.date !== today()) { u.date = today(); u.bytes = {}; }
    return u.bytes[id] || 0;
  }

  overLimit(id) {
    const cfg = this.settings.interfaces[id];
    if (!cfg || !cfg.dailyLimitMB || !cfg.stopAtLimit) return false;
    return this.usageFor(id) >= cfg.dailyLimitMB * MB;
  }

  laneAllowed = id => {
    if (id === 'default') return !this.ifaces.length;
    const cfg = this.settings.interfaces[id];
    return !!cfg && cfg.enabled && this.ifaces.some(i => i.id === id) && !this.overLimit(id) && this.isOnline(id);
  };

  lanes = () => {
    if (!this.ifaces.length) return [{ id: 'default', address: null, connections: this.settings.connectionsPerNetwork, limiter: null }];
    return this.ifaces.filter(i => this.laneAllowed(i.id)).map(i => ({
      id: i.id, address: i.address, connections: this.settings.connectionsPerNetwork, limiter: this.limiters.get(i.id) || null
    }));
  };

  onBytes(itemId, laneId, n) {
    const u = this.settings.usage;
    if (u.date !== today()) { u.date = today(); u.bytes = {}; }
    u.bytes[laneId] = (u.bytes[laneId] || 0) + n;
    if (!this.ifMeters.has(laneId)) this.ifMeters.set(laneId, new Meter());
    this.ifMeters.get(laneId).add(n);
    if (!this.itemMeters.has(itemId)) this.itemMeters.set(itemId, new Meter());
    this.itemMeters.get(itemId).add(n);
    let lm = this.itemLane.get(itemId);
    if (!lm) this.itemLane.set(itemId, lm = new Map());
    if (!lm.has(laneId)) lm.set(laneId, new Meter());
    lm.get(laneId).add(n);
  }

  // ---------- adding ----------
  baseDir() { return this.settings.downloadDir || this.defaultDir; }

  async addMany(text, opts = {}) {
    const lines = String(text || '').split(/\s+/).map(s => s.trim()).filter(Boolean);
    const added = [];
    for (const line of lines) {
      const kind = classify(line);
      if (!kind) continue;
      if (kind === 'http') for (const u of expandPattern(line)) added.push(this.addHttp(u, opts));
      else added.push(await this.addTorrent(line, opts));
    }
    this.pump();
    this.emit('changed');
    return added.filter(Boolean).map(i => i.id);
  }

  addHttp(url, opts = {}) {
    const headers = {};
    if (opts.referrer) headers.Referer = opts.referrer;
    if (opts.cookie) headers.Cookie = opts.cookie;
    let name = '';
    try { name = decodeURIComponent(path.posix.basename(new URL(url).pathname)) || ''; } catch { /* ignore */ }
    const it = {
      id: crypto.randomUUID(), type: 'http', url, headers, name: name || url, filename: '', dir: opts.dir || this.baseDir(),
      customDir: !!opts.dir, size: 0, downloaded: 0, status: opts.paused ? 'paused' : 'queued', created: Date.now(),
      chunks: [], priority: opts.priority || 0, checksum: opts.checksum || null, category: ''
    };
    if (opts.filename) { it.filename = opts.filename; it.filenameLocked = true; it.name = opts.filename; }
    this.items.unshift(it);
    this.save();
    return it;
  }

  async addTorrent(source, opts = {}) {
    const it = {
      id: crypto.randomUUID(), type: 'torrent', source, name: 'Fetching metadata…', dir: opts.dir || this.baseDir(),
      customDir: !!opts.dir, size: 0, downloaded: 0, status: opts.paused ? 'paused' : 'queued', created: Date.now(), category: 'Torrents'
    };
    if (/^https?:/i.test(source)) {
      try { it.torrentB64 = (await fetchBuffer(source)).toString('base64'); } catch (e) { it.status = 'error'; it.error = e.message; }
    }
    if (!it.customDir && this.settings.categorize) it.dir = path.join(it.dir, 'Torrents');
    this.items.unshift(it);
    this.save();
    return it;
  }

  async addTorrentFile(file, opts = {}) {
    const buf = fs.readFileSync(file);
    const it = await this.addTorrent('file:' + path.basename(file), opts);
    it.torrentB64 = buf.toString('base64');
    it.name = path.basename(file, '.torrent');
    it.status = opts.paused ? 'paused' : 'queued';
    this.pump();
    this.emit('changed');
    return it;
  }

  // ---------- queue ----------
  scheduleOpen() {
    const sc = this.settings.schedule;
    if (!sc.enabled) return true;
    const now = new Date();
    const cur = now.getHours() * 60 + now.getMinutes();
    const [sh, sm] = sc.start.split(':').map(Number);
    const [eh, em] = sc.end.split(':').map(Number);
    const a = sh * 60 + sm, b = eh * 60 + em;
    return a <= b ? cur >= a && cur < b : cur >= a || cur < b;
  }

  pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      const open = this.scheduleOpen();
      const active = this.items.filter(i => i.status === 'downloading').length;
      if (!open) {
        if (active) for (const i of this.items.filter(i => i.status === 'downloading')) { this.pause(i.id, true); i.status = 'queued'; }
        return;
      }
      let slots = Math.max(1, this.settings.maxConcurrent) - active;
      const queued = this.items.filter(i => i.status === 'queued').sort((a, b) => (b.priority || 0) - (a.priority || 0));
      for (const it of queued) {
        if (slots <= 0) break;
        slots--;
        this.startItem(it);
      }
      const busy = this.items.some(i => ['downloading', 'queued', 'verifying'].includes(i.status));
      if (busy) this.hadWork = true;
      else if (this.hadWork) { this.hadWork = false; this.emit('queue-empty'); }
    } finally { this.pumping = false; }
  }

  startItem(it) {
    it.status = 'downloading';
    it.error = '';
    it.startedAt = Date.now();
    this.hadWork = true;
    if (it.type === 'torrent') return this.startTorrent(it);
    const d = new Downloader(it, {
      lanes: this.lanes,
      laneAllowed: this.laneAllowed,
      globalLimiter: this.globalLimiter,
      onBytes: (lane, n) => this.onBytes(it.id, lane, n),
      resolveDir: (item, name) => (!item.customDir && this.settings.categorize) ? path.join(this.baseDir(), categoryFor(name)) : item.dir
    });
    this.downloaders.set(it.id, d);
    d.on('update', () => this.emit('changed'));
    d.on('done', async () => {
      this.downloaders.delete(it.id);
      it.downloaded = it.size;
      it.chunks = [];
      it.category = categoryFor(it.filename);
      await this.finish(it);
    });
    d.on('error', async e => {
      await d.stop().catch(() => {});
      this.downloaders.delete(it.id);
      it.status = 'error';
      it.error = e.message;
      this.save();
      this.emit('item-error', it);
      this.emit('changed');
      this.pump();
    });
    d.start();
    this.emit('changed');
  }

  async startTorrent(it) {
    try {
      const input = it.torrentB64 ? Buffer.from(it.torrentB64, 'base64') : it.source;
      const t = await this.torrentEngine.add(input, it.dir);
      if (it.status !== 'downloading') { t.destroy(); return; }
      this.torrents.set(it.id, t);
      const onMeta = () => {
        it.name = t.name; it.size = t.length;
        if (!it.magnetSaved && !it.torrentB64) { it.torrentB64 = Buffer.from(t.torrentFile).toString('base64'); it.magnetSaved = true; }
        this.save();
      };
      if (t.ready) onMeta(); else t.once('ready', onMeta);
      t.once('done', () => { this.stopTorrent(it.id); it.downloaded = it.size; this.finish(it); });
      t.on('error', e => { this.stopTorrent(it.id); it.status = 'error'; it.error = e.message; this.emit('item-error', it); this.emit('changed'); this.pump(); });
    } catch (e) {
      it.status = 'error'; it.error = e.message;
      this.emit('item-error', it);
    }
    this.emit('changed');
  }

  stopTorrent(id) {
    const t = this.torrents.get(id);
    if (t) { try { t.destroy(); } catch { /* ignore */ } this.torrents.delete(id); }
  }

  async finish(it) {
    it.speed = 0;
    it.completedAt = Date.now();
    if (it.type === 'http' && it.checksum && it.checksum.hash) {
      it.status = 'verifying';
      this.emit('changed');
      try {
        const got = await hashFile(path.join(it.dir, it.filename), it.checksum.algo || 'sha256');
        it.verified = got.toLowerCase() === it.checksum.hash.toLowerCase().trim();
      } catch { it.verified = false; }
    }
    it.status = 'completed';
    this.save(true);
    this.emit('completed', it);
    this.emit('changed');
    this.pump();
  }

  // ---------- controls ----------
  find(id) { return this.items.find(i => i.id === id); }

  async pause(id, silent) {
    const it = this.find(id);
    if (!it || !['downloading', 'queued'].includes(it.status)) return;
    it.status = 'paused';
    it.speed = 0;
    if (it.type === 'torrent') this.stopTorrent(id);
    else {
      const d = this.downloaders.get(id);
      if (d) { this.downloaders.delete(id); await d.stop(); }
    }
    this.save();
    if (!silent) { this.emit('changed'); this.pump(); }
  }

  resume(id) {
    const it = this.find(id);
    if (!it || !['paused', 'error'].includes(it.status)) return;
    it.status = 'queued';
    it.error = '';
    this.pump();
    this.emit('changed');
  }

  async remove(id, deleteFiles) {
    const it = this.find(id);
    if (!it) return;
    await this.pause(id, true);
    this.stopTorrent(id);
    if (deleteFiles) {
      const f = it.type === 'http' ? path.join(it.dir, it.filename || '') : path.join(it.dir, it.name || '');
      for (const p of [f, f + '.dmpart']) { try { if (it.filename || it.type === 'torrent') fs.rmSync(p, { recursive: true, force: true }); } catch { /* ignore */ } }
    } else if (it.status !== 'completed' && it.filename) {
      try { fs.rmSync(path.join(it.dir, it.filename + '.dmpart'), { force: true }); } catch { /* ignore */ }
    }
    this.items.splice(this.items.indexOf(it), 1);
    this.itemMeters.delete(id); this.itemLane.delete(id);
    this.save();
    this.emit('changed');
    this.pump();
  }

  async retry(id) {
    const it = this.find(id);
    if (!it) return;
    if (it.status === 'error') this.resume(id);
  }

  pauseAll() { for (const it of [...this.items]) if (['downloading', 'queued'].includes(it.status)) this.pause(it.id, true); this.save(); this.emit('changed'); }
  resumeAll() { for (const it of this.items) if (['paused', 'error'].includes(it.status)) it.status = 'queued'; this.pump(); this.emit('changed'); }
  clearCompleted() { for (const it of [...this.items]) if (it.status === 'completed') this.items.splice(this.items.indexOf(it), 1); this.save(); this.emit('changed'); }

  setPriority(id, p) { const it = this.find(id); if (it) { it.priority = p; this.save(); this.emit('changed'); } }

  save(immediate) { this.itemsStore.save(immediate); this.settingsStore.save(immediate); }

  // ---------- stats ----------
  tick() {
    let total = 0;
    for (const it of this.items) {
      if (it.status === 'downloading') {
        if (it.type === 'torrent') {
          const t = this.torrents.get(it.id);
          if (t) {
            it.downloaded = t.downloaded; it.speed = t.downloadSpeed; it.peers = t.numPeers;
            if (t.length) { it.size = t.length; it.progress = t.progress; }
            it.eta = t.timeRemaining && isFinite(t.timeRemaining) ? Math.round(t.timeRemaining / 1000) : 0;
            total += it.speed;
          }
        } else {
          const d = this.downloaders.get(it.id);
          if (d && it.size) {
            it.downloaded = Math.max(0, it.size - d.remaining());
            const m = this.itemMeters.get(it.id);
            it.speed = m ? m.speed() : 0;
            it.eta = it.speed > 1 ? Math.round((it.size - it.downloaded) / it.speed) : 0;
            total += it.speed;
          } else if (d) {
            let got = 0; for (const c of it.chunks || []) got += Math.max(0, c.p - c.s);
            it.downloaded = got;
            const m = this.itemMeters.get(it.id); it.speed = m ? m.speed() : 0; total += it.speed;
          }
        }
      } else it.speed = 0;
    }
    const ifs = this.ifaces.map(i => {
      const cfg = this.settings.interfaces[i.id] || {};
      const m = this.ifMeters.get(i.id);
      const h = this.health.get(i.id);
      return {
        id: i.id, address: i.address, kind: i.kind, virtual: i.virtual, label: cfg.label || '', enabled: !!cfg.enabled,
        description: i.description || '', ssid: i.ssid || '',
        health: h ? (h.online ? 'online' : 'offline') : 'checking', latency: h && h.latency, inUse: this.laneAllowed(i.id),
        speed: m ? m.speed() : 0, usedToday: this.usageFor(i.id), over: this.overLimit(i.id),
        speedLimitKB: cfg.speedLimitKB || 0, dailyLimitMB: cfg.dailyLimitMB || 0, stopAtLimit: cfg.stopAtLimit !== false
      };
    });
    const light = this.items.map(it => {
      const lm = this.itemLane.get(it.id);
      let lanes = null;
      if (it.status === 'downloading' && lm) { lanes = {}; for (const [k, m] of lm) lanes[k] = m.speed(); }
      return {
        id: it.id, type: it.type, name: it.filename || it.name, url: it.url || it.source, dir: it.dir, size: it.size,
        downloaded: it.downloaded, status: it.status, speed: it.speed || 0, eta: it.eta || 0, error: it.error || '',
        note: it.note || '', category: it.category, created: it.created, completedAt: it.completedAt, peers: it.peers || 0,
        verified: it.verified, resumable: it.resumable, priority: it.priority || 0, lanes, hasChecksum: !!(it.checksum && it.checksum.hash)
      };
    });
    this.usageFor('_'); // rolls the day over if needed
    const usedToday = Object.values(this.settings.usage.bytes).reduce((a, b) => a + b, 0);
    this.emit('tick', { items: light, interfaces: ifs, total, usedToday, globalLimitKB: this.settings.globalLimitKB });
    if (Date.now() - this.lastSaved > 2500 && this.items.some(i => i.status === 'downloading')) { this.lastSaved = Date.now(); this.save(); }
    if (this.items.some(i => i.status === 'queued') && this.scheduleOpen()) this.pump();
    if (!this.scheduleOpenLast !== !this.scheduleOpen()) { this.scheduleOpenLast = this.scheduleOpen(); this.pump(); }
  }

  async shutdown() {
    clearInterval(this.ifTimer); clearInterval(this.tickTimer); clearInterval(this.healthTimer); clearInterval(this.metaTimer);
    for (const it of this.items) if (it.status === 'downloading') it.status = 'queued';
    await Promise.allSettled([...this.downloaders.values()].map(d => d.stop()));
    this.torrentEngine.destroy();
    this.itemsStore.flush(); this.settingsStore.flush();
  }
}

function hashFile(file, algo) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash(algo);
    fs.createReadStream(file).on('data', d => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

function fetchBuffer(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? require('https') : require('http');
    mod.get(url, { headers: { 'User-Agent': 'DownMan/1.0' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return fetchBuffer(new URL(res.headers.location, url).toString()).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const parts = [];
      res.on('data', d => parts.push(d));
      res.on('end', () => resolve(Buffer.concat(parts)));
      res.on('error', reject);
    }).on('error', reject);
  });
}

module.exports = { Manager, expandPattern, classify };
