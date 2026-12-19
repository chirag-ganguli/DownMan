'use strict';
/* DownMan renderer. Plain DOM with keyed rows, so ticks never rebuild what the user is clicking. */

// ---------- icons (24px grid, stroke) ----------
const ICONS = {
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  download: 'M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19h14',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  pause: 'M9 5v14M15 5v14',
  play: 'M8 5.5v13l10.5-6.5z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  alert: 'M12 3l9.5 17h-19zM12 10v4M12 17.5h.01',
  network: 'M12 3v5M5 13v-2.5h14V13M12 8v2.5M3 13h4v5H3zM10 13h4v5h-4zM17 13h4v5h-4z',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7 7 0 0 1-2 1.2L14.8 21h-4l-.3-2.4a7 7 0 0 1-2-1.2l-1.9.7-2-3.4 1.6-1.2a7 7 0 0 1 0-3l-1.6-1.2 2-3.4 1.9.7a7 7 0 0 1 2-1.2L10.8 3h4l.3 2.4a7 7 0 0 1 2 1.2l1.9-.7 2 3.4-1.6 1.2a7 7 0 0 1 0 3z',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.8-4.8',
  plus: 'M12 5v14M5 12h14',
  broom: 'M14 4l-4 8M6.5 13h9l1.5 7H5zM9 16.5v3.5M13 16.5v3.5',
  folder: 'M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z',
  file: 'M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5zM14 3v4.5h4.5',
  open: 'M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  retry: 'M4.5 12a7.5 7.5 0 1 1 2.2 5.3M4.5 19v-4.5H9',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  up: 'M12 19V5m0 0l-5.5 5.5M12 5l5.5 5.5',
  refresh: 'M20 11a8 8 0 0 0-14.3-4.3L4 9M4 4v5h5M4 13a8 8 0 0 0 14.3 4.3L20 15M20 20v-5h-5',
  wifi: 'M2.5 8.8a14 14 0 0 1 19 0M5.5 12.2a9.5 9.5 0 0 1 13 0M8.6 15.5a5 5 0 0 1 6.8 0M12 19h.01',
  usb: 'M12 3v13M12 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM12 13l-4-3V7M12 10l4-2.5V5M7 5.5h2v2H7zM15 3.5h2v2h-2z',
  ethernet: 'M5 9h14v8H5zM8 17v3M12 17v3M16 17v3M9 9V6h6v3',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18',
  magnet: 'M6 4v7a6 6 0 0 0 12 0V4h-4v7a2 2 0 0 1-4 0V4zM6 8h4M14 8h4',
  update: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 16V8m0 0l-3.5 3.5M12 8l3.5 3.5'
};
const svg = n => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n] || ''}"/></svg>`;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
function hydrateIcons(root = document) { $$('i[data-i]', root).forEach(el => { el.outerHTML = svg(el.dataset.i); }); }
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

// ---------- formatting ----------
function fmtBytes(b) {
  if (!b || b < 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return (i === 0 || b >= 100 ? b.toFixed(0) : b >= 10 ? b.toFixed(1) : b.toFixed(2)) + ' ' + u[i];
}
function fmtSpeed(b) {
  if (!b || b < 1) return '0 KB/s';
  if (b >= 1048576) return (b / 1048576).toFixed(b >= 10485760 ? 1 : 2) + ' MB/s';
  return Math.round(b / 1024) + ' KB/s';
}
function fmtEta(s) {
  if (!s || !isFinite(s)) return '';
  if (s < 60) return s + ' s';
  if (s < 3600) return Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0') + ' s';
  return Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min';
}
function ago(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }

// ---------- state ----------
const S = { items: [], ifaces: [], settings: null, filter: 'all', search: '', total: 0, history: [], view: 'downloads', platform: '', selected: null };
const SERIES = ['#1f6feb', '#1a7f37', '#bf5700', '#8250df', '#0e8a96', '#cf222e', '#6e7781'];
const colorMap = new Map();
const colorOf = id => { if (!colorMap.has(id)) colorMap.set(id, SERIES[colorMap.size % SERIES.length]); return colorMap.get(id); };
const KIND_NAME = { wifi: 'Wi-Fi', ethernet: 'Ethernet', usb: 'USB tethering', other: 'Network' };
const KIND_ICON = { wifi: 'wifi', ethernet: 'ethernet', usb: 'usb', other: 'globe' };
const netTitle = i => i.label || (i.kind === 'wifi' && i.ssid ? i.ssid : i.virtual ? 'Virtual adapter' : (KIND_NAME[i.kind] || 'Network'));
function laneName(id) {
  if (id === 'local') return 'Local network';
  const i = S.ifaces.find(x => x.id === id);
  return i ? netTitle(i) : id;
}

const FILE_TYPES = [
  ['#c4314b', ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'webm', 'm4v', 'mpg', 'ts']],
  ['#b35900', ['mp3', 'flac', 'wav', 'aac', 'ogg', 'm4a', 'opus']],
  ['#1a7f37', ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'heic', 'tiff']],
  ['#1f6feb', ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'epub', 'csv']],
  ['#8250df', ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso', 'img']],
  ['#4b545e', ['exe', 'msi', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'appimage']]
];
function fileType(it) {
  if (it.type === 'torrent') return { color: '#0e8a96', icon: 'magnet' };
  const ext = it.name.includes('.') ? it.name.split('.').pop().toLowerCase() : '';
  for (const [c, list] of FILE_TYPES) if (list.includes(ext)) return { color: c, text: ext.slice(0, 4).toUpperCase() };
  return ext && ext.length <= 4 ? { color: '#6b7480', text: ext.toUpperCase() } : { color: '#6b7480', icon: 'file' };
}

