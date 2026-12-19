'use strict';
// Dev helper: serves large range-capable files at a limited rate so the UI has something to show.
// Usage: node scripts/slow-server.js [port] [KB/s per connection]
const http = require('http');
const port = +process.argv[2] || 8123;
const rate = (+process.argv[3] || 800) * 1024;
const SIZE = 600 * 1024 * 1024;
http.createServer((req, res) => {
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const s = m ? +m[1] : 0, e = m && m[2] ? Math.min(+m[2], SIZE - 1) : SIZE - 1;
  const name = decodeURIComponent(req.url.split('/').pop() || 'file.bin');
  res.writeHead(m ? 206 : 200, {
    'Content-Length': e - s + 1, 'Accept-Ranges': 'bytes', 'Content-Disposition': `attachment; filename="${name}"`,
    ...(m ? { 'Content-Range': `bytes ${s}-${e}/${SIZE}` } : {})
  });
  let sent = 0;
  const block = Buffer.alloc(64 * 1024, 1);
  const t = setInterval(() => {
    const n = Math.min(block.length, e - s + 1 - sent);
    if (n <= 0) { clearInterval(t); return res.end(); }
    res.write(block.subarray(0, n)); sent += n;
  }, 1000 * block.length / rate);
  res.on('close', () => clearInterval(t));
}).listen(port, '127.0.0.1', () => console.log('slow server on', port));
