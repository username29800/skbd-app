'use strict';
/*
 * Who is connecting, and the IP drop list.
 *
 * The client's address: the connection's own address, unless the connection comes from an allowed proxy (the
 * SB_TRUSTED_PROXIES environment variable, or the list the root instance keeps in its settings). Then the address is the
 * last one in X-Forwarded-For that is not itself an allowed proxy (the first ones are whatever the client wrote, so they
 * are never believed). A connection that carries proxy headers but does not come from an allowed proxy is refused.
 * A loopback connection (this machine, not through a proxy) is exempt from the drop list.
 *
 * The drop list: 30 failed gas2 logins within an hour drop that address from every instance for 6 hours. It is kept as
 * plain text in data/security/drop, one "<address> <ban start timestamp ms>" line each, and read whenever a client
 * without a valid session id connects (edits by hand count too). When a ban ends (its time is over, or its line was
 * removed) the address's failed count starts from 0 again. The root instance can read and edit the list.
 */
const fs = require('fs');
const path = require('path');
const { atomicWrite } = require('./store.js');

const FAIL_WINDOW = 3600e3, FAIL_LIMIT = 30, BAN_MS = 6 * 3600e3;
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip'];
const norm = a => String(a || '').trim().replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1').replace(/^\[(.*)\]$/, '$1').toLowerCase();
const isLoopback = a => a === '127.0.0.1' || a === '::1' || /^127\./.test(a);
const IP_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{2,45})$/i;

class Security {
  /** dir: data/security; o.proxies(): the allowed proxies (env + root settings); o.now */
  constructor(dir, o) {
    o = o || {};
    this.dir = dir; this.file = path.join(dir, 'drop');
    fs.mkdirSync(dir, { recursive: true });
    this.proxies = o.proxies || (() => []);
    this.now = o.now || Date.now;
    this.fails = new Map(); // address -> [timestamps of failed logins in the last hour]
    this.cache = null; // { mtime, size, map }
    this.banned_ = new Set(); // addresses seen banned: when one is gone from the list, its count starts over
  }

  /* ---------- the client ---------- */
  /** -> { ip, loopback, proxied, refused } */
  client(req) {
    const peer = norm(req.socket && req.socket.remoteAddress);
    const proxied = PROXY_HEADERS.some(h => req.headers[h] != null);
    if (!proxied) return { ip: peer || 'unknown', loopback: isLoopback(peer), proxied: false, refused: false };
    const allowed = new Set(this.proxies().map(norm));
    if (!allowed.has(peer)) return { ip: peer || 'unknown', loopback: false, proxied: true, refused: true };
    // from an allowed proxy: the last address it was handed that is not an allowed proxy itself
    const list = String(req.headers['x-forwarded-for'] || '').split(',').map(norm).filter(Boolean);
    let ip = null;
    for (let k = list.length - 1; k >= 0; k--) if (!allowed.has(list[k])) { ip = list[k]; break; }
    if (!ip) ip = norm(req.headers['x-real-ip'] || req.headers['cf-connecting-ip'] || req.headers['true-client-ip']) || peer;
    return { ip, loopback: false, proxied: true, refused: false };
  }

  /* ---------- the drop list ---------- */
  read() {
    let st = null; try { st = fs.statSync(this.file); } catch (e) { /* none yet */ }
    if (!st) { this.cache = { mtime: 0, size: 0, map: new Map() }; }
    else if (!this.cache || this.cache.mtime !== st.mtimeMs || this.cache.size !== st.size) {
      const map = new Map();
      for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
        const m = /^\s*(\S+)\s+(\d+)\s*$/.exec(line); if (!m) continue;
        map.set(norm(m[1]), +m[2]);
      }
      this.cache = { mtime: st.mtimeMs, size: st.size, map };
    }
    const map = this.cache.map;
    for (const ip of Array.from(this.banned_)) if (!map.has(ip)) { this.banned_.delete(ip); this.fails.delete(ip); } // removed: starts over
    return map;
  }
  write(map) {
    const text = Array.from(map, ([ip, at]) => `${ip} ${at}`).join('\n') + (map.size ? '\n' : '');
    atomicWrite(this.file, text);
    this.cache = null; this.read();
  }
  /** -> the ban's end (ms) when the address is dropped now, else 0 (an ended ban leaves the list, and its count) */
  bannedUntil(ip) {
    ip = norm(ip);
    const map = this.read(), at = map.get(ip);
    if (at == null) return 0;
    if (this.now() - at >= BAN_MS) { map.delete(ip); this.banned_.delete(ip); this.fails.delete(ip); this.write(map); return 0; }
    this.banned_.add(ip);
    return at + BAN_MS;
  }
  list() {
    const map = this.read(), t = this.now(), out = [];
    let changed = false;
    for (const [ip, at] of map) { if (t - at >= BAN_MS) { map.delete(ip); this.banned_.delete(ip); this.fails.delete(ip); changed = true; } else out.push({ ip, at, until: at + BAN_MS }); }
    if (changed) this.write(map);
    return out.sort((a, b) => b.at - a.at);
  }
  ban(ip) {
    ip = norm(ip); if (!IP_RE.test(ip)) { const e = new Error('not an IP address'); e.code = 'ip'; throw e; }
    const map = this.read(); map.set(ip, this.now()); this.write(map); this.banned_.add(ip);
  }
  unban(ip) {
    ip = norm(ip); const map = this.read();
    if (map.delete(ip)) this.write(map);
    this.banned_.delete(ip); this.fails.delete(ip); // the count starts over
  }
  /** a failed gas2 login from this client: the 30th within an hour drops it */
  fail(client) {
    if (!client || client.loopback) return false;
    const t = this.now(), list = (this.fails.get(client.ip) || []).filter(x => t - x < FAIL_WINDOW);
    list.push(t); this.fails.set(client.ip, list);
    if (this.fails.size > 20000) for (const [k, v] of this.fails) if (!v.length || t - v[v.length - 1] >= FAIL_WINDOW) this.fails.delete(k);
    if (list.length >= FAIL_LIMIT) { this.ban(client.ip); return true; }
    return false;
  }
}

module.exports = { Security, FAIL_WINDOW, FAIL_LIMIT, BAN_MS, IP_RE, norm };