// ---------- toasts, menus, banner ----------
function toast(text, action, ms = 4000) {
  const t = el('div', 'toast');
  t.append(el('span', '', text));
  if (action) { const b = el('button', 'btn', action.label); b.onclick = () => { action.fn(); t.remove(); }; t.append(b); }
  $('#toasts').append(t);
  while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
  setTimeout(() => t.remove(), ms);
}
function showMenu(x, y, entries) {
  const m = $('#menu'); m.innerHTML = '';
  for (const e of entries) {
    if (e === '-') { m.append(el('hr')); continue; }
    const b = el('button', e.danger ? 'danger' : '');
    b.innerHTML = svg(e.icon || 'file'); b.append(document.createTextNode(e.label));
    b.onclick = () => { m.hidden = true; e.fn(); };
    m.append(b);
  }
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
}
document.addEventListener('mousedown', e => { if (!e.target.closest('#menu')) $('#menu').hidden = true; });
addEventListener('blur', () => { $('#menu').hidden = true; });

let bannerTimer = null;
function showAfterAll(action) {
  const names = { quit: 'DownMan will quit', sleep: 'Your computer will sleep', shutdown: 'Your computer will shut down' };
  let left = action === 'quit' ? 10 : 30;
  const b = $('#banner'); b.hidden = false;
  const stop = () => { clearInterval(bannerTimer); b.hidden = true; };
  const paint = () => { b.replaceChildren(el('span', '', `All downloads finished. ${names[action]} in ${left} s.`)); const c = el('button', 'btn', 'Cancel'); c.onclick = stop; b.append(c); };
  paint();
  clearInterval(bannerTimer);
  bannerTimer = setInterval(() => { left--; if (left <= 0) { stop(); dm.afterAllRun(action); } else paint(); }, 1000);
}

// ---------- downloads ----------
const STATUS = { downloading: 'Downloading', queued: 'Queued', paused: 'Paused', completed: 'Completed', error: 'Failed', verifying: 'Verifying' };
const RANK = { downloading: 0, verifying: 0, queued: 1, paused: 2, error: 3, completed: 4 };
const TITLES = { all: 'All downloads', active: 'Downloading', queued: 'Queued', paused: 'Paused', completed: 'Completed', error: 'Failed' };
const isActive = s => s === 'downloading' || s === 'verifying';
const nodes = new Map();

function matchesFilter(it) {
  const f = S.filter;
  if (f === 'active' && !isActive(it.status)) return false;
  if (['queued', 'paused', 'completed', 'error'].includes(f) && it.status !== f) return false;
  if (S.search && !(it.name + ' ' + (it.url || '')).toLowerCase().includes(S.search)) return false;
  return true;
}

function iconBtn(icon, title, fn, cls = '') {
  const b = el('button', 'btn ghost icon ' + cls); b.title = title; b.setAttribute('aria-label', title); b.innerHTML = svg(icon);
  b.onclick = e => { e.stopPropagation(); fn(e); };
  return b;
}

function itemMenu(it, x, y) {
  const cur = S.items.find(i => i.id === it.id) || it;
  const entries = [];
  if (cur.status === 'completed') entries.push({ icon: 'open', label: 'Open', fn: () => dm.open(cur.id) });
  entries.push({ icon: 'folder', label: S.platform === 'darwin' ? 'Show in Finder' : 'Show in folder', fn: () => dm.show(cur.id) });
  if (isActive(cur.status) || cur.status === 'queued') entries.push({ icon: 'pause', label: 'Pause', fn: () => dm.pause(cur.id) });
  if (cur.status === 'paused') entries.push({ icon: 'play', label: 'Resume', fn: () => dm.resume(cur.id) });
  if (cur.status === 'error') entries.push({ icon: 'retry', label: 'Retry', fn: () => dm.retry(cur.id) });
  if (cur.status !== 'completed') entries.push({ icon: 'up', label: cur.priority > 0 ? 'Remove high priority' : 'Download first', fn: () => dm.priority(cur.id, cur.priority > 0 ? 0 : 1) });
  entries.push({ icon: 'link', label: 'Copy link', fn: () => { dm.copyLink(cur.id); toast('Link copied'); } });
  entries.push('-', { icon: 'trash', label: 'Remove from list', fn: () => dm.remove(cur.id, false) });
  entries.push({ icon: 'trash', label: 'Delete file', danger: true, fn: () => { if (confirm(`Delete “${cur.name}” from disk?`)) dm.remove(cur.id, true); } });
  showMenu(x, y, entries);
}

