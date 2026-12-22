'use strict';
/*
 * Input-end instances, their passwords, capabilities, and the session mode (skbd-session): role tags, the instance
 * hierarchy and role spaces.
 *
 *   instance id   a random food word + 4 digits ("mango4821"), unique among active instances; the root instance is "root"
 *                 (the base URL, the only one whose screen is linked to the output end)
 *   password      salted scrypt hash in data/cred/<id>.json; every instance needs one (an instance without one opens
 *                 only for the root session, to set it); needed to enter and to terminate the instance
 *   session       a sign-in gives a session id with an expiry (SESSION_MS, the cookie's Max-Age too)
 *   capabilities  normal mode: per instance, set from the root instance
 *                 sync/read sync/write sys/segment sys/canvas sys/destructive
 *   session mode  capabilities come from the instance's role space (data/cred/role/<id>.json): { role, caps, scope }
 *                 scope: canvas ids or "*". Roles are built in a temporary role space from source role tags (each
 *                 commit merges the selected tag: things are added, never removed), then a per-instance override
 *                 (add or remove anything), then masked by the builder's own capabilities and scope, and saved as
 *                 data/cred/role/presets/<builder>_<name>.json. A role is assigned only to a direct child, masked again.
 *   hierarchy     every instance has the root and at most one effective direct parent (instance.parent). The effective
 *                 parent can delegate its child to another instance; sys/destructive lets an instance create and
 *                 terminate its own direct children only.
 * Creating, terminating and renaming instances is not part of any history.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Names = require('../shared/names.js');
const { readJSON, writeJSON } = require('./store.js');

const CAPS = ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas', 'sys/destructive'];
const DEFAULT_CAPS = ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas'];
const VARIANTS = ['integrated', 'synced', 'local-cached', 'dedicated'];
const ROOT = 'root';
const SOURCE_TAGS = {
  viewer: { caps: ['sync/read'], scope: ['*'] },
  writer: { caps: ['sync/read', 'sync/write'], scope: ['*'] },
  editor: { caps: ['sync/read', 'sync/write', 'sys/segment'], scope: ['*'] },
  designer: { caps: ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas'], scope: ['*'] },
  manager: { caps: CAPS.slice(), scope: ['*'] },
};
const ROLE_NAME = /^[A-Za-z0-9_-]{1,40}$/;

class HttpError extends Error { constructor(status, msg, code, extra) { super(msg); this.status = status; this.code = code || 'error'; this.extra = extra || null; } }
const err = (s, m, c, x) => { throw new HttpError(s, m, c, x); };

/**
 * gas2-mdl's login limit. Time is cut into 10-second windows counted from the moment a client first reached the
 * instance's greeter (its hello), and each window takes 2 login tries. A try past that is refused and disables the next
 * window (the rest of this one stays shut too); every further try while shut disables one more window (as many windows
 * as tries over the limit). Kept per
 * instance and client (its address), so someone else's wrong guesses never lock the owner out. On top of that, an
 * instance takes at most GATE_INST_CAP tries per 10-second stretch from all clients together, so guessing from many
 * addresses at once gains little (a refusal there only waits out that stretch: it disables nothing further).
 */
const GATE_WINDOW = 10000, GATE_TRIES = 2, GATE_INST_CAP = 10;
class LoginGate {
  constructor(now) { this.now = now || Date.now; this.m = new Map(); this.per = new Map(); }
  key(id, client) { return id + '|' + (client || 'local'); }
  /** the client reached the greeter: its windows count from now (the first time) */
  touch(id, client) {
    const k = this.key(id, client), t = this.now();
    let r = this.m.get(k);
    if (!r || (t - r.last > 3600e3 && t >= r.anchor + r.blockedUntil * GATE_WINDOW)) { r = { anchor: t, last: t, win: -1, n: 0, blockedUntil: 0 }; this.m.set(k, r); }
    r.last = t;
    if (this.m.size > 5000) for (const [kk, v] of this.m) if (t - v.last > 3600e3) this.m.delete(kk);
    return r;
  }
  /** one login try: counted, or refused (429 'rate', with retryAfter seconds) */
  check(id, client) {
    const r = this.touch(id, client), t = this.now(), w = Math.floor((t - r.anchor) / GATE_WINDOW);
    const refuse = () => { const ms = r.anchor + r.blockedUntil * GATE_WINDOW - t; err(429, 'too many login tries; wait', 'rate', { retryAfter: Math.max(1, Math.ceil(ms / 1000)) }); };
    if (w < r.blockedUntil) { r.blockedUntil++; refuse(); } // a try while disabled is over the limit too
    if (w !== r.win) { r.win = w; r.n = 0; }
    r.n++;
    if (r.n > GATE_TRIES) { r.blockedUntil = w + 2; refuse(); } // the rest of this window and the next one
    // the instance's own cap, over every client (absolute 10-second stretches)
    const stretch = Math.floor(t / GATE_WINDOW), p = this.per.get(id);
    if (!p || p.stretch !== stretch) { this.per.set(id, { stretch, n: 1 }); if (this.per.size > 5000) this.per.clear(); return; }
    if (++p.n > GATE_INST_CAP) err(429, 'too many login tries on this instance; wait', 'rate', { retryAfter: Math.max(1, Math.ceil(((stretch + 1) * GATE_WINDOW - t) / 1000)) });
  }
}

