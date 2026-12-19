'use strict';
const fs = require('fs');
const path = require('path');

/** Tiny JSON store with debounced, atomic writes. */
class Store {
  constructor(file, defaults) {
    this.file = file;
    this.data = defaults;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      this.data = Array.isArray(defaults) ? raw : deepMerge(defaults, raw);
    } catch { /* first run or corrupt: use defaults */ }
    this.t = null;
  }
  save(immediate = false) {
    clearTimeout(this.t);
    if (immediate) return this.flush();
    this.t = setTimeout(() => this.flush(), 800);
  }
  flush() {
    clearTimeout(this.t);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error('store save failed', e.message); }
  }
}

function deepMerge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return base;
  const out = { ...base };
  for (const k of Object.keys(over)) {
    out[k] = base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) ? deepMerge(base[k], over[k]) : over[k];
  }
  return out;
}

module.exports = { Store, deepMerge };