function buildRow(it) {
  const n = el('div', 'row'); n.dataset.id = it.id;
  n.innerHTML = `
    <div class="cell-name"><div class="ftype"></div><div class="name-text"><div class="fname"></div><div class="fsub"></div></div></div>
    <div class="num c-size"></div>
    <div class="prog"><div class="bar"></div><span class="pct"></span></div>
    <div class="num c-speed"></div>
    <div class="num c-left"></div>
    <div class="actions"></div>`;
  n._r = { ftype: $('.ftype', n), name: $('.fname', n), sub: $('.fsub', n), size: $('.c-size', n), bar: $('.bar', n), pct: $('.pct', n), speed: $('.c-speed', n), left: $('.c-left', n), actions: $('.actions', n), sig: '', act: '' };
  n.addEventListener('click', () => select(it.id));
  n.addEventListener('dblclick', () => { const cur = S.items.find(i => i.id === it.id); if (cur && cur.status === 'completed') dm.open(cur.id); });
  n.addEventListener('contextmenu', e => { e.preventDefault(); select(it.id); itemMenu(it, e.clientX, e.clientY); });
  return n;
}

function select(id) {
  S.selected = id;
  for (const [k, n] of nodes) n.classList.toggle('sel', k === id);
}

function updateRow(n, it) {
  const r = n._r;
  const ft = fileType(it);
  const ftSig = ft.color + (ft.text || ft.icon);
  if (r.ftSig !== ftSig) {
    r.ftSig = ftSig;
    r.ftype.style.background = ft.color + '14'; r.ftype.style.color = ft.color;
    if (ft.icon) r.ftype.innerHTML = svg(ft.icon); else r.ftype.textContent = ft.text;
  }
  if (r.name.textContent !== it.name) { r.name.textContent = it.name; r.name.title = it.name; }

  // sub line
  const parts = [];
  const add = (text, cls) => { if (parts.length) parts.push(el('span', 'sep', '·')); parts.push(el('span', cls || '', text)); };
  if (it.status === 'error') add(it.error || 'Download failed', 'err');
  else if (it.status === 'completed') {
    add(it.completedAt ? ago(it.completedAt) : 'Completed');
    if (it.hasChecksum) add(it.verified ? 'Checksum verified' : 'Checksum mismatch', it.verified ? 'okc' : 'err');
  } else if (it.status === 'downloading') {
    if (it.note) add(it.note);
    if (it.type === 'torrent') add(`${it.peers} peer${it.peers === 1 ? '' : 's'}`);
    const lanes = Object.entries(it.lanes || {}).filter(([, v]) => v > 0);
    if (lanes.length) {
      if (parts.length) parts.push(el('span', 'sep', '·'));
      parts.push(el('span', '', lanes.length > 1 ? `${lanes.length} networks:` : 'via'));
      for (const [k, v] of lanes) {
        const s = el('span', 'lane'); const d = el('span', 'dot'); d.style.background = colorOf(k);
        s.append(d, document.createTextNode(lanes.length > 1 ? `${laneName(k)} ${fmtSpeed(v)}` : laneName(k)));
        parts.push(s);
      }
    }
    if (!parts.length) add(hostOf(it.url) || 'Starting…');
  } else add(hostOf(it.url) || (it.type === 'torrent' ? 'Torrent' : ''));
  if (it.priority > 0 && it.status !== 'completed') add('Download first');
  const sig = parts.map(p => p.className + p.textContent).join('|');
  if (sig !== r.sig) { r.sub.replaceChildren(...parts); r.sig = sig; }

  // numbers
  const pct = it.size ? Math.min(100, it.downloaded / it.size * 100) : (it.status === 'completed' ? 100 : 0);
  r.size.textContent = it.size ? (it.status === 'completed' ? fmtBytes(it.size) : `${fmtBytes(it.downloaded)} / ${fmtBytes(it.size)}`) : (it.downloaded ? fmtBytes(it.downloaded) : '—');
  r.size.title = r.size.textContent;
  r.bar.className = 'bar' + (it.status === 'completed' ? ' done' : it.status === 'error' ? ' error' : isActive(it.status) ? '' : ' idle');
  if (!r.bar.firstChild) r.bar.append(document.createElement('i'));
  r.bar.firstChild.style.width = pct + '%';
  r.pct.textContent = it.size || it.status === 'completed' ? Math.floor(pct) + '%' : '';
  r.speed.textContent = it.status === 'downloading' ? fmtSpeed(it.speed) : '';
  if (it.status === 'downloading' && it.eta) { r.left.textContent = fmtEta(it.eta); r.left.className = 'num c-left'; }
  else { r.left.textContent = it.status === 'downloading' ? '' : STATUS[it.status]; r.left.className = 'num c-left status-text ' + it.status; }

  // actions
  if (r.act !== it.status) {
    r.act = it.status;
    const a = [];
    if (isActive(it.status) || it.status === 'queued') a.push(iconBtn('pause', 'Pause', () => dm.pause(it.id)));
    else if (it.status === 'paused') a.push(iconBtn('play', 'Resume', () => dm.resume(it.id)));
    else if (it.status === 'error') a.push(iconBtn('retry', 'Retry', () => dm.retry(it.id)));
    else if (it.status === 'completed') a.push(iconBtn('open', 'Open', () => dm.open(it.id)));
    a.push(iconBtn('folder', 'Show in folder', () => dm.show(it.id), 'hover-only'));
    a.push(iconBtn('more', 'More', e => { const b = e.currentTarget.getBoundingClientRect(); itemMenu(it, b.right - 200, b.bottom + 4); }));
    r.actions.replaceChildren(...a);
  }
}

