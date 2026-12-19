'use strict';
// Manual check: fetches metadata and the first few MB of the public-domain "Sintel" torrent.
const os = require('os');
const fs = require('fs');
const path = require('path');
const { TorrentEngine } = require('../src/main/engine/torrent');

const magnet = 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel&tr=udp%3A%2F%2Fexplodie.org%3A6969&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337&tr=wss%3A%2F%2Ftracker.webtorrent.dev&ws=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2F';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-tor-'));
const eng = new TorrentEngine();
const end = code => { eng.destroy(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(code); };
setTimeout(() => { console.log('timeout'); end(1); }, 90000);
eng.add(magnet, dir).then(t => {
  t.on('ready', () => console.log('metadata:', t.name, (t.length / 1048576).toFixed(1), 'MB'));
  const iv = setInterval(() => {
    if (t.downloaded > 3 * 1048576) { console.log('downloaded', (t.downloaded / 1048576).toFixed(1), 'MB from', t.numPeers, 'peers'); clearInterval(iv); end(0); }
  }, 500);
}).catch(e => { console.log('fail', e.message); end(1); });
