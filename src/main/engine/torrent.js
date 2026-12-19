'use strict';

/**
 * Thin lazy wrapper around WebTorrent (ESM-only, so loaded with dynamic import).
 * Torrent traffic follows the operating system's default route; WebTorrent cannot
 * bind peers to a specific network card.
 */
class TorrentEngine {
  constructor() { this.client = null; this.failed = null; }

  async ensure() {
    if (this.client) return this.client;
    if (this.failed) throw this.failed;
    try {
      const mod = await import('webtorrent');
      const WebTorrent = mod.default || mod;
      this.client = new WebTorrent({ utp: false });
      this.client.on('error', e => console.error('webtorrent', e.message));
      return this.client;
    } catch (e) {
      this.failed = new Error('Torrent support is unavailable: ' + e.message);
      throw this.failed;
    }
  }

  async add(input, dir) {
    const client = await this.ensure();
    return new Promise((resolve, reject) => {
      let t;
      try { t = client.add(input, { path: dir }); } catch (e) { return reject(e); }
      t.once('error', reject);
      resolve(t);
    });
  }

  setDownloadLimit(bytesPerSec) {
    if (this.client) this.client.throttleDownload(bytesPerSec > 0 ? bytesPerSec : -1);
  }

  destroy() { if (this.client) { try { this.client.destroy(); } catch { /* ignore */ } this.client = null; } }
}

module.exports = { TorrentEngine };