/** the async hash (the password's crypto never blocks the server) */
function hashPasswordAsync(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  return new Promise((resolve, reject) => crypto.scrypt(String(pw), salt, 32, (e, h) => e ? reject(e) : resolve({ algo: 'scrypt', salt, hash: h.toString('hex') })));
}
function hashPassword(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  return { algo: 'scrypt', salt, hash: crypto.scryptSync(String(pw), salt, 32).toString('hex') };
}
function checkPassword(pw, cred) {
  if (!cred) return true;
  const h = crypto.scryptSync(String(pw == null ? '' : pw), cred.salt, 32);
  const want = Buffer.from(cred.hash, 'hex');
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}
/** the same check off the main thread (logins: a guess never stalls the server) */
function checkPasswordAsync(pw, cred) {
  if (!cred) return Promise.resolve(true);
  return new Promise((resolve, reject) => crypto.scrypt(String(pw == null ? '' : pw), cred.salt, 32, (e, h) => {
    if (e) return reject(e);
    const want = Buffer.from(cred.hash, 'hex');
    resolve(h.length === want.length && crypto.timingSafeEqual(h, want));
  }));
}
const uniq = a => Array.from(new Set(a));
const maskScope = (scope, by) => by.includes('*') ? uniq(scope) : uniq(scope.includes('*') ? by : scope.filter(s => by.includes(s)));

const SESSION_MS = 12 * 3600e3;
const MIN_PASSWORD = 4;
class Instances {
  /** o.sessionMs: how long a session id lives (default 12 h) */
  constructor(store, o) {
    this.sessionMs = (o && o.sessionMs) || SESSION_MS; this.now = () => Date.now();
    this.store = store;
    this.file = store.p('instances.json');
    this.list = readJSON(this.file, {});
    this.settingsFile = store.p('settings.json');
    this.settings = Object.assign({ session: false, autoFlip: true, rootCanvas: null }, readJSON(this.settingsFile, {}));
    if (!this.list[ROOT]) this.list[ROOT] = { id: ROOT, name: 'root', created: Date.now(), caps: CAPS.slice(), variant: 'integrated', parent: null };
    this.tokens = new Map(); // session id -> { inst, at, exp }
    this.builds = new Map(); // builder -> temporary role space { caps: Set, scope: Set, selected, override }
    this.gate = new LoginGate(); // gas2's login limit
    this.save();
  }
  save() { writeJSON(this.file, this.list); }
  saveSettings() { writeJSON(this.settingsFile, this.settings); }
  credFile(id) { return this.store.p('cred', id + '.json'); }
  cred(id) { return readJSON(this.credFile(id), null); }
  hasPassword(id) { return !!this.cred(id); }
  get(id) { return this.list[id] || null; }
  need(id) { return this.get(id) || err(404, 'no such instance: ' + id, 'no-instance'); }
  public(id) {
    const i = this.need(id);
    return { id: i.id, name: i.name, greeting: i.greeting || '', variant: i.variant, parent: i.parent || null, created: i.created, password: this.hasPassword(id), caps: this.caps(id), scope: this.scope(id), role: this.roleSpace(id) ? this.roleSpace(id).role : null };
  }

