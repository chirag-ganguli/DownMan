'use strict';
const http = require('http');
const { execFile } = require('child_process');

/**
 * Extra facts about network adapters that os.networkInterfaces() can't tell us:
 * the real adapter type (so "Ethernet 3" is recognised as phone USB tethering),
 * the Wi-Fi network name, whether it's a virtual adapter, and whether it
 * actually reaches the internet when sockets are bound to it.
 */

const run = (cmd, args, timeout = 8000) => new Promise(resolve => {
  execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 1 << 20 }, (err, stdout) => resolve(err ? '' : String(stdout)));
});

const USB_RX = /remote ndis|rndis|android|iphone|apple mobile device|usb.*(ethernet|lan|modem)|tether|mobile broadband|wwan/i;
const WIFI_RX = /wi-?fi|wireless|802\.11|wlan|airport/i;
const VIRTUAL_RX = /hyper-v|virtualbox|vmware|vethernet|tap-|tap adapter|wintun|wireguard|tailscale|zerotier|openvpn|vpn|virtual|loopback|npcap|wi-fi direct|bluetooth/i;

function classify(text, media) {
  if (VIRTUAL_RX.test(text) && !/usb/i.test(text)) return { kind: 'other', virtual: true };
  if (USB_RX.test(text)) return { kind: 'usb', virtual: false };
  if (WIFI_RX.test(text) || /802\.11|wireless/i.test(media || '')) return { kind: 'wifi', virtual: false };
  return { kind: 'ethernet', virtual: false };
}

async function windowsMeta() {
  const ps = [
    '$ErrorActionPreference="SilentlyContinue";',
    '$a=@(Get-NetAdapter | Select-Object Name,InterfaceDescription,PhysicalMediaType);',
    '$p=@(Get-NetConnectionProfile | Select-Object InterfaceAlias,Name);',
    '[pscustomobject]@{a=$a;p=$p} | ConvertTo-Json -Depth 3 -Compress'
  ].join(' ');
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 12000);
  const meta = new Map();
  let j;
  try { j = JSON.parse(out); } catch { return meta; }
  const arr = v => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const profiles = new Map(arr(j.p).map(p => [p.InterfaceAlias, p.Name]));
  for (const a of arr(j.a)) {
    const c = classify(`${a.InterfaceDescription} ${a.Name}`, a.PhysicalMediaType);
    meta.set(a.Name, { description: a.InterfaceDescription || '', ...c, ssid: c.kind === 'wifi' ? (profiles.get(a.Name) || '') : '' });
  }
  return meta;
}

async function macMeta() {
  const meta = new Map();
  const out = await run('networksetup', ['-listallhardwareports']);
  const blocks = out.split(/\n\s*\n/);
  for (const b of blocks) {
    const port = /Hardware Port:\s*(.+)/.exec(b);
    const dev = /Device:\s*(\S+)/.exec(b);
    if (!port || !dev) continue;
    const name = port[1].trim();
    let c;
    if (/iphone|ipad|usb.*(tether|modem)|android|rndis/i.test(name)) c = { kind: 'usb', virtual: false };
    else if (/wi-?fi|airport/i.test(name)) c = { kind: 'wifi', virtual: false };
    else if (/thunderbolt bridge|bluetooth/i.test(name)) c = { kind: 'other', virtual: true };
    else if (/ethernet|lan|usb|thunderbolt|adapter/i.test(name)) c = { kind: 'ethernet', virtual: false };
    else c = classify(name);
    meta.set(dev[1], { description: name, ...c, ssid: '' });
  }
  await Promise.all([...meta].filter(([, m]) => m.kind === 'wifi').map(async ([dev, m]) => {
    const s = await run('networksetup', ['-getairportnetwork', dev], 4000);
    const mm = /Network:\s*(.+)/.exec(s);
    if (mm) m.ssid = mm[1].trim();
  }));
  return meta;
}

async function adapterMeta() {
  try {
    if (process.platform === 'win32') return await windowsMeta();
    if (process.platform === 'darwin') return await macMeta();
  } catch { /* fall through */ }
  return new Map();
}

const PROBES = [
  { host: 'connectivitycheck.gstatic.com', path: '/generate_204' },
  { host: 'www.msftconnecttest.com', path: '/connecttest.txt' },
  { host: 'captive.apple.com', path: '/hotspot-detect.html' }
];

function probeOnce(address, { host, path }, timeout) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const family = address.includes(':') ? 6 : 4; // must match the bound address, see downloader.js
    const req = http.get({ host, path, localAddress: address, family, timeout, agent: false, headers: { 'User-Agent': 'DownMan' } }, res => {
      res.resume();
      resolve(Date.now() - t0);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve(-1));
  });
}

/** Resolves to latency in ms if the internet is reachable through this local address, else -1. */
async function checkInternet(address, timeout = 5000) {
  for (const p of PROBES) {
    const ms = await probeOnce(address, p, timeout);
    if (ms >= 0) return ms;
  }
  return -1;
}

module.exports = { adapterMeta, checkInternet, classify };
