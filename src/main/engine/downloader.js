'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { EventEmitter } = require('events');

const UA = 'Mozilla/5.0 (compatible; DownMan/1.0)';
const MIN_CHUNK = 1024 * 1024;
const MAX_CHUNK = 16 * 1024 * 1024;
const MIN_STEAL = 512 * 1024;
const STALL_MS = 20000;
const LANE_MAX_FAILS = 5;

const sleep = ms => new Promise(r => setTimeout(r, ms));

// A socket bound to an IPv4 address can only reach IPv4 servers (and the same for IPv6). Without this,
// dual-stack hosts resolve to IPv6 first and the bind fails with EINVAL.
function familyOf(addr) { return !addr ? undefined : addr.includes(':') ? 6 : 4; }

// One keep-alive pool per (protocol, local address): sockets stay pinned to their network card,
// and later chunks reuse them instead of paying a new TCP + TLS handshake each time.
const agents = new Map();
function agentFor(protocol, localAddress) {
  const key = protocol + '|' + (localAddress || '');
  let a = agents.get(key);
  if (!a) {
    const Agent = protocol === 'https:' ? https.Agent : http.Agent;
    a = new Agent({ keepAlive: true, keepAliveMsecs: 15000, maxFreeSockets: 32, scheduling: 'fifo', localAddress: localAddress || undefined, family: familyOf(localAddress) });
    agents.set(key, a);
  }
  return a;
}

function sanitizeName(n) {
  return String(n || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').replace(/[. ]+$/, '').slice(0, 180) || 'download';
}

function nameFromHeaders(headers, url) {
  const cd = headers['content-disposition'];
  if (cd) {
    let m = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/i.exec(cd);
    if (m) { try { return sanitizeName(decodeURIComponent(m[1].trim())); } catch { /* fall through */ } }
    m = /filename\s*=\s*"?([^";]+)"?/i.exec(cd);
    if (m) return sanitizeName(m[1].trim());
  }
  try {
    const p = decodeURIComponent(new URL(url).pathname);
    const base = path.posix.basename(p);
    if (base) return sanitizeName(base);
  } catch { /* ignore */ }
  return 'download';
}

function uniquePath(dir, name) {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = name, i = 1;
  while (fs.existsSync(path.join(dir, candidate)) || fs.existsSync(path.join(dir, candidate + '.dmpart'))) {
    candidate = `${stem} (${i++})${ext}`;
  }
  return candidate;
}

/**
 * Segmented multi-interface HTTP(S) downloader.
 *
 * item: { id, url, dir, filename, size, chunks:[{s,e,p}], headers?, resumable }
 * ctx:  { lanes(): [{id,address,connections,limiter}], globalLimiter, onBytes(laneId,n), laneAllowed(laneId) }
 */
class Downloader extends EventEmitter {
  constructor(item, ctx) {
    super();
    this.item = item;
    this.ctx = ctx;
    this.running = false;
    this.reqs = new Set();
    this.workers = new Map(); // laneId -> count
    this.workerPromises = new Set();
    this.laneFails = new Map(); // laneId -> {n, until}
    this.fh = null;
    this.resolvedUrl = null;
    this.totalFails = 0;
    this.laneBytes = new Map();
  }

  get partPath() { return path.join(this.item.dir, this.item.filename + '.dmpart'); }
  get finalPath() { return path.join(this.item.dir, this.item.filename); }

