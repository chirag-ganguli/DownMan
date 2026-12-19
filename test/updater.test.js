'use strict';
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Updater, parseVersion, isNewer, parseManifest, pickAsset } = require('../src/main/updater-core');

const REPO = 'someone/down-man';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const SETUP = crypto.randomBytes(300 * 1024);
const ZIP = crypto.randomBytes(200 * 1024);

function manifest(over = {}) {
  return JSON.stringify(Object.assign({
    schema: 1, version: '1.2.0', tag: 'v1.2.0', commit: 'abcdef1234567890', channel: 'stable', notes: '- Faster\n- Fixes',
    page_url: `https://github.com/${REPO}/releases/tag/v1.2.0`,
    assets: {
      'DownMan-1.2.0-windows-x64-setup.exe': { sha256: sha(SETUP), size: SETUP.length },
      'DownMan-1.2.0-windows-x64-portable.exe': { sha256: sha(SETUP).toUpperCase(), size: SETUP.length },
      'DownMan-1.2.0-macos-arm64.zip': { sha256: sha(ZIP), size: ZIP.length },
      'DownMan-1.2.0-macos-x64.zip': { sha256: 'nothex', size: 1 }
    }
  }, over));
}

let served = {};
const server = http.createServer((req, res) => {
  const p = req.url;
  // GitHub answers /releases/latest/download/x with a redirect; mimic that (to the same origin).
  if (p === `/${REPO}/releases/latest/download/update.json`) { res.writeHead(302, { Location: `/${REPO}/releases/download/v1.2.0/update.json` }); return res.end(); }
  if (p === `/${REPO}/releases/download/v1.2.0/evil.exe`) { res.writeHead(302, { Location: 'https://evil.example/x.exe' }); return res.end(); }
  const body = served[p];
  if (body == null) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
});

const mk = (o = {}) => new Updater({
  repo: REPO, channel: 'stable', version: '1.0.0', commit: 'abcdef1234567890',
  env: { platform: 'win32', arch: 'x64', installKind: 'installed' }, base: `http://127.0.0.1:${server.address().port}`, ...o
});