function renderList() {
  const list = $('#list');
  const sorted = [...S.items].sort((a, b) => (RANK[a.status] - RANK[b.status]) || (b.priority - a.priority) || (b.created - a.created));
  const shown = sorted.filter(matchesFilter);
  const seen = new Set();
  let prev = null;
  for (const it of shown) {
    let n = nodes.get(it.id);
    if (!n) { n = buildRow(it); nodes.set(it.id, n); if (it.id === S.selected) n.classList.add('sel'); }
    updateRow(n, it);
    seen.add(it.id);
    const want = prev ? prev.nextSibling : list.firstChild;
    if (want !== n) list.insertBefore(n, want);
    prev = n;
  }
  for (const [id, n] of nodes) if (!seen.has(id)) { n.remove(); if (!S.items.some(i => i.id === id)) nodes.delete(id); }

  const none = !shown.length;
  $('#empty').style.display = none ? 'flex' : 'none';
  $('#list').style.display = none ? 'none' : 'block';
  $('.thead').style.visibility = none ? 'hidden' : 'visible';
  if (none) {
    const filtered = S.items.length > 0;
    $('#emptyTitle').textContent = S.search ? 'No matches' : filtered ? `Nothing ${TITLES[S.filter].toLowerCase()}` : 'No downloads yet';
    $('#emptyText').style.display = filtered ? 'none' : '';
    $('#emptyAdd').style.display = filtered ? 'none' : '';
  }

  const counts = { all: S.items.length, active: 0, queued: 0, paused: 0, completed: 0, error: 0 };
  for (const it of S.items) { if (isActive(it.status)) counts.active++; else if (counts[it.status] != null) counts[it.status]++; }
  $$('.nav-item[data-f]').forEach(b => { const c = counts[b.dataset.f]; b.querySelector('b').textContent = c ? c : ''; });
  $('#statActive').textContent = counts.active;
  $('#statQueued').textContent = counts.queued;
}

// ---------- overview ----------
function setupCanvas(c) {
  const dpr = devicePixelRatio || 1;
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}
let yMax = 256 * 1024;
function drawChart() {
  const c = $('#chart'); if (!c || !c.clientWidth) return;
  const { ctx, w, h } = setupCanvas(c);
  ctx.clearRect(0, 0, w, h);
  const hist = S.history, N = 120;
  const css = getComputedStyle(document.documentElement);
  const peak = Math.max(128 * 1024, ...hist.map(p => p.total));
  yMax += (peak * 1.2 - yMax) * 0.2;
  const x = i => w - (hist.length - 1 - i) * (w / (N - 1));
  const y = v => h - 1 - (v / yMax) * (h - 4);
  ctx.strokeStyle = css.getPropertyValue('--line'); ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, h - 0.5); ctx.lineTo(w, h - 0.5); ctx.stroke();
  if (hist.length < 2) return;
  // total: soft area + line
  const accent = css.getPropertyValue('--accent').trim();
  ctx.beginPath();
  hist.forEach((p, i) => (i ? ctx.lineTo(x(i), y(p.total)) : ctx.moveTo(x(i), y(p.total))));
  ctx.lineTo(x(hist.length - 1), h); ctx.lineTo(x(0), h); ctx.closePath();
  ctx.fillStyle = accent + '14'; ctx.fill();
  // per network lines (only when more than one network carries data)
  const ids = [...new Set(hist.flatMap(p => Object.keys(p.per).filter(k => p.per[k] > 0)))];
  if (ids.length > 1) {
    for (const id of ids) {
      ctx.beginPath();
      hist.forEach((p, i) => { const v = p.per[id] || 0; i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v)); });
      ctx.strokeStyle = colorOf(id); ctx.lineWidth = 1.25; ctx.stroke();
    }
  }
  ctx.beginPath();
  hist.forEach((p, i) => (i ? ctx.lineTo(x(i), y(p.total)) : ctx.moveTo(x(i), y(p.total))));
  ctx.strokeStyle = accent; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = css.getPropertyValue('--muted'); ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('Peak ' + fmtSpeed(Math.max(...hist.map(p => p.total))), 2, 10);
}