  // ---------- HTTP ----------
  request(url, { lane, range, redirects = 0 } = {}) {
    return new Promise((resolve, reject) => {
      if (redirects > 10) return reject(new Error('Too many redirects'));
      if (!this.running && !this.probing) return reject(new Error('aborted'));
      let u;
      try { u = new URL(url); } catch { return reject(new Error('Invalid URL')); }
      const mod = u.protocol === 'https:' ? https : u.protocol === 'http:' ? http : null;
      if (!mod) return reject(new Error('Unsupported protocol ' + u.protocol));
      const headers = Object.assign({ 'User-Agent': UA, 'Accept': '*/*', 'Accept-Encoding': 'identity' }, this.item.headers || {});
      if (range) headers.Range = range;
      const addr = lane && lane.address ? lane.address : undefined;
      const opts = { method: 'GET', headers, agent: agentFor(u.protocol, addr) };
      if (addr) { opts.localAddress = addr; opts.family = familyOf(addr); }
      const req = mod.request(u, opts, res => {
        const sc = res.statusCode;
        if (sc >= 300 && sc < 400 && res.headers.location) {
          res.resume();
          this.reqs.delete(req);
          const next = new URL(res.headers.location, u).toString();
          return this.request(next, { lane, range, redirects: redirects + 1 }).then(resolve, reject);
        }
        res.finalUrl = u.toString();
        resolve(res);
      });
      this.reqs.add(req);
      req.setTimeout(STALL_MS, () => req.destroy(new Error('Connection timed out')));
      req.on('error', e => { this.reqs.delete(req); reject(e); });
      req.on('close', () => this.reqs.delete(req));
      req.end();
    });
  }

  async probe() {
    let lastErr;
    // Networks come and go (switching hotspots, plugging in a phone), so retry network errors
    // for about half a minute before giving up. HTTP errors from the server fail right away.
    for (let attempt = 0; attempt < 6; attempt++) {
      const lanes = this.laneList().length ? this.laneList() : this.pickLanes();
      for (const lane of lanes) {
        try { return await this.probeVia(lane); } catch (e) { lastErr = e; if (e.status) throw e; }
      }
      if (!this.running) break;
      this.item.note = 'Connecting… (retrying)';
      this.emit('update');
      await sleep(1000 * 2 ** Math.min(attempt, 3));
    }
    throw lastErr;
  }

  async probeVia(lane) {
    this.probing = true;
    try {
      const res = await this.request(this.item.url, { lane, range: 'bytes=0-0' });
      const h = res.headers;
      res.destroy();
      if (res.statusCode >= 400) { const e = new Error(`Server responded ${res.statusCode} ${res.statusMessage || ''}`.trim()); e.status = res.statusCode; throw e; }
      let size = 0, ranges = false;
      if (res.statusCode === 206) {
        const m = /\/(\d+)$/.exec(h['content-range'] || '');
        if (m) { size = parseInt(m[1], 10); ranges = true; }
      } else {
        size = parseInt(h['content-length'] || '0', 10) || 0;
      }
      this.resolvedUrl = res.finalUrl;
      return { size, ranges, name: nameFromHeaders(h, res.finalUrl), type: h['content-type'] };
    } finally { this.probing = false; }
  }

  // ---------- lanes ----------
  /** Hosts on this machine or the local network can't be reached through other cards; use the OS route. */
  get isLocal() {
    if (this._local != null) return this._local;
    if (this.ctx.bindLocal) return (this._local = false); // tests simulate several lanes on loopback
    let h = '';
    try { h = new URL(this.item.url).hostname.replace(/^\[|\]$/g, ''); } catch { /* ignore */ }
    this._local = h === 'localhost' || h === '::1' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /\.local$/i.test(h);
    return this._local;
  }

  /** Lanes allowed right now. Caps must hold, so this never invents a default route for remote hosts. */
  laneList() {
    if (this.isLocal) {
      const conns = Math.max(4, ...this.ctx.lanes().map(l => l.connections));
      return [{ id: 'local', address: null, connections: conns, limiter: null }];
    }
    return this.ctx.lanes();
  }

  laneOk(id) { return id === 'local' || this.ctx.laneAllowed(id); }

  pickLanes() {
    const lanes = this.laneList();
    return lanes.length ? lanes : [{ id: 'default', address: null, connections: 4, limiter: null }];
  }

