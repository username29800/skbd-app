'use strict';
/*
 * The commit protocol's approval queue, one per canvas.
 *
 *   1. a client proves it is up to date (its revision = the canvas's) and gets an approval id
 *      (timestamp + random string), queued in openSyncCurrent; validSyncHead() is the current (first) element
 *   2. a client that is not up to date is refused until it flips (fetches the latest state)
 *   3. the client sends its changes (compressed) with the approval id
 *   4. approval id == validSyncHead(): the changes go to the temp buffer, the current element is removed and the next one
 *      becomes current (validSyncHead() moves on); otherwise the commit is refused
 *   5. two seconds with no new commit: the changes are applied for good (Finalizer)
 * An approval that waits more than a minute for its commit times out and is dropped.
 */
const crypto = require('crypto');

class SyncQueue {
  constructor(o) { o = o || {}; this.timeout = o.timeout || 60000; this.now = o.now || Date.now; this.openSyncCurrent = []; }
  expire() {
    const t = this.now();
    const before = this.openSyncCurrent.length;
    this.openSyncCurrent = this.openSyncCurrent.filter(a => t - a.at < this.timeout);
    return before - this.openSyncCurrent.length;
  }
  /** validSyncHead as a function: the current element (after dropping timed-out approvals) */
  validSyncHead() { this.expire(); return this.openSyncCurrent[0] || null; }
  issue(client, rev) {
    this.expire();
    this.openSyncCurrent = this.openSyncCurrent.filter(a => a.client !== client); // one open approval per client
    const at = this.now();
    const a = { id: at.toString(36) + '-' + crypto.randomBytes(9).toString('base64url'), client, rev, at };
    this.openSyncCurrent.push(a);
    return a;
  }
  /** -> { ok, approval } | { ok: false, reason: 'unknown' | 'queued' } */
  check(id) {
    const head = this.validSyncHead();
    if (head && head.id === id) return { ok: true, approval: head };
    return { ok: false, reason: this.openSyncCurrent.some(a => a.id === id) ? 'queued' : 'unknown' };
  }
  /** removes the current element; the next one becomes current */
  advance() { this.openSyncCurrent.shift(); return this.validSyncHead(); }
  release(id) { this.openSyncCurrent = this.openSyncCurrent.filter(a => a.id !== id); }
  position(id) { this.expire(); return this.openSyncCurrent.findIndex(a => a.id === id); }
}

/** runs fn(key) once `delay` ms passed without another touch(key) */
class Finalizer {
  constructor(delay, fn) { this.delay = delay; this.fn = fn; this.timers = new Map(); }
  touch(key) {
    clearTimeout(this.timers.get(key));
    const t = setTimeout(() => { this.timers.delete(key); this.fn(key); }, this.delay);
    if (t.unref) t.unref();
    this.timers.set(key, t);
  }
  flush(key) { if (this.timers.has(key)) { clearTimeout(this.timers.get(key)); this.timers.delete(key); this.fn(key); } }
  flushAll() { for (const k of Array.from(this.timers.keys())) this.flush(k); }
  pending(key) { return this.timers.has(key); }
}

module.exports = { SyncQueue, Finalizer };