(async () => {
  // versions
  assert.deepStrictEqual(parseVersion('v1.2.3'), [1, 2, 3, 1]);
  assert.deepStrictEqual(parseVersion('0.2'), [0, 2, 0, 1]);
  assert.strictEqual(isNewer('1.0.0', '1.0.0-rc.1'), true);
  assert.strictEqual(isNewer('v0.10.0', '0.9.9'), true);
  assert.strictEqual(isNewer('1.0.0', '1.0.0'), false);
  assert.strictEqual(isNewer('1.0.0', '1.0.1'), false);
  assert.strictEqual(isNewer('nightly', '1.0.0'), null);
  assert.strictEqual(parseVersion('1.2.3.4'), null);
  console.log('ok version parsing');

  // manifest validation
  assert.throws(() => parseManifest('not json'));
  assert.throws(() => parseManifest('{"schema":2,"version":"9.0.0","tag":"v9"}'), /schema 2/);
  assert.throws(() => parseManifest(manifest({ tag: '../../evil' })), /invalid release tag/);
  assert.throws(() => parseManifest(manifest({ tag: 'v1?x=1' })));
  const m = parseManifest('\uFEFF' + manifest());
  assert.strictEqual(m.assets['DownMan-1.2.0-windows-x64-portable.exe'].sha256, sha(SETUP), 'checksums normalised to lowercase');
  assert.ok(!m.assets['DownMan-1.2.0-macos-x64.zip'], 'bad checksum => asset dropped');
  console.log('ok manifest validation');

  // asset selection
  assert.strictEqual(pickAsset(m, { platform: 'win32', arch: 'x64', installKind: 'installed' }).name, 'DownMan-1.2.0-windows-x64-setup.exe');
  assert.strictEqual(pickAsset(m, { platform: 'win32', arch: 'x64', installKind: 'portable' }).name, 'DownMan-1.2.0-windows-x64-portable.exe');
  assert.strictEqual(pickAsset(m, { platform: 'darwin', arch: 'arm64', installKind: 'installed' }).name, 'DownMan-1.2.0-macos-arm64.zip');
  assert.strictEqual(pickAsset(m, { platform: 'darwin', arch: 'x64', installKind: 'installed' }), null, 'no valid asset => cannot self-install');
  assert.strictEqual(pickAsset(m, { platform: 'linux', arch: 'x64' }), null);
  console.log('ok asset selection');

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  served = {
    [`/${REPO}/releases/download/v1.2.0/update.json`]: manifest(),
    [`/${REPO}/releases/download/nightly/update.json`]: manifest({ tag: 'nightly', version: '1.0.0', commit: 'ffff000011112222' }),
    [`/${REPO}/releases/download/v1.2.0/DownMan-1.2.0-windows-x64-setup.exe`]: SETUP,
    [`/${REPO}/releases/download/v1.2.0/DownMan-1.2.0-macos-arm64.zip`]: Buffer.from(ZIP).fill(0, 0, 10) // tampered
  };

  // URLs never use the rate-limited API
  const real = new Updater({ repo: REPO, channel: 'stable', version: '1.0.0', env: {} });
  assert.strictEqual(real.manifestUrl(), `https://github.com/${REPO}/releases/latest/download/update.json`);
  assert.strictEqual(new Updater({ repo: REPO, channel: 'nightly', version: '1.0.0', env: {} }).manifestUrl(), `https://github.com/${REPO}/releases/download/nightly/update.json`);
  assert.ok(!real.manifestUrl().includes('api.github.com'));
  assert.strictEqual(new Updater({ repo: REPO, version: '1', env: {}, base: 'http://evil.example:80' }).base, 'https://github.com', 'only loopback test bases are accepted');
  assert.throws(() => real.validateUrl('https://evil.example/x.exe'));
  assert.throws(() => real.validateUrl(`http://github.com/${REPO}/releases/download/v1/x.exe`));
  console.log('ok update URLs');

  // stable: newer version available, follows the latest/ redirect
  let r = await mk().check();
  assert.strictEqual(r.available, true);
  assert.strictEqual(r.label, 'v1.2.0');
  assert.strictEqual(r.asset.name, 'DownMan-1.2.0-windows-x64-setup.exe');
  assert.ok(r.pageUrl.endsWith('/releases/tag/v1.2.0'));
  assert.strictEqual((await mk({ version: '1.2.0' }).check()).available, false, 'same version => up to date');
  assert.strictEqual((await mk({ version: '2.0.0' }).check()).available, false, 'local newer => up to date');
  console.log('ok stable check');

  // nightly compares commits
  assert.strictEqual((await mk({ channel: 'nightly', commit: 'ffff000011112222' }).check()).available, false);
  r = await mk({ channel: 'nightly', commit: 'abcdef1234567890' }).check();
  assert.strictEqual(r.available, true);
  assert.strictEqual(r.label, 'Latest build (ffff000)');
  console.log('ok nightly check');

  // foreign page URLs are replaced
  served[`/${REPO}/releases/download/v1.2.0/update.json`] = manifest({ page_url: 'https://evil.example/' });
  r = await mk().check();
  assert.strictEqual(r.pageUrl, `https://github.com/${REPO}/releases/tag/v1.2.0`);
  served[`/${REPO}/releases/download/v1.2.0/update.json`] = manifest();

  // download verifies SHA-256
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-upd-'));
  r = await mk().check();
  let progressSeen = 0;
  const file = await mk().download(r, path.join(dir, r.asset.name), { onProgress: d => { progressSeen = d; } });
  assert.strictEqual(sha(fs.readFileSync(file)), sha(SETUP));
  assert.strictEqual(progressSeen, SETUP.length);
  const mac = await mk({ env: { platform: 'darwin', arch: 'arm64', installKind: 'installed' } }).check();
  await assert.rejects(mk().download(mac, path.join(dir, 'mac.zip')), /SHA-256/);
  assert.ok(!fs.existsSync(path.join(dir, 'mac.zip')), 'failed download is deleted');
  console.log('ok download + checksum');

  // redirects to other hosts are refused, 404 explains itself, unconfigured repo is clear
  await assert.rejects(mk().download({ tag: 'v1.2.0', asset: { name: 'evil.exe', sha256: 'a'.repeat(64) } }, path.join(dir, 'e.exe')), /unexpected address/);
  await assert.rejects(mk({ repo: 'someone/missing' }).check(), /No update information found/);
  await assert.rejects(new Updater({ repo: '', version: '1.0.0', env: {} }).check(), /only available in builds published on GitHub/);
  console.log('ok refusals and errors');

  fs.rmSync(dir, { recursive: true, force: true });
  server.close();
  console.log('ALL UPDATER TESTS PASSED');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
