'use strict';
/*
 * Input-end instances, their passwords, capabilities, and the session mode (skbd-session): role tags, the instance
 * hierarchy and role spaces.
 *
 *   instance id   a random food word + 4 digits ("mango4821"), unique among active instances; the root instance is "root"
 *                 (the base URL, the only one whose screen is linked to the output end)
 *   password      salted scrypt hash in data/cred/<id>.json; needed to enter and to terminate the instance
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

class HttpError extends Error { constructor(status, msg, code) { super(msg); this.status = status; this.code = code || 'error'; } }
const err = (s, m, c) => { throw new HttpError(s, m, c); };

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
const uniq = a => Array.from(new Set(a));
const maskScope = (scope, by) => by.includes('*') ? uniq(scope) : uniq(scope.includes('*') ? by : scope.filter(s => by.includes(s)));

class Instances {
  constructor(store) {
    this.store = store;
    this.file = store.p('instances.json');
    this.list = readJSON(this.file, {});
    this.settingsFile = store.p('settings.json');
    this.settings = Object.assign({ session: false, autoFlip: true, rootCanvas: null }, readJSON(this.settingsFile, {}));
    if (!this.list[ROOT]) this.list[ROOT] = { id: ROOT, name: 'root', created: Date.now(), caps: CAPS.slice(), variant: 'integrated', parent: null };
    this.tokens = new Map(); // token -> { inst, at }
    this.builds = new Map(); // builder -> temporary role space { caps: Set, scope: Set, selected, override }
    this.attempts = new Map(); // inst -> { n, until } login throttling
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
    return { id: i.id, name: i.name, variant: i.variant, parent: i.parent || null, created: i.created, password: this.hasPassword(id), caps: this.caps(id), scope: this.scope(id), role: this.roleSpace(id) ? this.roleSpace(id).role : null };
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
  rename(id, name) { const i = this.need(id); i.name = String(name || '').slice(0, 60) || id; this.save(); }
  setVariant(id, v) { if (!VARIANTS.includes(v)) err(400, 'variant: ' + VARIANTS.join(' | ')); this.need(id).variant = v; this.save(); }
  setCaps(id, caps) {
    if (id === ROOT) err(400, 'the root instance keeps every capability');
    this.need(id).caps = uniq((caps || []).filter(c => CAPS.includes(c))); this.save();
  }
  setPassword(id, pw) {
    this.need(id);
    if (pw == null || pw === '') fs.rmSync(this.credFile(id), { force: true });
    else writeJSON(this.credFile(id), hashPassword(pw));
    for (const [t, v] of this.tokens) if (v.inst === id) this.tokens.delete(t);
  }
  /** -> token (also for instances without a password) */
  login(id, pw) {
    this.need(id);
    const a = this.attempts.get(id);
    if (a && a.until > Date.now()) err(429, 'too many attempts; wait a moment', 'throttled');
    if (!checkPassword(pw, this.cred(id))) {
      const n = (a ? a.n : 0) + 1;
      this.attempts.set(id, { n, until: n >= 5 ? Date.now() + 30000 : 0 });
      err(403, 'wrong password', 'password');
    }
    this.attempts.delete(id);
    const token = crypto.randomBytes(24).toString('base64url');
    this.tokens.set(token, { inst: id, at: Date.now() });
    return token;
  }
  authed(id, token) {
    if (!this.get(id)) return false;
    if (!this.hasPassword(id)) return true;
    const t = token && this.tokens.get(token);
    return !!(t && t.inst === id);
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

module.exports = { Instances, HttpError, CAPS, DEFAULT_CAPS, VARIANTS, ROOT, SOURCE_TAGS, hashPassword, checkPassword };
