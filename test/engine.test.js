'use strict';
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Downloader } = require('../src/main/engine/downloader');
const { Limiter } = require('../src/main/engine/limiter');
const { expandPattern, classify } = require('../src/main/engine/manager');

const DATA = crypto.randomBytes(24 * 1024 * 1024 + 123);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const hits = { ranged: 0, plain: 0 };

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/redir')) { res.writeHead(302, { Location: '/file.bin' }); return res.end(); }
  if (req.url.startsWith('/plain')) {
    hits.plain++;
    res.writeHead(200, { 'Content-Length': DATA.length, 'Content-Disposition': 'attachment; filename="plain.bin"' });
    return res.end(DATA);
  }
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  if (!range) { res.writeHead(200, { 'Content-Length': DATA.length }); return res.end(DATA); }
  hits.ranged++;
  const s = +range[1], e = range[2] ? Math.min(+range[2], DATA.length - 1) : DATA.length - 1;
  res.writeHead(206, { 'Content-Range': `bytes ${s}-${e}/${DATA.length}`, 'Content-Length': e - s + 1, 'Accept-Ranges': 'bytes' });
  res.end(DATA.subarray(s, e + 1));
});

function run(url, lanes, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-'));
  const item = { id: 'x', url, dir, filename: '', size: 0, chunks: [], ...extra };
  const perLane = {};
  const d = new Downloader(item, {
    bindLocal: true, lanes: () => lanes,
    laneAllowed: () => true,
    globalLimiter: null,
    onBytes: (l, n) => { perLane[l] = (perLane[l] || 0) + n; }
  });
  return new Promise((resolve, reject) => {
    d.on('done', () => resolve({ item, perLane, file: path.join(dir, item.filename), dir }));
    d.on('error', reject);
    d.start();
  });
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  // multi-lane segmented download, via a redirect
  let t = Date.now();
  let r = await run(base + '/redir', [
    { id: 'A', address: '127.0.0.1', connections: 4, limiter: null },
    { id: 'B', address: '127.0.0.1', connections: 4, limiter: null }
  ]);
  assert.strictEqual(sha(fs.readFileSync(r.file)), sha(DATA), 'segmented file matches');
  assert(r.perLane.A > 0 && r.perLane.B > 0, 'both lanes carried data ' + JSON.stringify(r.perLane));
  assert.strictEqual(r.perLane.A + r.perLane.B >= DATA.length, true);
  assert.strictEqual(r.item.filename, 'file.bin');
  console.log('ok segmented 2 lanes', JSON.stringify(r.perLane), Date.now() - t, 'ms');

  // server without range support
  r = await run(base + '/plain', [{ id: 'A', address: '127.0.0.1', connections: 4, limiter: null }]);
  assert.strictEqual(sha(fs.readFileSync(r.file)), sha(DATA));
  assert.strictEqual(r.item.filename, 'plain.bin');
  assert.strictEqual(r.item.resumable, false);
  console.log('ok non-range fallback');

  // per-lane speed limit is honoured (~4 MB/s on a 24 MB file => at least ~4s)
  t = Date.now();
  const lim = new Limiter(8 * 1024 * 1024);
  r = await run(base + '/file.bin', [{ id: 'A', address: '127.0.0.1', connections: 4, limiter: lim }]);
  const secs = (Date.now() - t) / 1000;
  assert(secs > 2.2, 'limiter slowed the download: ' + secs);
  assert.strictEqual(sha(fs.readFileSync(r.file)), sha(DATA));
  console.log('ok limiter', secs.toFixed(1), 's for 24MB @ 8MB/s');

  // pause then resume completes with correct bytes
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-'));
  const item = { id: 'y', url: base + '/file.bin', dir, filename: '', size: 0, chunks: [] };
  const slow = new Limiter(6 * 1024 * 1024);
  const mk = () => new Downloader(item, { bindLocal: true, lanes: () => [{ id: 'A', address: '127.0.0.1', connections: 3, limiter: slow }], laneAllowed: () => true, onBytes() {} });
  let d = mk();
  d.on('error', e => { throw e; });
  await d.start();
  await new Promise(r => setTimeout(r, 1200));
  await d.stop();
  const left = d.remaining();
  assert(left > 0 && left < DATA.length, 'partial progress kept: ' + left);
  d = mk();
  await new Promise((res, rej) => { d.on('done', res); d.on('error', rej); d.start(); });
  assert.strictEqual(sha(fs.readFileSync(path.join(dir, item.filename))), sha(DATA));
  console.log('ok pause/resume, remaining after pause', left);

  // local hosts ignore lane binding (a card's address can't reach loopback), so a bogus lane address still works
  {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-'));
    const it2 = { id: 'z', url: base + '/file.bin', dir: dir2, filename: '', size: 0, chunks: [] };
    const d2 = new Downloader(it2, { lanes: () => [{ id: 'A', address: '203.0.113.9', connections: 2, limiter: null }], laneAllowed: () => true, onBytes() {} });
    await new Promise((res, rej) => { d2.on('done', res); d2.on('error', rej); d2.start(); });
    assert.strictEqual(sha(fs.readFileSync(path.join(dir2, it2.filename))), sha(DATA));
    console.log('ok local host uses default route');
  }

  // IPv4-bound lane + hostname that resolves to IPv6 first (localhost -> ::1) must not fail with bind EINVAL
  {
    const r2 = await run(`http://localhost:${server.address().port}/file.bin`, [{ id: 'A', address: '127.0.0.1', connections: 3, limiter: null }]);
    assert.strictEqual(sha(fs.readFileSync(r2.file)), sha(DATA));
    console.log('ok IPv4 lane with dual-stack hostname');
  }

  // a lane whose address changes mid-download (adapter switched hotspot) keeps going on the new address
  if (process.platform !== 'darwin') { // macOS only has 127.0.0.1 on loopback by default
    const seen = new Set();
    const onReq = req => seen.add(req.socket.remoteAddress);
    server.on('request', onReq);
    const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-'));
    const it3 = { id: 'w', url: base + '/file.bin', dir: dir3, filename: '', size: 0, chunks: [] };
    let addr = '127.0.0.1';
    const lim3 = new Limiter(12 * 1024 * 1024);
    const d3 = new Downloader(it3, { bindLocal: true, lanes: () => [{ id: 'A', address: addr, connections: 2, limiter: lim3 }], laneAllowed: () => true, onBytes() {} });
    setTimeout(() => { addr = '127.0.0.2'; for (const r of d3.reqs) r.destroy(new Error('network changed')); }, 600);
    await new Promise((res, rej) => { d3.on('done', res); d3.on('error', rej); d3.start(); });
    server.off('request', onReq);
    assert.strictEqual(sha(fs.readFileSync(path.join(dir3, it3.filename))), sha(DATA));
    assert([...seen].some(a => a.endsWith('127.0.0.2')), 'used the new address: ' + [...seen].join(','));
    console.log('ok lane address change mid-download');
  }

  // helpers
  assert.deepStrictEqual(expandPattern('http://a/x[08-10].jpg'), ['http://a/x08.jpg', 'http://a/x09.jpg', 'http://a/x10.jpg']);
  assert.strictEqual(classify('magnet:?xt=urn:btih:abc'), 'torrent');
  assert.strictEqual(classify('https://a/b.torrent'), 'torrent-url');
  assert.strictEqual(classify('hello'), null);
  console.log('ok helpers');

  server.close();
  console.log('ALL PASSED');
  process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