  // ---------- control ----------
  async start() {
    if (this.running) return;
    this.running = true;
    const it = this.item;
    try {
      await fsp.mkdir(it.dir, { recursive: true });
      if (!it.size || !it.chunks || !it.chunks.length) {
        it.note = 'Contacting server…';
        this.emit('update');
        const info = await this.probe();
        it.size = info.size;
        it.resumable = info.ranges && info.size > 0;
        it.mime = info.type;
        if (!it.filenameLocked) {
          if (this.ctx.resolveDir) it.dir = this.ctx.resolveDir(it, info.name);
          await fsp.mkdir(it.dir, { recursive: true });
          it.filename = uniquePath(it.dir, info.name);
          it.filenameLocked = true;
        }
        if (it.resumable) {
          const total = this.pickLanes().reduce((a, l) => a + l.connections, 0) || 4;
          const cs = Math.min(MAX_CHUNK, Math.max(MIN_CHUNK, Math.ceil(it.size / (total * 8))));
          it.chunks = [];
          for (let s = 0; s < it.size; s += cs) it.chunks.push({ s, e: Math.min(s + cs, it.size) - 1, p: s });
        } else {
          it.chunks = [{ s: 0, e: it.size ? it.size - 1 : Number.MAX_SAFE_INTEGER, p: 0 }];
        }
      }
      it.note = '';
      const exists = fs.existsSync(this.partPath);
      if (!exists) for (const c of it.chunks) c.p = c.s;
      this.fh = await fsp.open(this.partPath, exists ? 'r+' : 'w+');
      if (!exists && it.size) { try { await this.fh.truncate(it.size); } catch { /* sparse not supported */ } }
      this.emit('update');
      this.timer = setInterval(() => this.reconcile(), 1500);
      this.reconcile();
    } catch (e) {
      this.running = false;
      this.emit('error', e);
    }
  }

  async stop() {
    this.running = false;
    clearInterval(this.timer);
    for (const r of this.reqs) r.destroy(new Error('aborted'));
    await Promise.allSettled([...this.workerPromises]);
    if (this.fh) { try { await this.fh.close(); } catch { /* ignore */ } this.fh = null; }
  }

  remaining() {
    let n = 0;
    for (const c of this.item.chunks || []) if (c.p <= c.e) n += c.e - c.p + 1;
    return n;
  }

  /** True if a worker started now would find a chunk to claim or steal. */
  hasClaimable() {
    const chunks = this.item.chunks;
    let best = 0;
    for (const c of chunks) {
      if (c.p > c.e) continue;
      if (!c.busy) return true;
      best = Math.max(best, c.e - c.p + 1);
    }
    return !!this.item.resumable && best >= MIN_STEAL * 2;
  }

  reconcile() {
    if (!this.running) return;
    const it = this.item;
    const pending = this.item.chunks.some(c => c.p <= c.e);
    if (!pending) return this.maybeFinish();
    const lanes = this.laneList();
    const now = Date.now();
    let spawned = 0;
    for (const lane of lanes) {
      if (!this.laneOk(lane.id)) continue;
      const f = this.laneFails.get(lane.id);
      if (f && f.until > now) continue;
      const want = it.resumable ? lane.connections : 1;
      let have = this.workers.get(lane.id) || 0;
      const totalWorkers = [...this.workers.values()].reduce((a, b) => a + b, 0);
      if (!it.resumable && totalWorkers >= 1) break;
      while (have < want) {
        if (!it.resumable && spawned >= 1) break;
        if (!this.hasClaimable()) break;
        have++; spawned++;
        this.workers.set(lane.id, have);
        const p = this.worker(lane).finally(() => {
          this.workers.set(lane.id, Math.max(0, (this.workers.get(lane.id) || 1) - 1));
          this.workerPromises.delete(p);
          if (this.running) this.reconcile();
        });
        this.workerPromises.add(p);
      }
    }
    const active = [...this.workers.values()].reduce((a, b) => a + b, 0);
    it.note = active === 0 ? 'Waiting for an available connection…' : '';
  }

  async maybeFinish() {
    if (this.finishing) return;
    const active = [...this.workers.values()].reduce((a, b) => a + b, 0);
    if (active > 0 || this.remaining() > 0) return;
    this.finishing = true;
    const it = this.item;
    await this.stop();
    try {
      if (it.size && !it.resumable) {
        // size from content-length of a non-range response
      }
      await fsp.rename(this.partPath, this.finalPath);
      if (!it.size) { const st = await fsp.stat(this.finalPath); it.size = st.size; }
      this.emit('done');
    } catch (e) { this.emit('error', e); }
  }