  create(o) {
    o = o || {};
    const id = Names.instanceId(x => x === ROOT || !!this.list[x]);
    this.list[id] = { id, name: o.name || id, created: Date.now(), caps: DEFAULT_CAPS.slice(), variant: VARIANTS.includes(o.variant) ? o.variant : 'integrated', parent: o.parent && o.parent !== ROOT ? o.parent : null };
    this.save();
    return this.list[id];
  }
  terminate(id) {
    if (id === ROOT) err(400, 'the root instance cannot be terminated', 'root');
    this.need(id);
    delete this.list[id];
    for (const k in this.list) if (this.list[k].parent === id) this.list[k].parent = null; // children fall back to the root
    fs.rmSync(this.credFile(id), { force: true });
    fs.rmSync(this.store.p('cred', 'role', id + '.json'), { force: true }); // role space freed
    for (const [t, v] of this.tokens) if (v.inst === id) this.tokens.delete(t);
    this.save();
  }
  /** gas2's greeting for the instance: a line of text on its start screen ('' for none) */
  setGreeting(id, text) { const i = this.need(id); i.greeting = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200); this.save(); }
  rename(id, name) { const i = this.need(id); i.name = String(name || '').slice(0, 60) || id; this.save(); }
  setVariant(id, v) { if (!VARIANTS.includes(v)) err(400, 'variant: ' + VARIANTS.join(' | ')); this.need(id).variant = v; this.save(); }
  setCaps(id, caps) {
    if (id === ROOT) err(400, 'the root instance keeps every capability');
    this.need(id).caps = uniq((caps || []).filter(c => CAPS.includes(c))); this.save();
  }
  /** the root instance has its password (set at the server's start: passwordinit or the console) */
  rootReady() { return this.hasPassword(ROOT); }
  /** every instance keeps a password: it can be changed, never removed */
  async setPassword(id, pw) {
    this.need(id);
    if (pw == null || pw === '') err(400, 'every instance keeps a password', 'password-required');
    if (String(pw).length < MIN_PASSWORD) err(400, `a password needs at least ${MIN_PASSWORD} characters`, 'password-short');
    writeJSON(this.credFile(id), await hashPasswordAsync(pw));
    for (const [t, v] of this.tokens) if (v.inst === id) this.tokens.delete(t); // every session of the instance ends
  }
  /** the stored hash as it is (passwordinit: a salt and a scrypt hash) */
  setPasswordHash(id, salt, hash) {
    this.need(id);
    if (!/^[^\s]{1,200}$/.test(salt) || !/^[0-9a-f]{64}$/i.test(hash)) err(400, 'passwordinit: a salt on the first line, the 64-digit hex scrypt hash on the second', 'passwordinit');
    writeJSON(this.credFile(id), { algo: 'scrypt', salt, hash: hash.toLowerCase() });
    for (const [t, v] of this.tokens) if (v.inst === id) this.tokens.delete(t);
  }
  /** a new session id for the instance (after the password was checked or just set) */
  session(id) {
    const t = this.now();
    for (const [k, v] of this.tokens) if (v.exp <= t) this.tokens.delete(k); // expired ones go
    const token = crypto.randomBytes(24).toString('base64url');
    this.tokens.set(token, { inst: id, at: t, exp: t + this.sessionMs });
    return token;
  }
  /** -> session id. trusted: the server's own sign-in with a password it was just given (not a guess), outside the limit */
  async login(id, pw, client, trusted) {
    this.need(id);
    if (!this.hasPassword(id)) err(403, 'this instance has no password yet: the root sets it first', 'no-password');
    if (!trusted) this.gate.check(id, client); // every try counts, right or wrong
    if (!(await checkPasswordAsync(pw, this.cred(id)))) err(403, 'wrong password', 'password');
    return this.session(id);
  }
  /** a live session of the instance (an instance without a password has none) */
  authed(id, token) {
    if (!this.get(id) || !this.hasPassword(id)) return false;
    const t = token && this.tokens.get(token);
    if (t && t.exp <= this.now()) { this.tokens.delete(token); return false; }
    return !!(t && t.inst === id);
  }
  /** any live session among the request's cookies (sb_<instance>) */
  anySession(cookies) {
    for (const k in cookies) if (k.startsWith('sb_') && this.authed(k.slice(3), cookies[k])) return true;
    return false;
  }

  /* ---------- capabilities ---------- */
  roleSpace(id) { return readJSON(this.store.p('cred', 'role', id + '.json'), null); }
  caps(id) {
    if (id === ROOT) return CAPS.slice();
    const i = this.get(id); if (!i) return [];
    if (this.settings.session) { const r = this.roleSpace(id); return r ? r.caps.slice() : []; }
    return i.caps.slice();
  }
  scope(id) {
    if (id === ROOT || !this.settings.session) return ['*'];
    const r = this.roleSpace(id); return r ? r.scope.slice() : [];
  }
  can(id, cap, canvas) {
    if (!this.caps(id).includes(cap)) return false;
    if (canvas == null) return true;
    const s = this.scope(id); return s.includes('*') || s.includes(canvas);
  }
  need_(id, cap, canvas) { if (!this.can(id, cap, canvas)) err(403, `this instance lacks ${cap}${canvas ? ' on ' + canvas : ''}`, 'capability'); }

  /* ---------- hierarchy ---------- */
  /** direct parents: the root and the effective parent */
  isDirectParent(parent, child) {
    if (child === ROOT) return false;
    if (parent === ROOT) return true;
    const c = this.get(child); return !!(c && c.parent === parent);
  }
  directChildren(id) { return Object.values(this.list).filter(i => i.id !== ROOT && (id === ROOT ? true : i.parent === id)).map(i => i.id); }
  /** root: put an instance under another; effective parent: delegate its child to another instance */
  setParent(by, child, parent) {
    const c = this.need(child);
    if (child === ROOT) err(400, 'the root has no parent');
    if (!(by === ROOT || c.parent === by)) err(403, 'only the root or the effective parent can move this instance', 'hierarchy');
    if (parent && parent !== ROOT) {
      this.need(parent);
      for (let p = parent; p; p = this.get(p) && this.get(p).parent) if (p === child) err(400, 'that would make a cycle', 'cycle');
    }
    c.parent = parent && parent !== ROOT ? parent : null;
    this.save();
  }
  createChild(by, o) {
    if (by !== ROOT) {
      if (!this.settings.session) err(403, 'only the root creates instances outside session mode', 'hierarchy');
      this.need_(by, 'sys/destructive');
    }
    return this.create(Object.assign({}, o, { parent: by === ROOT ? (o && o.parent) : by }));
  }
  /** force-terminate (no password): sys/destructive; in session mode only the direct children */
  forceTerminate(by, id) {
    this.need_(by, 'sys/destructive');
    if (this.settings.session && by !== ROOT && !this.isDirectParent(by, id)) err(403, 'session mode: only your direct children', 'hierarchy');
    this.terminate(id);
  }

  /* ---------- roles (session mode) ---------- */
  presets() {
    const dir = this.store.p('cred', 'role', 'presets');
    const out = Object.assign({}, SOURCE_TAGS);
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) { const r = readJSON(path.join(dir, f), null); if (r) out[f.slice(0, -5)] = { caps: r.caps, scope: r.scope, by: r.by }; }
    return out;
  }
  buildStart(by) { this.builds.set(by, { caps: new Set(), scope: new Set(), selected: null, override: { add: { caps: [], scope: [] }, remove: { caps: [], scope: [] } } }); return this.buildView(by); }
  build(by) { return this.builds.get(by) || err(400, 'start a role build first', 'no-build'); }
  buildSelect(by, tag) { const b = this.build(by); if (!this.presets()[tag]) err(404, 'no role tag ' + tag); b.selected = tag; return this.buildView(by); }
  /** merges the selected tag into the temporary role space (adds only) */
  buildCommit(by) {
    const b = this.build(by); if (!b.selected) err(400, 'select a role tag first');
    const t = this.presets()[b.selected];
    t.caps.forEach(c => b.caps.add(c)); t.scope.forEach(s => b.scope.add(s));
    b.selected = null; return this.buildView(by);
  }
  buildOverride(by, o) {
    const b = this.build(by);
    const clean = x => ({ caps: (x && x.caps || []).filter(c => CAPS.includes(c)), scope: (x && x.scope || []).map(String) });
    b.override = { add: clean(o && o.add), remove: clean(o && o.remove) };
    return this.buildView(by);
  }
  buildView(by) {
    const b = this.build(by), r = this.resolve(b);
    return { selected: b.selected, caps: Array.from(b.caps), scope: Array.from(b.scope), override: b.override, result: r };
  }
  resolve(b) {
    let caps = new Set(b.caps), scope = new Set(b.scope);
    b.override.add.caps.forEach(c => caps.add(c)); b.override.add.scope.forEach(s => scope.add(s));
    b.override.remove.caps.forEach(c => caps.delete(c)); b.override.remove.scope.forEach(s => scope.delete(s));
    return { caps: Array.from(caps), scope: Array.from(scope) };
  }
  /** permission masking: nothing the builder lacks */
  mask(by, r) {
    const mine = this.caps(by), myScope = this.scope(by);
    return { caps: r.caps.filter(c => mine.includes(c)), scope: maskScope(r.scope, myScope) };
  }
  buildFinish(by, name) {
    if (!ROLE_NAME.test(name || '')) err(400, 'role name: letters, digits, _ and - (up to 40)');
    const r = this.mask(by, this.resolve(this.build(by)));
    const full = `${by}_${name}`;
    writeJSON(this.store.p('cred', 'role', 'presets', full + '.json'), Object.assign({ name: full, by, created: Date.now() }, r));
    this.builds.delete(by);
    return Object.assign({ name: full }, r);
  }
  assignRole(by, child, role) {
    if (!this.isDirectParent(by, child)) err(403, 'a role is assigned only to a direct child', 'hierarchy');
    const t = this.presets()[role] || err(404, 'no role ' + role);
    const r = this.mask(by, { caps: t.caps, scope: t.scope });
    writeJSON(this.store.p('cred', 'role', child + '.json'), Object.assign({ role, by, at: Date.now() }, r));
    return r;
  }
  setSession(on) { this.settings.session = !!on; this.builds.clear(); this.saveSettings(); }
}

module.exports = { SESSION_MS, MIN_PASSWORD, hashPasswordAsync, Instances, LoginGate, GATE_WINDOW, GATE_TRIES, GATE_INST_CAP, HttpError, CAPS, DEFAULT_CAPS, VARIANTS, ROOT, SOURCE_TAGS, hashPassword, checkPassword };