function renderOverview() {
  const sp = fmtSpeed(S.total);
  $('#statSpeed').textContent = sp; $('#footSpeed').textContent = sp;
  $('#statToday').textContent = fmtBytes(S.usedToday);
  const inUse = S.ifaces.filter(i => i.inUse);
  $('#footNets').textContent = inUse.length;
  $('#navNets').textContent = inUse.length || '';

  const mix = $('#netMix');
  const rows = [...inUse];
  // Torrent and local-network traffic go through the system route, not a specific adapter.
  const other = Math.max(0, S.total - inUse.reduce((a, i) => a + i.speed, 0));
  if (other > 1024 || mix._hasOther) {
    mix._hasOther = other > 1024;
    if (mix._hasOther) rows.push({ id: '_system', label: 'Torrents & local', speed: other, color: '#8c959f' });
  }
  const sum = rows.reduce((a, i) => a + i.speed, 0);
  const sig = rows.map(i => i.id + netTitle(i)).join('|');
  if (mix._sig !== sig) {
    mix._sig = sig;
    mix.replaceChildren(...(rows.length ? rows.map(i => {
      const r = el('div', 'mix-row'); r.dataset.id = i.id;
      const col = i.color || colorOf(i.id);
      const d = el('span', 'dot'); d.style.background = col;
      const share = el('div', 'share'); const bar = el('i'); bar.style.background = col; share.append(bar);
      r.append(d, el('span', 'name', netTitle(i)), share, el('span', 'val'));
      return r;
    }) : [el('div', 'mix-empty', 'No network is available for downloads. Open Networks to check.')]));
  }
  for (const i of rows) {
    const r = mix.querySelector(`[data-id="${CSS.escape(i.id)}"]`); if (!r) continue;
    r.querySelector('.share i').style.width = (sum ? i.speed / sum * 100 : 0) + '%';
    r.querySelector('.val').textContent = fmtSpeed(i.speed);
  }
}

// ---------- networks ----------
const netNodes = new Map();
function buildNet(i) {
  const n = el('div', 'net');
  n.innerHTML = `
    <div class="net-icon"><span class="swatch"></span></div>
    <div class="net-main"><div class="net-name"><input class="n-label" maxlength="40" spellcheck="false"><span class="badge n-state"></span></div><div class="net-sub n-sub"></div></div>
    <div class="usage-col"><div class="usage"><div class="bar"><i class="n-used"></i></div></div><div class="net-sub n-usedtxt"></div></div>
    <div class="net-speed"><strong class="n-speed"></strong><span class="n-lat"></span></div>
    <label class="switch" title="Use this network"><input type="checkbox" class="n-on"><span></span></label>
    <div class="net-limits">
      <label>Speed limit <input type="number" class="n-cap" min="0" step="0.5"> MB/s</label>
      <label>Daily data limit <input type="number" class="n-bud" min="0" step="0.5"> GB</label>
      <label><input type="checkbox" class="n-stop"> Stop using this network at the limit</label>
      <button class="link n-reset">Reset today's usage</button>
    </div>`;
  n.querySelector('.net-icon').insertAdjacentHTML('afterbegin', svg(KIND_ICON[i.kind] || 'globe'));
  const q = s => $(s, n);
  q('.n-on').onchange = e => dm.setInterface(i.id, { enabled: e.target.checked });
  q('.n-label').onchange = e => dm.setInterface(i.id, { label: e.target.value.trim() });
  q('.n-label').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
  q('.n-cap').onchange = e => dm.setInterface(i.id, { speedLimitKB: Math.round(Math.max(0, +e.target.value || 0) * 1024) });
  q('.n-bud').onchange = e => dm.setInterface(i.id, { dailyLimitMB: Math.round(Math.max(0, +e.target.value || 0) * 1024) });
  q('.n-stop').onchange = e => dm.setInterface(i.id, { stopAtLimit: e.target.checked });
  q('.n-reset').onclick = () => dm.resetUsage(i.id);
  return n;
}
const setIfIdle = (input, v) => { if (document.activeElement !== input) input.value = v; };
function netState(i) {
  if (!i.enabled) return ['Off', ''];
  if (i.over) return ['Limit reached', 'warn'];
  if (i.health === 'offline') return ['No internet', 'bad'];
  if (i.health === 'checking') return ['Checking…', ''];
  return [i.speed > 0 ? 'Downloading' : 'Ready', i.speed > 0 ? 'info' : 'ok'];
}
function renderNetworks() {
  const list = $('#netList');
  const sorted = [...S.ifaces].sort((a, b) => (a.virtual - b.virtual) || (b.enabled - a.enabled) || a.id.localeCompare(b.id));
  const seen = new Set();
  let prev = null;
  for (const i of sorted) {
    let n = netNodes.get(i.id);
    if (!n) { n = buildNet(i); netNodes.set(i.id, n); }
    seen.add(i.id);
    const want = prev ? prev.nextSibling : list.firstChild;
    if (want !== n) list.insertBefore(n, want);
    prev = n;
    const q = s => $(s, n);
    n.classList.toggle('off', !i.enabled);
    q('.net-limits').hidden = !i.enabled;
    q('.swatch').style.background = i.enabled ? colorOf(i.id) : 'var(--line-strong)';
    q('.n-on').checked = i.enabled;
    setIfIdle(q('.n-label'), i.label);
    q('.n-label').placeholder = netTitle({ ...i, label: '' });
    const [st, cls] = netState(i);
    q('.n-state').textContent = st; q('.n-state').className = 'badge n-state ' + cls;
    const sub = [KIND_NAME[i.kind] || 'Network'];
    if (i.kind === 'wifi' && i.ssid && i.label) sub.push(i.ssid);
    sub.push(i.description || i.id, i.address);
    if (i.virtual) sub.push('virtual adapter');
    q('.n-sub').textContent = sub.join(' · ');
    q('.n-sub').title = q('.n-sub').textContent;
    q('.n-speed').textContent = i.enabled ? fmtSpeed(i.speed) : '—';
    q('.n-lat').textContent = i.enabled && i.health === 'online' && i.latency ? `${i.latency} ms` : '';
    setIfIdle(q('.n-cap'), i.speedLimitKB ? +(i.speedLimitKB / 1024).toFixed(2) : 0);
    setIfIdle(q('.n-bud'), i.dailyLimitMB ? +(i.dailyLimitMB / 1024).toFixed(2) : 0);
    q('.n-stop').checked = i.stopAtLimit;
    const budget = i.dailyLimitMB * 1048576;
    q('.n-used').style.width = (budget ? Math.min(100, i.usedToday / budget * 100) : 0) + '%';
    q('.n-used').style.background = i.over ? 'var(--warn)' : 'var(--accent)';
    q('.usage').style.display = budget ? '' : 'none';
    q('.n-usedtxt').textContent = budget ? `${fmtBytes(i.usedToday)} of ${fmtBytes(budget)} today` : `${fmtBytes(i.usedToday)} today`;
  }
  for (const [id, n] of netNodes) if (!seen.has(id)) { n.remove(); netNodes.delete(id); }
  if (!S.ifaces.length && !list.querySelector('.net-empty')) list.append(el('div', 'net-empty', 'No network connections found. Connect to Wi-Fi, plug in Ethernet or turn on USB tethering.'));
  if (S.ifaces.length) list.querySelector('.net-empty')?.remove();
  const inUse = S.ifaces.filter(i => i.inUse).length;
  $('#netSummary').textContent = `${inUse} of ${S.ifaces.filter(i => !i.virtual).length} in use`;
  setIfIdle($('#globalCap'), S.settings.globalLimitKB ? +(S.settings.globalLimitKB / 1024).toFixed(2) : 0);
}

