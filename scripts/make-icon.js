'use strict';
// Generates build/icon.png (512x512): gradient rounded square with a white download arrow.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const N = 512;
const px = Buffer.alloc(N * N * 4);

const lerp = (a, b, t) => a + (b - a) * t;
function sdRoundRect(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - hw + r, dy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}
function sdSegment(x, y, ax, ay, bx, by) {
  const pax = x - ax, pay = y - ay, bax = bx - ax, bay = by - ay;
  const h = Math.min(1, Math.max(0, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4;
    const d = sdRoundRect(x + 0.5, y + 0.5, N / 2, N / 2, N / 2 - 16, N / 2 - 16, 112);
    const bgA = Math.min(1, Math.max(0, 0.5 - d));
    const t = y / N; // flat blue with a very slight top-to-bottom shade
    let r = lerp(40, 26, t), g = lerp(122, 98, t), b = lerp(240, 214, t);
    // white glyph: arrow shaft, head, tray
    const stroke = 30;
    const dg = Math.min(
      sdSegment(x, y, 256, 120, 256, 322) - stroke,
      sdSegment(x, y, 176, 242, 256, 322) - stroke,
      sdSegment(x, y, 336, 242, 256, 322) - stroke,
      sdSegment(x, y, 150, 392, 362, 392) - stroke
    );
    const gA = Math.min(1, Math.max(0, 0.5 - dg));
    r = lerp(r, 255, gA); g = lerp(g, 255, gA); b = lerp(b, 255, gA);
    px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = Math.round(bgA * 255);
  }
}

function crc32(buf) {
  let c, crc = ~0;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const raw = Buffer.alloc((N * 4 + 1) * N);
for (let y = 0; y < N; y++) {
  raw[y * (N * 4 + 1)] = 0;
  px.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))
]);
const out = path.join(__dirname, '..', 'build', 'icon.png');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log('wrote', out, png.length, 'bytes');
