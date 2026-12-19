'use strict';
/**
 * Self-update from GitHub Releases. No Electron imports here so it can be unit tested.
 *
 * The updater never calls the GitHub REST API: anonymous API calls are limited to 60 per hour
 * per public IP, which shared (carrier-grade NAT) connections exhaust quickly. Instead CI
 * publishes a small `update.json` manifest as a release asset and the app downloads it like any
 * other release file:
 *
 *   stable  (built from a v* tag)   -> releases/latest/download/update.json, compares versions
 *   nightly (built from main)       -> releases/download/nightly/update.json, compares commits
 *   dev     (local / npm start)     -> never checks automatically
 *
 * The manifest lists the SHA-256 of every asset and each download must match it.
 * Keep the field names in sync with the "Write update manifest" step in .github/workflows/release.yml.
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const crypto = require('crypto');

const MANIFEST_NAME = 'update.json';
const MAX_MANIFEST = 256 * 1024;
const MAX_DOWNLOAD = 700 * 1024 * 1024;
// GitHub redirects release downloads to its CDN; only follow redirects to these hosts.
const REDIRECT_HOSTS = /^(github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com|[a-z0-9-]+\.githubusercontent\.com)$/i;

/** "v1.2.3", "1.2", "1.2.3-rc.1" -> [major, minor, patch, isRelease]; pre-releases sort first. */
function parseVersion(s) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(s || '').trim());
  if (!m) return null;
  return [+m[1], +(m[2] || 0), +(m[3] || 0), m[4] ? 0 : 1];
}
function isNewer(remote, local) {
  const a = parseVersion(remote), b = parseVersion(local);
  if (!a || !b) return null;
  for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** Tags are spliced into download URLs, so only allow plain tag characters. */
const isSafeTag = t => typeof t === 'string' && t.length > 0 && t.length <= 64 && /^[A-Za-z0-9._+-]+$/.test(t);
const isSafeName = n => typeof n === 'string' && n.length <= 200 && /^[A-Za-z0-9._+-]+$/.test(n);

function parseManifest(text) {
  let m;
  try { m = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { throw new Error('Update information is malformed.'); }
  if (!m || typeof m !== 'object') throw new Error('Update information is malformed.');
  if (m.schema !== 1) throw new Error(`This version of DownMan can't read the new update format (schema ${m.schema}). Please download the latest release manually.`);
  if (!isSafeTag(m.tag)) throw new Error('Update information contains an invalid release tag.');
  const assets = {};
  for (const [name, a] of Object.entries(m.assets || {})) {
    const sha = String(a && a.sha256 || '').trim().toLowerCase();
    if (isSafeName(name) && /^[0-9a-f]{64}$/.test(sha)) assets[name] = { sha256: sha, size: Math.max(0, +a.size || 0) };
  }
  return {
    version: String(m.version || ''), tag: m.tag, commit: String(m.commit || ''), channel: String(m.channel || ''),
    notes: String(m.notes || '').slice(0, 4000), pageUrl: String(m.page_url || ''), assets
  };
}

/** Which release file this copy of DownMan updates itself from. */
function assetPattern({ platform, arch, installKind }) {
  if (platform === 'win32') return installKind === 'portable' ? /-windows-x64-portable\.exe$/ : /-windows-x64-setup\.exe$/;
  if (platform === 'darwin') return new RegExp(`-macos-${arch === 'arm64' ? 'arm64' : 'x64'}\\.zip$`);
  return null;
}
function pickAsset(manifest, env) {
  const rx = assetPattern(env);
  if (!rx) return null;
  const name = Object.keys(manifest.assets).find(n => rx.test(n));
  return name ? { name, ...manifest.assets[name] } : null;
}

class Updater {
  /**
   * repo: "owner/name"; channel: stable | nightly | dev; commit: full SHA of this build;
   * version: this app's version; env: { platform, arch, installKind }.
   * base: override of https://github.com for tests (only http://127.0.0.1 is accepted).
   */
  constructor({ repo, channel, commit, version, env, base, userAgent }) {
    this.repo = repo; this.channel = channel || 'dev'; this.commit = commit || ''; this.version = version; this.env = env;
    this.base = 'https://github.com';
    if (base && /^http:\/\/127\.0\.0\.1:\d+$/.test(base)) this.base = base;
    this.userAgent = userAgent || `DownMan/${version}`;
  }

  get configured() { return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(this.repo || ''); }
  releasesPage() { return `https://github.com/${this.repo}/releases`; }
  manifestUrl() {
    return this.channel === 'nightly'
      ? `${this.base}/${this.repo}/releases/download/nightly/${MANIFEST_NAME}`
      : `${this.base}/${this.repo}/releases/latest/download/${MANIFEST_NAME}`;
  }
  assetUrl(tag, name) { return `${this.base}/${this.repo}/releases/download/${tag}/${name}`; }
  validateUrl(url) {
    if (!String(url).startsWith(`${this.base}/${this.repo}/releases/download/`) && !String(url).startsWith(`${this.base}/${this.repo}/releases/latest/download/`)) {
      throw new Error('Refusing to download from an unexpected address.');
    }
  }

  /** One GET with redirects limited to GitHub hosts. Resolves with the response stream. */
  get(url, redirects = 0) {
    return new Promise((resolve, reject) => {
      if (redirects > 5) return reject(new Error('Too many redirects from GitHub.'));
      const u = new URL(url);
      const mod = u.protocol === 'https:' ? https : http;
      const req = mod.get(u, { headers: { 'User-Agent': this.userAgent, Accept: '*/*' }, timeout: 20000 }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const next = new URL(res.headers.location, u);
          const local = this.base !== 'https://github.com' && next.origin === this.base;
          if (!local && (next.protocol !== 'https:' || !REDIRECT_HOSTS.test(next.hostname))) return reject(new Error('GitHub redirected to an unexpected address.'));
          return this.get(next.toString(), redirects + 1).then(resolve, reject);
        }
        if (res.statusCode !== 200) {
          res.resume();
          const err = new Error(describeStatus(res.statusCode, this.repo));
          err.status = res.statusCode;
          return reject(err);
        }
        resolve(res);
      });
      req.on('timeout', () => req.destroy(new Error('Timed out contacting GitHub. Check your connection.')));
      req.on('error', e => reject(/timed out/i.test(e.message) ? e : new Error('Could not reach GitHub: ' + e.message)));
    });
  }

  async fetchManifest() {
    const res = await this.get(this.manifestUrl());
    const chunks = []; let n = 0;
    for await (const c of res) { n += c.length; if (n > MAX_MANIFEST) { res.destroy(); throw new Error('Update information is too large.'); } chunks.push(c); }
    return parseManifest(Buffer.concat(chunks).toString('utf8'));
  }

  /** -> { available: false } | { available: true, label, notes, pageUrl, asset|null, tag } */
  async check() {
    if (!this.configured) throw new Error('Update checks are only available in builds published on GitHub.');
    const m = await this.fetchManifest();
    let available, label;
    if (this.channel === 'nightly') {
      available = !(m.commit && this.commit && m.commit.toLowerCase() === this.commit.toLowerCase());
      label = m.commit ? `Latest build (${m.commit.slice(0, 7)})` : 'Latest build';
    } else {
      const newer = isNewer(m.version, this.version);
      if (newer === null) throw new Error(`Unrecognised release version “${m.version}”.`);
      available = newer;
      label = 'v' + m.version.replace(/^v/i, '');
    }
    if (!available) return { available: false, label };
    const pagePrefix = `https://github.com/${this.repo}/`;
    return {
      available: true, label, tag: m.tag, notes: m.notes,
      pageUrl: m.pageUrl.startsWith(pagePrefix) ? m.pageUrl : `https://github.com/${this.repo}/releases/tag/${m.tag}`,
      asset: pickAsset(m, this.env)
    };
  }

  /** Streams an asset to `dest`, hashing as it goes. Throws unless the SHA-256 matches. */
  async download(info, dest, { onProgress, signal } = {}) {
    const a = info.asset;
    if (!a) throw new Error('There is no installable package for this system.');
    const url = this.assetUrl(info.tag, a.name);
    this.validateUrl(url);
    const res = await this.get(url);
    const total = +res.headers['content-length'] || a.size || 0;
    if (total > MAX_DOWNLOAD) { res.destroy(); throw new Error('The update is unexpectedly large.'); }
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(dest);
    let done = 0;
    try {
      await new Promise((resolve, reject) => {
        const abort = () => { res.destroy(); reject(new Error('Update cancelled.')); };
        if (signal) { if (signal.aborted) return abort(); signal.addEventListener('abort', abort, { once: true }); }
        res.on('data', c => {
          done += c.length;
          if (done > MAX_DOWNLOAD) { res.destroy(); return reject(new Error('The update is unexpectedly large.')); }
          hash.update(c);
          if (!out.write(c)) { res.pause(); out.once('drain', () => res.resume()); }
          if (onProgress) onProgress(done, total);
        });
        res.on('end', () => out.end(resolve));
        res.on('error', e => reject(new Error('Download failed: ' + e.message)));
        res.on('aborted', () => reject(new Error('Download was interrupted.')));
        out.on('error', e => reject(new Error('Cannot save the update: ' + e.message)));
      });
    } catch (e) {
      out.destroy(); try { fs.rmSync(dest, { force: true }); } catch { /* ignore */ }
      throw e;
    }
    if (hash.digest('hex') !== a.sha256) {
      try { fs.rmSync(dest, { force: true }); } catch { /* ignore */ }
      throw new Error('The downloaded update failed its SHA-256 check. Nothing was changed.');
    }
    return dest;
  }
}

function describeStatus(code, repo) {
  if (code === 404) return `No update information found at github.com/${repo}. Either nothing has been released yet, or the repository is private.`;
  if (code === 403 || code === 429) return 'GitHub is temporarily refusing requests from your network. Try again in a few minutes.';
  return `GitHub returned HTTP ${code}.`;
}

module.exports = { Updater, parseVersion, isNewer, parseManifest, pickAsset, assetPattern, isSafeTag };