async function renderPolicy() {
  if (S.platform !== 'win32') return;
  const p = await dm.multiPolicy();
  if (!p || !p.supported) return;
  $('#winPolicy').hidden = false;
  $('#policyState').textContent = p.allowed ? 'On' : 'Off';
  $('#policyState').className = 'badge ' + (p.allowed ? 'ok' : '');
  $('#policyBtn').textContent = p.allowed ? 'Restore Windows default' : 'Turn on…';
  $('#policyBtn').onclick = async () => {
    $('#policyBtn').disabled = true;
    const r = await dm.setMultiPolicy(!p.allowed);
    $('#policyBtn').disabled = false;
    if (r && r.allowed !== p.allowed) toast(r.allowed ? 'Windows will keep all networks connected. Reconnect your networks.' : 'Windows default restored');
    else toast('No change made. Administrator permission was not granted.');
    renderPolicy();
  };
}

// ---------- settings ----------
function fillSettings() {
  const s = S.settings;
  $('#setDir').textContent = s.downloadDir || S.defaultDir; $('#setDir').title = $('#setDir').textContent;
  $('#setCategorize').checked = s.categorize;
  $('#setConcurrent').value = s.maxConcurrent; $('#setConns').value = s.connectionsPerNetwork;
  $('#setAfter').value = s.afterAll;
  $('#setSched').checked = s.schedule.enabled; $('#setStart').value = s.schedule.start; $('#setEnd').value = s.schedule.end;
  $('#setTheme').value = s.theme; $('#setClip').checked = s.clipboardWatch; $('#setNotify').checked = s.notifications;
  $('#setTray').checked = s.closeToTray; $('#setLogin').checked = s.launchAtLogin;
  $('#setAutoUpdate').checked = s.autoUpdateCheck !== false;
  $('#extPort').textContent = '127.0.0.1:' + s.extension.port; $('#extToken').textContent = s.extension.token;
  $('#about').textContent = `DownMan ${S.version} for ${S.platform === 'darwin' ? 'macOS' : S.platform === 'win32' ? 'Windows' : S.platform}`;
}
async function patch(p) { S.settings = await dm.setSettings(p); }
function bindSettings() {
  const on = (id, key, get = e => e.target.checked) => $(id).addEventListener('change', e => patch({ [key]: get(e) }));
  on('#setCategorize', 'categorize');
  on('#setConcurrent', 'maxConcurrent', e => +e.target.value);
  on('#setConns', 'connectionsPerNetwork', e => +e.target.value);
  on('#setAfter', 'afterAll', e => e.target.value);
  on('#setTheme', 'theme', e => e.target.value);
  on('#setClip', 'clipboardWatch'); on('#setNotify', 'notifications'); on('#setTray', 'closeToTray'); on('#setLogin', 'launchAtLogin');
  const sched = () => patch({ schedule: { enabled: $('#setSched').checked, start: $('#setStart').value || '01:00', end: $('#setEnd').value || '07:00' } });
  ['#setSched', '#setStart', '#setEnd'].forEach(id => $(id).addEventListener('change', sched));
  $('#globalCap').addEventListener('change', e => patch({ globalLimitKB: Math.round(Math.max(0, +e.target.value || 0) * 1024) }));
  $('#pickDir').onclick = async () => { const d = await dm.pickDir(); if (d) { await patch({ downloadDir: d }); fillSettings(); } };
  $('#copyToken').onclick = () => { navigator.clipboard.writeText(S.settings.extension.token); toast('Token copied'); };
  $('#newToken').onclick = async () => { if (confirm('Create a new token? The browser extension will need the new one.')) { S.settings = await dm.regenToken(); fillSettings(); } };
  $('#openExt').onclick = () => dm.openExtensionFolder();
}

