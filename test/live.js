'use strict';
// Manual check against the real internet using this machine's physical networks.
// Usage: node test/live.js [url]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Downloader } = require('../src/main/engine/downloader');
const { listInterfaces } = require('../src/main/engine/netif');

const url = process.argv[2] || 'https://proof.ovh.net/files/10Mb.dat';
const lanes = listInterfaces().filter(i => !i.virtual).map(i => ({ id: i.id, address: i.address, connections: 6, limiter: null }));
console.log('lanes:', lanes.map(l => `${l.id}@${l.address}`).join(', ') || 'none');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-live-'));
const item = { id: 'live', url, dir, filename: '', size: 0, chunks: [] };
const per = {};
const t = Date.now();
const d = new Downloader(item, { lanes: () => lanes, laneAllowed: () => true, onBytes: (l, n) => { per[l] = (per[l] || 0) + n; } });
d.on('done', () => {
  const s = (Date.now() - t) / 1000;
  const size = fs.statSync(path.join(dir, item.filename)).size;
  console.log(`done ${item.filename} ${size} bytes in ${s.toFixed(1)}s (${(size / s / 1048576).toFixed(2)} MB/s) ranged=${item.resumable}`, per);
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(size === item.size ? 0 : 1);
});
d.on('error', e => { console.error('error', e.message); process.exit(1); });
d.start();