  // ---------- chunk scheduling ----------
  nextChunk() {
    const chunks = this.item.chunks;
    for (const c of chunks) if (!c.busy && c.p <= c.e) { c.busy = true; return c; }
    if (!this.item.resumable) return null;
    // Work stealing: split the biggest in-flight chunk so idle lanes help finish it.
    let best = null;
    for (const c of chunks) if (c.busy && c.p <= c.e && (!best || c.e - c.p > best.e - best.p)) best = c;
    if (!best || best.e - best.p + 1 < MIN_STEAL * 2) return null;
    const mid = best.p + Math.floor((best.e - best.p) / 2);
    const nc = { s: mid + 1, e: best.e, p: mid + 1, busy: true };
    best.e = mid;
    chunks.push(nc);
    return nc;
  }

  async worker(lane) {
    while (this.running) {
      if (!this.laneOk(lane.id)) return;
      // Pick up a new address if the adapter rejoined (e.g. switched hotspot); old failures don't count.
      const fresh = this.laneList().find(l => l.id === lane.id);
      if (!fresh) return;
      if (fresh.address !== lane.address) this.laneFails.delete(lane.id);
      lane = fresh;
      const chunk = this.nextChunk();
      if (!chunk) return;
      try {
        await this.fetchChunk(chunk, lane);
        this.laneFails.delete(lane.id);
        this.totalFails = 0;
      } catch (e) {
        chunk.busy = false;
        if (!this.running) return;
        this.item.lastError = e.message;
        this.totalFails++;
        const f = this.laneFails.get(lane.id) || { n: 0, until: 0 };
        f.n++;
        if (e.status === 403 || e.status === 410) this.resolvedUrl = null;
        if (f.n >= LANE_MAX_FAILS) { f.until = Date.now() + 30000; f.n = 0; this.laneFails.set(lane.id, f); return; }
        this.laneFails.set(lane.id, f);
        if (e.fatal || this.totalFails > 40) { this.running = false; this.fatal = e; this.emit('error', e); return; }
        await sleep(Math.min(8000, 500 * 2 ** f.n));
      }
    }
  }

  async fetchChunk(chunk, lane) {
    const it = this.item;
    const url = this.resolvedUrl || it.url;
    const ranged = it.resumable;
    if (!ranged) chunk.p = 0;
    const res = await this.request(url, { lane, range: ranged ? `bytes=${chunk.p}-${chunk.e}` : undefined });
    if (res.statusCode >= 400 || (ranged && res.statusCode !== 206)) {
      res.destroy();
      const err = new Error(ranged && res.statusCode === 200 ? 'Server stopped supporting ranges' : `Server responded ${res.statusCode}`);
      err.status = res.statusCode;
      if (res.statusCode === 404 || res.statusCode === 401) err.fatal = true;
      throw err;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = err => { if (settled) return; settled = true; res.destroy(); err ? reject(err) : resolve(); };
      res.on('error', done);
      res.on('aborted', () => done(new Error('Connection lost')));
      let inflight = Promise.resolve();
      res.on('end', () => {
        inflight.then(() => {
          if (settled) return;
          if (chunk.p <= chunk.e && it.size) return done(new Error('Connection closed early'));
          if (!it.size) chunk.e = chunk.p - 1; // unknown length stream finished
          done();
        });
      });
      res.on('data', buf => {
        res.pause();
        inflight = (async () => {
          if (!this.running || !this.laneOk(lane.id)) return done(new Error('aborted'));
          let len = buf.length;
          if (chunk.p + len - 1 > chunk.e) len = chunk.e - chunk.p + 1; // chunk was shrunk by a thief
          if (len <= 0) return done();
          const waits = [lane.limiter && lane.limiter.take(len), this.ctx.globalLimiter && this.ctx.globalLimiter.take(len)].filter(Boolean);
          if (waits.length) await Promise.all(waits);
          if (!this.running) return done(new Error('aborted'));
          await this.fh.write(buf, 0, len, chunk.p);
          chunk.p += len;
          this.ctx.onBytes(lane.id, len);
          this.laneBytes.set(lane.id, (this.laneBytes.get(lane.id) || 0) + len);
          if (chunk.p > chunk.e) return done();
          res.resume();
        })().catch(done);
        return inflight;
      });
    }).finally(() => { chunk.busy = false; });
  }
}

module.exports = { Downloader, sanitizeName, uniquePath, nameFromHeaders };