// ---------- updates ----------
let U = null;
function renderUpdate(st) {
  if (!st) return;
  U = st;
  const cur = st.current;
  const u = st.update;
  const channel = cur.channel === 'stable' ? 'Release' : cur.channel === 'nightly' ? `Latest build${cur.commit ? ' ' + cur.commit : ''}` : 'Development build';
  $('#updVersion').textContent = `DownMan ${cur.version}`;
  const pct = st.progress && st.progress.total ? Math.min(100, st.progress.done / st.progress.total * 100) : 0;
  const statusText = {
    idle: cur.configured ? (cur.channel === 'dev' ? `${channel}. Automatic checks are off for local builds.` : `${channel}.`) : `${channel}. Update checks work in builds published on GitHub.`,
    checking: 'Checking for updates…',
    uptodate: `${channel}. You're up to date${st.checkedAt ? ` (checked ${ago(st.checkedAt).toLowerCase()})` : ''}.`,
    available: u ? `${u.label} is available${u.size ? ` (${fmtBytes(u.size)})` : ''}.${u.canInstall ? '' : ' Download it from the releases page.'}` : '',
    downloading: u ? `Downloading ${u.label}…` : 'Downloading…',
    installing: 'Installing the update. DownMan will restart.',
    error: st.error || 'Update failed.'
  }[st.status] || '';
  $('#updStatus').textContent = statusText;
  $('#updStatus').style.color = st.status === 'error' ? 'var(--bad)' : '';

  const busy = ['checking', 'downloading', 'installing'].includes(st.status);
  $('#updCheck').disabled = busy || !cur.configured;
  $('#updCheck').hidden = st.status === 'downloading' || st.status === 'installing';
  $('#updInstall').hidden = !(u && (st.status === 'available' || (st.status === 'error' && u)));
  $('#updInstall').textContent = u && u.canInstall ? 'Update now' : 'Open download page';
  $('#updCancel').hidden = st.status !== 'downloading';
  $('#updNotesBtn').hidden = !(u && u.notes);
  if (!u || !u.notes) $('#updNotes').hidden = true;
  else $('#updNotes').textContent = u.notes;
  $('#updProgress').hidden = st.status !== 'downloading';
  $('#updProgress .bar i').style.width = pct + '%';
  $('#updProgressText').textContent = st.progress ? `${fmtBytes(st.progress.done)}${st.progress.total ? ' of ' + fmtBytes(st.progress.total) : ''}` : '';

  // sidebar card
  const showCard = u && ['available', 'downloading', 'installing'].includes(st.status) || (st.status === 'error' && u);
  $('#updCard').hidden = !showCard;
  if (showCard) {
    $('#updCardTitle').textContent = st.status === 'installing' ? 'Installing update…' : st.status === 'downloading' ? 'Downloading update' : st.status === 'error' ? 'Update failed' : 'Update available';
    $('#updCardSub').textContent = st.status === 'downloading' ? `${u.label} · ${Math.floor(pct)}%` : st.status === 'error' ? st.error : u.label;
    $('#updCardBar').hidden = st.status !== 'downloading';
    $('#updCardBar i').style.width = pct + '%';
    $('#updCardBtn').hidden = st.status === 'downloading' || st.status === 'installing';
    $('#updCardBtn').textContent = st.status === 'error' ? 'Try again' : u.canInstall ? 'Update now' : 'Download';
    $('#updCardMore').textContent = st.status === 'downloading' ? 'Cancel' : 'Details';
    $('#updCardMore').hidden = st.status === 'installing';
  }
}
function bindUpdates() {
  const install = () => dm.installUpdate();
  $('#updCheck').onclick = () => dm.checkUpdate();
  $('#updInstall').onclick = install;
  $('#updCancel').onclick = () => dm.cancelUpdate();
  $('#updNotesBtn').onclick = () => { $('#updNotes').hidden = !$('#updNotes').hidden; };
  $('#updCardBtn').onclick = install;
  $('#updCardMore').onclick = () => (U && U.status === 'downloading' ? dm.cancelUpdate() : (setView('settings'), $('#updPanel').scrollIntoView({ block: 'center' })));
  $('#setAutoUpdate').addEventListener('change', e => patch({ autoUpdateCheck: e.target.checked }));
  dm.onUpdate(renderUpdate);
  dm.updateState().then(renderUpdate);
}

