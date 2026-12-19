'use strict';

/** Token-bucket style limiter. rate in bytes/sec, 0 = unlimited. */
class Limiter {
  constructor(rate = 0) {
    this.rate = rate;
    this.next = 0; // earliest time (ms) the next byte may be sent
  }
  setRate(rate) { this.rate = Math.max(0, rate || 0); }
  /** Resolves after the delay needed to honour the rate for `bytes`. */
  take(bytes) {
    if (!this.rate) return null;
    const now = Date.now();
    const start = Math.max(now, this.next);
    this.next = start + (bytes / this.rate) * 1000;
    const wait = start - now;
    // Bound the burst so a long idle period does not allow a huge spike.
    if (this.next < now) this.next = now;
    return wait > 1 ? new Promise(r => setTimeout(r, wait)) : null;
  }
}

/** Sliding speed meter over a short window. */
class Meter {
  constructor(windowMs = 3000) { this.windowMs = windowMs; this.samples = []; this.total = 0; }
  add(n) { this.total += n; this.samples.push([Date.now(), n]); }
  speed() {
    const cutoff = Date.now() - this.windowMs;
    while (this.samples.length && this.samples[0][0] < cutoff) this.samples.shift();
    let sum = 0;
    for (const s of this.samples) sum += s[1];
    return sum / (this.windowMs / 1000);
  }
}

module.exports = { Limiter, Meter };
