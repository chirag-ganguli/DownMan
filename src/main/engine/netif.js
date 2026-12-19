'use strict';
const os = require('os');

const VIRTUAL = /vethernet|vmware|virtualbox|vbox|docker|hyper-v|wsl|utun|bridge|tailscale|zerotier|loopback|tun\d|tap\d|vmnet|veth|awdl|llw|anpi|ap\d/i;
// VirtualBox, VMware, Hyper-V, Parallels, QEMU/KVM, Docker MAC prefixes
const VIRTUAL_MAC = /^(0a:00:27|08:00:27|00:50:56|00:0c:29|00:05:69|00:1c:14|00:15:5d|00:1c:42|52:54:00|02:42:)/i;
const TETHER = /rndis|usb|tether|android|iphone|ipheth|remote ndis/i;
const WIFI = /wi-?fi|wlan|wireless|airport/i;
const ETH = /ethernet|^eth\d|lan/i;

function guessKind(name) {
  if (TETHER.test(name)) return 'usb';
  if (WIFI.test(name)) return 'wifi';
  if (ETH.test(name)) return 'ethernet';
  if (process.platform === 'darwin' && /^en0$/.test(name)) return 'wifi';
  if (process.platform === 'darwin' && /^en\d+$/.test(name)) return 'ethernet';
  return 'other';
}

/** Returns usable IPv4 interfaces. Each has a stable id (the OS name). */
function listInterfaces() {
  const out = [];
  const all = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(all)) {
    const v4 = (addrs || []).find(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'));
    if (!v4) continue;
    out.push({
      id: name,
      name,
      address: v4.address,
      mac: v4.mac,
      kind: guessKind(name),
      virtual: VIRTUAL.test(name) || VIRTUAL_MAC.test(v4.mac || '')
    });
  }
  return out;
}

module.exports = { listInterfaces, guessKind };