// ---------- add dialog ----------
let addDir = '';
function openAdd(prefill = '') {
  $('#addText').value = prefill; $('#addHash').value = ''; $('#addPaused').checked = false;
  addDir = ''; $('#addDir').textContent = S.settings.downloadDir || S.defaultDir;
  $('#addDlg').showModal(); $('#addText').focus();
}
async function submitAdd() {
  const text = $('#addText').value.trim();
  if (!text) { $('#addText').focus(); return; }
  const hash = $('#addHash').value.trim();
  const single = text.split(/\s+/).length === 1;
  const ids = await dm.add(text, { dir: addDir || undefined, paused: $('#addPaused').checked, checksum: hash && single ? { algo: 'sha256', hash } : undefined });
  if (Array.isArray(ids) && ids.length) { $('#addDlg').close(); toast(`Added ${ids.length} download${ids.length > 1 ? 's' : ''}`); setFilter('all'); }
  else toast('No valid links found. Use HTTP, HTTPS, magnet or .torrent links.');
}

// ---------- navigation ----------
function setFilter(f) { S.filter = f; setView('downloads'); }
function setView(v) {
  S.view = v;
  $$('.view').forEach(x => x.classList.toggle('active', x.id === 'view-' + v));
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === v && (v !== 'downloads' || b.dataset.f === S.filter)));
  if (v === 'downloads') { $('#listTitle').textContent = TITLES[S.filter]; renderList(); requestAnimationFrame(drawChart); }
  if (v === 'settings') fillSettings();
  if (v === 'networks') { renderNetworks(); renderPolicy(); }
}

async function init() {
  hydrateIcons();
  const st = await dm.state();
  S.settings = st.settings; S.platform = st.platform; S.version = st.version; S.defaultDir = st.defaultDir;
  if (st.platform === 'darwin') { document.body.classList.add('mac'); $('#kbdMod').textContent = '⌘'; $('#macHelp').hidden = false; }
  fillSettings(); bindSettings(); bindUpdates();
  dm.onOpenView(v => setView(v));

  $$('.nav-item').forEach(b => b.onclick = () => (b.dataset.f ? setFilter(b.dataset.f) : setView(b.dataset.view)));
  $('#search').oninput = e => { S.search = e.target.value.trim().toLowerCase(); renderList(); };
  $('#addBtn').onclick = () => openAdd(); $('#emptyAdd').onclick = () => openAdd();
  $('#pauseAll').onclick = () => dm.pauseAll(); $('#resumeAll').onclick = () => dm.resumeAll(); $('#clearDone').onclick = () => dm.clearCompleted();
  $('#addCancel').onclick = () => $('#addDlg').close();
  $('#addPick').onclick = async () => { const d = await dm.pickDir(); if (d) { addDir = d; $('#addDir').textContent = d; } };
  $('#addTorrent').onclick = async () => { const n = await dm.addTorrentFile(); if (n) { $('#addDlg').close(); toast('Torrent added'); } };
  $('#addForm').onsubmit = e => { e.preventDefault(); submitAdd(); };
  $('#addText').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submitAdd(); } });
  $('#recheck').onclick = async () => { $('#recheck').disabled = true; await dm.recheckNetworks(); $('#recheck').disabled = false; toast('Connections checked'); };

  document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'n') { e.preventDefault(); openAdd(); }
    if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); setView('downloads'); $('#search').focus(); }
    if (e.key === 'Escape') $('#menu').hidden = true;
    if (e.key === 'Delete' && S.selected && S.view === 'downloads' && !e.target.closest('input, textarea')) dm.remove(S.selected, false);
  });
  document.addEventListener('paste', e => {
    if (e.target.closest('input, textarea')) return;
    const t = (e.clipboardData.getData('text') || '').trim();
    if (/^(https?:\/\/|magnet:\?|ftp:\/\/)/im.test(t)) openAdd(t);
  });

  let drag = 0;
  addEventListener('dragenter', e => { e.preventDefault(); drag++; $('#dropveil').hidden = false; });
  addEventListener('dragleave', () => { if (--drag <= 0) { drag = 0; $('#dropveil').hidden = true; } });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', async e => {
    e.preventDefault(); drag = 0; $('#dropveil').hidden = true;
    const files = [...e.dataTransfer.files].filter(f => /\.torrent$/i.test(f.name));
    for (const f of files) await dm.addTorrentPath(dm.pathForFile(f));
    const txt = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    let n = files.length;
    if (txt) { const ids = await dm.add(txt.replace(/^#.*$/gm, ''), {}); n += ids.length || 0; }
    if (n) toast(`Added ${n} download${n > 1 ? 's' : ''}`);
  });

  dm.onToast(t => toast(t.text));
  dm.onClipboard(link => toast(`Copied link: ${link.length > 60 ? link.slice(0, 58) + '…' : link}`, { label: 'Download', fn: () => dm.add(link, {}) }, 9000));
  dm.onAfterAll(showAfterAll);
  dm.onTick(snap => {
    S.items = snap.items; S.ifaces = snap.interfaces; S.total = snap.total; S.usedToday = snap.usedToday || 0; S.settings.globalLimitKB = snap.globalLimitKB;
    const per = {};
    for (const i of snap.interfaces) per[i.id] = i.speed;
    S.history.push({ total: snap.total, per });
    if (S.history.length > 120) S.history.shift();
    renderOverview();
    if (S.view === 'downloads') { renderList(); drawChart(); }
    else if (S.view === 'networks') renderNetworks();
  });
  addEventListener('resize', () => drawChart());
}
window.addEventListener('DOMContentLoaded', init);
