#!/usr/bin/env node
'use strict';
/*
 * sboard output end: a node.js web service with no dependencies beyond the runtime.
 *
 *   node server.js            PORT (8080), SB_HOST (0.0.0.0), SB_DATA (./data)
 *   HTTPS: SB_TLS_CERT / SB_TLS_KEY (PEM files, e.g. from mkcert), else the server's own local CA in data/tls/
 *          (server/x509.js): install its ca.crt once per device (served at /ca.crt; `node server.js --install-ca` on
 *          this computer) and no browser warns. SB_TLS_HOSTS: more names/addresses for the certificate.
 *          SB_HTTP=1 serves plain HTTP (only behind a proxy that does TLS)
 *   root's first password: ./passwordinit (the salt on the first line, the scrypt hash on the second) in the directory
 *          the server runs in, else typed on the console (hidden). `node server.js --hash-password` makes a passwordinit.
 *   SB_TRUSTED_PROXIES: allowed proxies (comma-separated addresses); the root instance can add more in its settings
 *   SB_SESSION_HOURS: how long a session id lives (12)
 *
 * Pages: /  (root instance pad)   /<instance>  (an instance's pad)   /display  (the output screen)
 *        /inst  (new instance -> redirect)   /<instance>/term  (terminate)
 * API: /api/... (JSON). The caller is the X-SB-Instance header ("root" when absent); an instance with a password needs
 * its session cookie (sb_<instance>), given by POST /api/login.
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const H = require('./shared/history.js');
const Names = require('./shared/names.js');
const C = require('./shared/codec.js');
const { Store, readJSON, writeJSON, SAFE_ID } = require('./server/store.js');
const { Instances, HttpError, CAPS, ROOT, VARIANTS } = require('./server/instances.js');
const { SyncQueue, Finalizer } = require('./server/sync.js');
const { Security, IP_RE } = require('./server/security.js');

const MAX_BODY = 96 * 1024 * 1024;
const SEGMENT_OPS = new Set(['POS', 'RSZ', 'CAP', 'ORD']);
const err = (s, m, c, x) => { throw new HttpError(s, m, c, x); };

/* ---------------- event feed (long polling) ---------------- */
function makeFeed(keep, wait) {
  const epoch = crypto.randomBytes(6).toString('hex'), log = [], waiters = new Set();
  let seq = 0;
  return {
    emit(type, data) {
      seq++; log.push({ seq, type, data }); if (log.length > keep) log.shift();
      for (const fn of Array.from(waiters)) fn();
    },
    poll(q, send) {
      const after = +q.after, ep = q.epoch;
      const read = () => log.filter(e => e.seq > after);
      if (ep !== epoch || !(after >= 0) || (log.length && after < log[0].seq - 1 && after < seq)) return send({ epoch, seq, reset: true, events: [] });
      const now = read();
      if (now.length || q.wait !== '1') return send({ epoch, seq, events: now });
      let done = false;
      const fin = () => { if (done) return; done = true; waiters.delete(fin); clearTimeout(t); send({ epoch, seq, events: read() }); };
      const t = setTimeout(fin, wait);
      waiters.add(fin);
      return fin;
    },
    release() { for (const fn of Array.from(waiters)) fn(); },
  };
}

function createApp(o) {
  o = o || {};
  const dataDir = path.resolve(o.dataDir || process.env.SB_DATA || path.join(__dirname, 'data'));
  const store = new Store(dataDir, { deriveSync: o.deriveSync });
  const inst = new Instances(store, { sessionMs: o.sessionMs });
  if (!inst.rootReady() && o.rootPassword) { const h = require('./server/instances.js').hashPassword(o.rootPassword); inst.setPasswordHash(ROOT, h.salt, h.hash); }
  // pirlma: the experimental extension module, on unless the root instance turned it off (o.pirlma: false keeps it off)
  const pirlma = new (require('./server/pirlma.js').PirlmaHost)(path.join(dataDir, 'pirlma'), o.pirlma !== false && inst.settings.pirlma !== false);
  // who is connecting (allowed proxies: the environment's and the root's own list) and the IP drop list
  const envProxies = (o.trustedProxies || []).map(String).filter(Boolean);
  const security = new Security(store.p('security'), { proxies: () => envProxies.concat(inst.settings.trustedProxies || []), now: o.now });
  const secure = !!o.tls;
  const cookieFor = (id, token) => `sb_${id}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(inst.sessionMs / 1000)}${secure ? '; Secure' : ''}`;
  const feed = makeFeed(512, o.pollWait || 25000);
  const queues = new Map();
  const lastGC = new Map();
  const queue = id => { if (!queues.has(id)) queues.set(id, new SyncQueue({ timeout: o.approvalTimeout || 60000 })); return queues.get(id); };
  // step 5: two seconds after the last commit the temp buffer's changes are applied for good
  const finalizer = new Finalizer(o.finalDelay == null ? 2000 : o.finalDelay, id => {
    const c = store.canvases.get(id); if (!c) return;
    c.status = H.STATUS.NORMAL;
    store.saveCanvas(c);
    store.writeTemp(c, H.snapshot(c));
    feed.emit('final', { canvas: id, rev: c.rev });
    // after a compaction: the source GC, once the canvas is on disk (the other canvases are written first too, so no
    // file on disk ever names a source the GC removed)
    if (gcAfterFinal.delete(id)) setImmediate(() => { try { finalizer.flushAll(); store.gc(); } catch (e) { /* the next compaction, or by hand */ } });
  });
  const gcAfterFinal = new Set();
  const htmlFile = o.htmlFile || path.join(__dirname, 'public', 'index.html');
  const themesFile = store.p('themes.json');

  if (!store.canvases.size) newCanvas({ name: 'Canvas 1', w: 1280, h: 800 });
  if (!inst.settings.rootCanvas || !store.canvases.has(inst.settings.rootCanvas)) { inst.settings.rootCanvas = store.canvases.keys().next().value; inst.saveSettings(); }

  function newCanvas(m) {
    const id = 'c' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
    const c = new H.Canvas(Object.assign({}, m, { id, name: String(m.name || Names.canvasName()).slice(0, 80) }), store.sources);
    c.gen = 1; store.canvases.set(id, c); store.saveCanvas(c); store.writeTemp(c, H.snapshot(c));
    return c;
  }
  const canvasInfo = c => { const st = c.state(); return Object.assign(c.meta(), { w: st.w, h: st.h, rev: c.rev, compressCount: c.compressCount, length: c.length, cursor: c.cursor, status: c.status, segments: st.order.length }); };
  const needCanvas = id => store.canvases.get(id) || err(404, 'no such canvas', 'no-canvas');

  /* ---------------- request helpers ---------------- */
  function readBody(req, max) {
    max = max || MAX_BODY;
    return new Promise((resolve, reject) => {
      const chunks = []; let n = 0;
      let over = false;
      req.on('data', d => {
        n += d.length;
        if (over) { if (n > max + (1 << 20)) req.destroy(); return; } // past the limit: let a little drain so the 413 is read, then cut it off
        if (n > max) { over = true; chunks.length = 0; reject(new HttpError(413, 'body too large')); if (max === MAX_BODY) req.destroy(); } else chunks.push(d);
      });
      req.on('end', () => {
        if (over) return;
        let buf = Buffer.concat(chunks);
        try { if (/gzip/.test(req.headers['content-encoding'] || '')) buf = zlib.gunzipSync(buf, { maxOutputLength: max === MAX_BODY ? MAX_BODY * 4 : max }); } catch (e) { return reject(new HttpError(400, 'bad compressed body')); }
        resolve(buf);
      });
      req.on('error', reject);
    });
  }
  const json = async (req, max) => { const b = await readBody(req, max); if (!b.length) return {}; try { return JSON.parse(b.toString('utf8')); } catch (e) { throw new HttpError(400, 'bad JSON'); } };
  const cookies = req => Object.fromEntries(String(req.headers.cookie || '').split(';').map(s => s.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
  function send(res, status, body, headers) {
    if (res.headersSent) return;
    const isBuf = Buffer.isBuffer(body) || body instanceof Uint8Array;
    const data = isBuf ? body : typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, Object.assign({ 'Content-Type': isBuf ? 'application/octet-stream' : typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, headers));
    res.end(data);
  }
  /** the calling instance: X-SB-Instance (or ?inst=), authenticated by its cookie when it has a password */
  function caller(req, q) {
    const id = String(req.headers['x-sb-instance'] || q.inst || ROOT);
    if (!inst.get(id)) err(404, 'no such instance: ' + id, 'no-instance');
    if (!inst.authed(id, cookies(req)['sb_' + id])) err(401, 'sign in to this instance first', 'auth');
    return id;
  }
  const deniedPage = text => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>sboard</title><body style="font:16px system-ui;padding:2em;max-width:36em">${text.replace(/[<>&]/g, '')}`;
  function page(res) {
    let html;
    try { html = fs.readFileSync(htmlFile); } catch (e) { return send(res, 500, 'public/index.html is missing: run `npm run build`'); }
    send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "frame-ancestors 'self'" });
  }

  /* ---------------- commits ---------------- */
  /** checks what a commit may do with the caller's capabilities (ink = sync/write; segment edits = sys/segment) */
  function checkOps(who, c, ops) {
    const fresh = new Set(); // segments made by this same commit: ink (NEW, a copy of fresh ink, merges / cuts of it)
    for (const line of ops) {
      const e = H.parseLine(line);
      const segOp = SEGMENT_OPS.has(e.op) || (e.op === 'DEL' && !fresh.has(e.seg)) || (e.op === 'DUP' && !fresh.has(e.params[0])) ||
        ((e.op === 'MRG' || e.op === 'SUB') && e.params.some(p => !fresh.has(p)) && !(e.seg === 'default' || fresh.has(e.seg)));
      if (segOp) inst.need_(who, 'sys/segment', c.id);
      if (e.op === 'CSZ') inst.need_(who, 'sys/canvas', c.id);
      if (e.op === 'NEW') {
        fresh.add(e.seg);
        const ref = e.params.slice(4).join(',');
        if (ref.startsWith('o:')) {
          const role = decodeURIComponent(ref.split(':')[3] || '');
          // segObj segments only on a canvas whose segObj support is on (a cached one too: a segObj over the size limit)
          if ((role === 'segobj' || role === 'cached') && !c.segObj) err(400, 'segObj is not enabled on this canvas', 'segobj');
          const limit = c.segObj && c.segObj.limit;
          if (role === 'segobj' && limit && ref.length * 3 / 4 > limit) err(413, 'over the segObj size limit: it becomes a cached segObj', 'segobj-limit');
          // a virtual segObj is a local virtual segment of one device: never committed
          if (role === 'vobj') err(400, 'a virtual segObj stays on its device: commit the cached segObj instead', 'vobj-local');
        }
      }
      if (e.op === 'CAP' || e.op === 'DUP') fresh.add(e.seg);
    }
  }
  function commit(who, c, body) {
    const q = queue(c.id);
    const chk = q.check(String(body.approval || ''));
    if (!chk.ok) err(409, chk.reason === 'queued' ? 'another commit goes first; try again in a moment' : 'unknown or expired approval id', chk.reason === 'queued' ? 'queued' : 'approval');
    if (chk.approval.client !== who) err(409, 'that approval belongs to another instance', 'approval');
    if (chk.approval.rev !== c.rev) { q.advance(); err(409, 'the canvas changed: flip to fetch it first', 'stale'); }
    // actions: history lines and cursor moves ({ cursor: n }: undo / redo) in the order the pad made them
    const actions = Array.isArray(body.actions) ? body.actions : (body.cursor == null ? [] : [{ cursor: +body.cursor }]).concat(Array.isArray(body.ops) ? body.ops : []);
    if (actions.length > 20000) err(413, 'too many changes in one commit');
    const ops = actions.filter(a => typeof a === 'string');
    checkOps(who, c, ops);
    // dry run on a copy: a commit applies whole or not at all
    const trial = H.Canvas.fromJSON(c.toJSON(), store.sources);
    const run = (cv, onStep) => actions.map(a => typeof a === 'string' ? cv.append(a, onStep) : (cv.setCursor(+a.cursor), null)).filter(Boolean);
    try { run(trial); } catch (e) { q.advance(); throw new HttpError(e.code === 'canvas-full' ? 409 : 400, e.message, e.code || 'invalid'); }
    const compactions = c.compressCount;
    const lines = run(c, (n, cv, parts) => store.compactStep(n, cv, parts));
    if (c.compressCount !== compactions) gcAfterFinal.add(c.id); // sources whose every reference the compaction dropped go
    c.rev++; c.status = H.STATUS.COMMITTED;
    q.advance(); // the next approval becomes current
    store.writeTemp(c, H.snapshot(c));
    finalizer.touch(c.id);
    feed.emit('commit', { canvas: c.id, rev: c.rev, by: who });
    pirlma.sense('commit', Math.min(3, (ops || []).length / 10 + 0.3)); // part of pirlma's environment
    if (inst.settings.autoFlip && c.id === inst.settings.rootCanvas) feed.emit('flip', { canvas: c.id, rev: c.rev, auto: true });
    if (c.segObj) { const t = lastGC.get(c.id) || 0; if (Date.now() - t > 800) { lastGC.set(c.id, Date.now()); setTimeout(() => { try { store.gc(); } catch (e) { /* next time */ } }, 0).unref(); } }
    return { rev: c.rev, cursor: c.cursor, length: c.length, compressCount: c.compressCount, lines };
  }

  /* ---------------- snippets ---------------- */
  const SNIP_NAME = /^[^/\\\0]{1,80}$/;
  function snippetStores(who) {
    if (!inst.settings.session) return ['_public'];
    const own = who === ROOT ? Object.keys(inst.list).filter(i => i !== ROOT) : [who].concat(inst.directChildren(who));
    return ['_public', who].concat(own.filter(s => s !== who));
  }
  const snipFile = (store_, name) => store.p('snippets', store_, Buffer.from(name).toString('base64url') + '.json');
  function snippetList(who) {
    return snippetStores(who).map(s => {
      const dir = store.p('snippets', s); let items = [];
      try { items = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => readJSON(path.join(dir, f), null)).filter(Boolean).map(x => ({ name: x.name, w: x.w, h: x.h, comment: x.comment || '', by: x.by, at: x.at })); } catch (e) { /* empty */ }
      return { store: s, items };
    });
  }
  /** bodies read before anyone is signed in (login, setup, terminate by password) stay small */
  const SMALL_BODY = 16 * 1024;
  /** the client's address (set by handle(): security.client), for the login limit and the drop list */
  const clientOf = req => (req._client && req._client.ip) || 'unknown';
  /** a password check that counts against the client when wrong (30 wrong in an hour: dropped for 6 hours) */
  const checked = async (id, pw, req, trusted) => {
    try { return await inst.login(id, pw, clientOf(req), trusted); } catch (e) { if (e.code === 'password') security.fail(req._client); throw e; }
  };
  const rootSession = req => inst.authed(ROOT, cookies(req)['sb_' + ROOT]);

  function canWriteStore(who, s) { return s === '_public' || s === who || (inst.settings.session && who === ROOT); }

  /* ---------------- routes ---------------- */
  async function api(req, res, url) {
    const q = Object.fromEntries(url.searchParams), M = req.method, P = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
    const route = (m, pattern) => M === m && pattern.length === P.length && pattern.every((x, i) => x === '*' || x === P[i]);

    if (route('GET', ['hello'])) {
      const id = String(req.headers['x-sb-instance'] || q.inst || ROOT);
      const i = inst.get(id);
      if (!i) return send(res, 404, { error: 'no such instance', code: 'no-instance' });
      const base = { server: 'sboard', instance: { id, name: i.name, password: inst.hasPassword(id), greeting: i.greeting || '' }, authed: false, rootReady: inst.rootReady(), session: inst.settings.session, time: Date.now() };
      if (!inst.rootReady()) return send(res, 200, base); // gas2 says: set the root password on the server's console
      // every instance needs a password: one without opens only for the root session, to set it
      if (!inst.hasPassword(id)) {
        if (!rootSession(req)) err(403, 'this instance has no password yet: sign in as the root to set it', 'no-password');
        return send(res, 200, Object.assign(base, { needsPassword: true }));
      }
      const authed = inst.authed(id, cookies(req)['sb_' + id]);
      inst.gate.touch(id, clientOf(req)); // gas2's login windows count from here
      if (!authed) return send(res, 200, base);
      return send(res, 200, Object.assign(base, { authed, instance: inst.public(id), autoFlip: inst.settings.autoFlip, rootCanvas: inst.settings.rootCanvas, canvases: Array.from(store.canvases.values()).filter(c => inst.can(id, 'sync/read', c.id)).map(canvasInfo), caps: CAPS, variants: VARIANTS, pirlma: pirlma.enabled }));
    }
    if (!inst.rootReady()) err(403, 'the root password is set on the server console first', 'root-setup');
    if (route('POST', ['login'])) {
      const b = await json(req, SMALL_BODY), id = String(b.inst || ROOT);
      const token = await checked(id, b.password, req);
      pirlma.sense('login');
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookieFor(id, token) });
    }
    // gas2 on an instance without a password: the root session sets it, and the instance is signed in with it
    if (route('POST', ['instances', '*', 'initpw'])) {
      const b = await json(req, SMALL_BODY), id = P[1];
      if (!rootSession(req)) err(403, 'only the root session sets a first password', 'root-session');
      inst.need(id);
      if (inst.hasPassword(id)) err(409, 'this instance has a password already', 'has-password');
      await inst.setPassword(id, b.password);
      feed.emit('instances', {});
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookieFor(id, inst.session(id)) });
    }
    if (route('POST', ['logout'])) { const b = await json(req), id = String(b.inst || ROOT); return send(res, 200, { ok: true }, { 'Set-Cookie': `sb_${id}=; Path=/; Max-Age=0` }); }
    if (route('GET', ['events'])) { const r = feed.poll(q, body => send(res, 200, body)); if (r) req.on('close', r); return; }

    // terminate with the password (the instance's own) or by force (sys/destructive)
    if (route('POST', ['instances', '*', 'term'])) {
      const b = await json(req, SMALL_BODY), id = P[1];
      inst.need(id);
      if (b.force) { const who = caller(req, q); inst.forceTerminate(who, id); }
      else { await checked(id, b.password, req); inst.terminate(id); }
      feed.emit('instances', {});
      return send(res, 200, { ok: true });
    }

    const who = caller(req, q);
    if (route('GET', ['instances'])) {
      const ids = who === ROOT ? Object.keys(inst.list) : [who].concat(inst.directChildren(who));
      return send(res, 200, { instances: ids.map(i => inst.public(i)), session: inst.settings.session });
    }
    if (route('POST', ['instances'])) {
      const b = await json(req), i = inst.createChild(who, { name: b.name, variant: b.variant, parent: b.parent });
      feed.emit('instances', {});
      return send(res, 200, inst.public(i.id));
    }
    if (route('POST', ['instances', '*'])) {
      const b = await json(req), id = P[1]; inst.need(id);
      const self = id === who, root = who === ROOT;
      if (b.name != null) { if (!(self || root)) err(403, 'only the instance or the root renames it'); inst.rename(id, b.name); }
      if (b.variant != null) { if (!(self || root)) err(403, 'only the instance or the root sets its variant'); inst.setVariant(id, b.variant); }
      if (b.greeting != null) { if (!(self || root)) err(403, 'only the instance or the root sets its greeting'); inst.setGreeting(id, b.greeting); }
      let cookie = null;
      if (b.password !== undefined) {
        if (!(self || root)) err(403, 'only the instance or the root sets its password');
        if (self && !root) await checked(id, b.oldPassword, req); // knowing the old one
        await inst.setPassword(id, b.password); // every session of the instance ends (it can be changed, never removed)
        // the instance that changed its own password stays signed in, with the new one
        if (self) cookie = cookieFor(id, inst.session(id));
      }
      if (b.caps) { if (!root) err(403, 'capabilities are set from the root instance'); inst.setCaps(id, b.caps); }
      if (b.parent !== undefined) { if (!inst.settings.session) err(400, 'the hierarchy is part of session mode'); inst.setParent(who, id, b.parent); }
      if (b.role) { if (!inst.settings.session) err(400, 'roles are part of session mode'); inst.assignRole(who, id, b.role); }
      feed.emit('instances', {});
      return send(res, 200, inst.public(id), cookie ? { 'Set-Cookie': cookie } : undefined);
    }
    // the drop list and the allowed proxies: the root instance's
    if (route('GET', ['security'])) {
      if (who !== ROOT) err(403, 'the root instance keeps the drop list', 'root-only');
      return send(res, 200, { drop: security.list(), proxies: { env: envProxies, settings: inst.settings.trustedProxies || [] }, you: clientOf(req) });
    }
    if (route('POST', ['security'])) {
      if (who !== ROOT) err(403, 'the root instance keeps the drop list', 'root-only');
      const b = await json(req), ip = b.ip == null ? null : String(b.ip).trim();
      const needIp = () => { if (!ip || !IP_RE.test(ip)) err(400, 'not an IP address', 'ip'); return ip; };
      if (b.action === 'unban') security.unban(needIp());
      else if (b.action === 'ban') { if (needIp() === clientOf(req)) err(400, 'that is your own address', 'own-ip'); security.ban(ip); }
      else if (b.action === 'addProxy') { needIp(); inst.settings.trustedProxies = Array.from(new Set((inst.settings.trustedProxies || []).concat([ip]))); inst.saveSettings(); }
      else if (b.action === 'removeProxy') { inst.settings.trustedProxies = (inst.settings.trustedProxies || []).filter(x => x !== ip); inst.saveSettings(); }
      else err(400, 'action: unban | ban | addProxy | removeProxy');
      return send(res, 200, { drop: security.list(), proxies: { env: envProxies, settings: inst.settings.trustedProxies || [] }, you: clientOf(req) });
    }
    // pirlma (extension module): every signed-in instance reads it and types to it; the root turns it on and off
    if (route('GET', ['pirlma'])) return send(res, 200, pirlma.status(+q.since || 0));
    if (route('POST', ['pirlma', 'input'])) {
      if (!pirlma.enabled) err(403, 'pirlma is turned off', 'pirlma-off');
      const b = await json(req, SMALL_BODY); pirlma.input(String(b.text || '').slice(0, 500));
      return send(res, 200, { ok: true });
    }
    if (route('POST', ['pirlma', 'feedback'])) { // learning (2): any signed-in instance
      if (!pirlma.enabled) err(403, 'pirlma is turned off', 'pirlma-off');
      const b = await json(req, SMALL_BODY), v = +b.value;
      if (v !== 1 && v !== -1) err(400, 'value: 1 (like) or -1 (dislike)');
      return send(res, 200, { outputs: pirlma.feedback(v) });
    }
    if (route('POST', ['pirlma', 'settings'])) { // the loop unit and the input size: the root's (it is one machine for all)
      if (who !== ROOT) err(403, 'only the root changes how pirlma runs', 'root-only');
      if (!pirlma.enabled) err(403, 'pirlma is turned off', 'pirlma-off');
      const b = await json(req, SMALL_BODY);
      try { if (b.unit != null) pirlma.setUnit(String(b.unit)); if (b.inputSize != null) pirlma.setInputSize(b.inputSize); pirlma.setOptions(b); } catch (e) { err(400, e.message, 'pirlma-setting'); }
      return send(res, 200, pirlma.status(0));
    }
    if (route('POST', ['pirlma', 'reset'])) {
      if (who !== ROOT) err(403, 'only the root resets pirlma', 'root-only');
      if (!pirlma.enabled) err(403, 'turn pirlma on to reset it', 'pirlma-off');
      pirlma.reset();
      return send(res, 200, pirlma.status(0));
    }
    // its data as a file: the root's, like the reset (an export holds what everyone typed; an import replaces it all)
    if (route('GET', ['pirlma', 'export'])) {
      if (who !== ROOT) err(403, 'only the root exports pirlma', 'root-only');
      if (!pirlma.enabled) err(403, 'turn pirlma on to export it', 'pirlma-off');
      return send(res, 200, Object.assign({ format: 'pirlma', exportedAt: new Date().toISOString() }, pirlma.exportState()));
    }
    if (route('POST', ['pirlma', 'import'])) {
      if (who !== ROOT) err(403, 'only the root imports pirlma', 'root-only');
      if (!pirlma.enabled) err(403, 'turn pirlma on to import it', 'pirlma-off');
      const b = await json(req, 64 * 1024 * 1024);
      try { pirlma.importState(b); } catch (e) { err(400, 'not a usable pirlma file: ' + e.message, 'pirlma-file'); }
      return send(res, 200, pirlma.status(0));
    }
    if (route('POST', ['pirlma', 'enable'])) {
      if (who !== ROOT) err(403, 'only the root turns pirlma on or off', 'root-only');
      const b = await json(req, SMALL_BODY); inst.settings.pirlma = !!b.on; inst.saveSettings(); pirlma.setEnabled(!!b.on);
      feed.emit('settings', {});
      return send(res, 200, pirlma.status(0));
    }
    if (route('POST', ['session'])) { if (who !== ROOT) err(403, 'only the root switches session mode'); const b = await json(req); inst.setSession(b.on); feed.emit('settings', {}); return send(res, 200, { session: inst.settings.session }); }
    if (route('GET', ['roles'])) return send(res, 200, { tags: inst.presets(), caps: CAPS });
    if (route('POST', ['roles', 'build'])) {
      if (!inst.settings.session) err(400, 'roles are part of session mode');
      const b = await json(req);
      const r = b.action === 'start' ? inst.buildStart(who) : b.action === 'select' ? inst.buildSelect(who, b.tag) : b.action === 'commit' ? inst.buildCommit(who)
        : b.action === 'override' ? inst.buildOverride(who, b) : b.action === 'finish' ? inst.buildFinish(who, b.name) : b.action === 'view' ? inst.buildView(who) : err(400, 'action: start | select | commit | override | finish | view');
      return send(res, 200, r);
    }
    if (route('POST', ['display'])) { if (who !== ROOT) err(403, 'only the root sets the output end'); const b = await json(req); if (b.autoFlip != null) inst.settings.autoFlip = !!b.autoFlip; inst.saveSettings(); feed.emit('settings', {}); return send(res, 200, { autoFlip: inst.settings.autoFlip }); }
    // flip: the output end refreshes its whole screen (only the root's screen is linked to it)
    if (route('POST', ['flip'])) {
      if (who !== ROOT) err(403, 'only the root instance flips the output end', 'root');
      const b = await json(req);
      if (b.canvas) { needCanvas(b.canvas); inst.settings.rootCanvas = b.canvas; inst.saveSettings(); }
      const c = needCanvas(inst.settings.rootCanvas);
      feed.emit('flip', { canvas: c.id, rev: c.rev, viewport: b.viewport || null });
      return send(res, 200, { canvas: c.id, rev: c.rev });
    }

    /* canvases */
    if (route('GET', ['canvases'])) return send(res, 200, { canvases: Array.from(store.canvases.values()).filter(c => inst.can(who, 'sync/read', c.id)).map(canvasInfo), rootCanvas: inst.settings.rootCanvas });
    if (route('POST', ['canvases'])) {
      inst.need_(who, 'sys/canvas'); const b = await json(req);
      if (b.bg != null && (b.kind !== 'advas' || !H.COLOR_RE.test(String(b.bg)))) err(400, 'a background colour is for advas canvases only, as an HTML colour', 'bg');
      const c = newCanvas({ name: b.name || Names.canvasName(), w: Math.max(1, b.w | 0 || 1280), h: Math.max(1, b.h | 0 || 800), kind: b.kind, bg: b.bg || null, segObj: b.segObj ? { limit: Math.max(0, +b.segObj.limit || 0) } : null });
      feed.emit('canvases', {});
      return send(res, 200, canvasInfo(c));
    }
    if (route('POST', ['canvases', 'import'])) { // a .skbd / .sbml canvas (the pad decodes it): a new canvas with its timeline
      inst.need_(who, 'sys/canvas'); const b = await json(req), d = b.doc || err(400, 'doc');
      for (const [id, text] of Object.entries(d.sources || {})) { if (!SAFE_ID.test(id)) continue; if (id[0] === 'n') store.sources.addText(text); else { store.sources.putText(id, text); store.sources.onAdd(id, text); } }
      const id = 'c' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
      const c = H.Canvas.fromJSON(Object.assign({}, d.canvas, { id, name: String(d.canvas && d.canvas.name || 'imported').slice(0, 80), status: 0, rev: 0 }), store.sources);
      try { c.stateAt(c.length); } catch (e) { err(400, 'the imported timeline does not apply: ' + e.message); }
      c.gen = 1; store.canvases.set(id, c); store.saveCanvas(c); store.writeTemp(c, H.snapshot(c));
      feed.emit('canvases', {}); return send(res, 200, canvasInfo(c));
    }
    if (route('POST', ['sources'])) {
      const b = await json(req), out = {};
      for (const id of (b.ids || []).slice(0, 2000)) { if (!SAFE_ID.test(id)) continue; const t = store.sources.textOf(id); if (t) out[id] = t; }
      return send(res, 200, { sources: out });
    }
    if (P[0] === 'canvases' && P[1]) {
      const c = needCanvas(P[1]), sub = P[2] || '';
      if (M === 'GET' && !sub) { inst.need_(who, 'sync/read', c.id); return send(res, 200, Object.assign(c.toJSON(), { info: canvasInfo(c) })); }
      if (M === 'DELETE' && !sub) {
        inst.need_(who, 'sys/destructive', c.id);
        if (store.canvases.size <= 1) err(400, 'the last canvas stays');
        finalizer.flush(c.id); store.deleteCanvas(c.id); queues.delete(c.id);
        if (inst.settings.rootCanvas === c.id) { inst.settings.rootCanvas = store.canvases.keys().next().value; inst.saveSettings(); }
        feed.emit('canvases', {}); return send(res, 200, { ok: true });
      }
      if (M === 'POST' && sub === 'rename') { inst.need_(who, 'sys/canvas', c.id); const b = await json(req); c.name = String(b.name || '').slice(0, 80) || c.name; store.writeRef(c); feed.emit('canvases', {}); return send(res, 200, canvasInfo(c)); }
      if (M === 'POST' && sub === 'bg') { // advas only: the background colour (an HTML colour); other canvases stay white
        inst.need_(who, 'sys/canvas', c.id); const b = await json(req);
        if (c.kind !== 'advas') err(400, 'only advas canvases have a background colour; the others are white', 'bg');
        const v = String(b.bg || '').trim();
        if (v && !H.COLOR_RE.test(v)) err(400, 'not an HTML colour', 'bg');
        c.bg = v || null; store.writeRef(c); feed.emit('canvases', {});
        return send(res, 200, canvasInfo(c));
      }
      if (M === 'POST' && sub === 'approve') {
        inst.need_(who, 'sync/write', c.id); const b = await json(req);
        if (+b.rev !== c.rev) err(409, 'not up to date: flip to fetch the latest changes first', 'stale');
        const a = queue(c.id).issue(who, c.rev);
        return send(res, 200, { approval: a.id, position: queue(c.id).position(a.id) });
      }
      if (M === 'POST' && sub === 'release') { const b = await json(req); queue(c.id).release(String(b.approval || '')); return send(res, 200, { ok: true }); }
      if (M === 'POST' && sub === 'commit') { inst.need_(who, 'sync/write', c.id); const b = await json(req); return send(res, 200, commit(who, c, b)); }
      if (M === 'POST' && sub === 'migrate') {
        inst.need_(who, 'sys/canvas', c.id);
        finalizer.flush(c.id);
        const id = 'c' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
        const b = await json(req);
        const nc = c.migrate({ id, name: String(b.name || c.name + ' (cont.)').slice(0, 80), kind: b.kind === 'advas' ? 'advas' : c.kind });
        nc.gen = 1; store.canvases.set(id, nc); store.saveCanvas(nc); store.writeTemp(nc, H.snapshot(nc));
        feed.emit('canvases', {});
        return send(res, 200, canvasInfo(nc));
      }
      if (M === 'POST' && sub === 'gc') { inst.need_(who, 'sys/segment', c.id); finalizer.flushAll(); return send(res, 200, { removed: store.gc() }); }
      if (sub === 'cached' || sub === 'vobj') { // cached segObj files (data/vobj/, also at the old /vobj address)
        const dir = store.p('vobj', c.id);
        if (M === 'GET' && !P[3]) { inst.need_(who, 'sync/read', c.id); return send(res, 200, { files: readJSON(path.join(dir, 'index.json'), []) }); }
        if (M === 'GET' && P[3]) {
          inst.need_(who, 'sync/read', c.id);
          const list = readJSON(path.join(dir, 'index.json'), []), f = list.find(x => x.id === P[3]) || err(404, 'no such file');
          return send(res, 200, fs.readFileSync(path.join(dir, f.id)), { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}` });
        }
        if (M === 'POST') { // upload (or replace with ?id=): a cached segObj's file, no versioning
          inst.need_(who, 'sync/write', c.id);
          if (!c.segObj) err(400, 'segObj is not enabled on this canvas', 'segobj');
          const buf = await readBody(req), list = readJSON(path.join(dir, 'index.json'), []);
          const id = q.id && SAFE_ID.test(q.id) ? q.id : 'v' + crypto.randomBytes(8).toString('hex');
          fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, id), buf);
          const rec = { id, name: String(q.name || id).slice(0, 120), mime: String(q.mime || 'application/octet-stream').slice(0, 100), size: buf.length, at: Date.now() };
          writeJSON(path.join(dir, 'index.json'), list.filter(x => x.id !== id).concat([rec]));
          return send(res, 200, rec);
        }
      }
    }

    /* snippets */
    if (route('GET', ['snippets'])) return send(res, 200, { stores: snippetList(who) });
    if (route('GET', ['snippets', '*', '*'])) {
      if (!snippetStores(who).includes(P[1])) err(403, 'that snippet store is not yours to read');
      return send(res, 200, readJSON(snipFile(P[1], P[2]), null) || err(404, 'no such snippet'));
    }
    if (route('POST', ['snippets'])) {
      const b = await json(req), s = String(b.store || (inst.settings.session ? who : '_public'));
      if (!canWriteStore(who, s)) err(403, 'not your snippet store');
      if (!SNIP_NAME.test(b.name || '')) err(400, 'snippet name');
      const src = C.decodeSource(String(b.src || ''));
      writeJSON(snipFile(s, b.name), { name: b.name, src: String(b.src), w: src.w || b.w, h: src.h || b.h, comment: String(b.comment || '').slice(0, 500), by: who, at: Date.now() });
      return send(res, 200, { ok: true, store: s });
    }
    if (route('DELETE', ['snippets', '*', '*'])) { if (!canWriteStore(who, P[1])) err(403, 'not your snippet store'); fs.rmSync(snipFile(P[1], P[2]), { force: true }); return send(res, 200, { ok: true }); }
    if (route('POST', ['snippets', '*', '*', 'publish'])) {
      if (!snippetStores(who).includes(P[1])) err(403, 'not readable');
      const b = await json(req), s = readJSON(snipFile(P[1], P[2]), null) || err(404, 'no such snippet');
      writeJSON(snipFile('_public', s.name), Object.assign({}, s, { comment: String(b.comment || s.comment || '').slice(0, 500), by: who, publishedFrom: P[1], at: Date.now() }));
      return send(res, 200, { ok: true });
    }

    /* custom sboard colour theme presets */
    if (route('GET', ['themes'])) return send(res, 200, { themes: readJSON(themesFile, []) });
    if (route('POST', ['themes'])) {
      const b = await json(req), list = readJSON(themesFile, []);
      if (!/^[^<>]{1,40}$/.test(b.name || '')) err(400, 'theme name');
      const t = { name: b.name, mood: String(b.mood || 'clean'), accent: String(b.accent || ''), alter: String(b.alter || 'flat'), secondary: String(b.secondary || ''), point: String(b.point || ''), by: who };
      writeJSON(themesFile, list.filter(x => x.name !== t.name).concat([t])); return send(res, 200, t);
    }
    if (route('DELETE', ['themes', '*'])) { writeJSON(themesFile, readJSON(themesFile, []).filter(x => x.name !== P[1])); return send(res, 200, { ok: true }); }

    err(404, 'no such API');
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const isApi = url.pathname.startsWith('/api/');
    try {
      const cl = req._client = security.client(req);
      // proxies: only the allowed ones (else the address could be anyone's)
      if (cl.refused) err(403, 'connections through this proxy are not allowed (the root instance or SB_TRUSTED_PROXIES allows proxies)', 'untrusted-proxy');
      // the drop list: read for every client without a valid session id (this machine's own loopback is exempt)
      if (!cl.loopback && !inst.anySession(cookies(req))) {
        const until = security.bannedUntil(cl.ip);
        if (until) err(403, 'this address is dropped after too many failed logins', 'banned', { until, retryAfter: Math.ceil((until - Date.now()) / 1000) });
      }
      if (isApi) return await api(req, res, url);
      // the local CA's certificate (public): devices install it once and trust this server's HTTPS
      if (url.pathname === '/ca.crt' && o.tls && o.tls.ca) return send(res, 200, require('./server/x509.js').caDer(o.tls.ca), { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="sboard-ca.crt"' });
      if (req.method !== 'GET' && req.method !== 'HEAD') err(405, 'method not allowed');
      const parts = url.pathname.split('/').filter(Boolean);
      if (!parts.length || (parts.length === 1 && parts[0] === 'display')) return page(res);
      if (parts.length === 1 && parts[0] === 'inst') { // a new instance, then there (where gas2 asks the root for its password)
        if (!rootSession(req)) return send(res, 403, deniedPage('새 인스턴스는 루트 인스턴스에 로그인한 브라우저에서만 만들 수 있습니다.'), { 'Content-Type': 'text/html; charset=utf-8' });
        const i = inst.create({});
        feed.emit('instances', {});
        res.writeHead(302, { Location: '/' + i.id }); return res.end();
      }
      if (parts[0] === 'favicon.ico') { res.writeHead(204); return res.end(); }
      if (Names.INSTANCE_RE.test(parts[0])) {
        if (parts.length === 1) return page(res); // unknown ids too: the greeter says so
        if (parts.length === 2 && parts[1] === 'term') {
          if (!inst.get(parts[0])) return send(res, 404, 'no such instance');
          return page(res); // the greeter asks for the password (a GET never terminates anything)
        }
      }
      err(404, 'not found');
    } catch (e) {
      if (e instanceof HttpError && !isApi && (e.code === 'banned' || e.code === 'untrusted-proxy'))
        return send(res, e.status, deniedPage(e.code === 'banned' ? `로그인에 너무 많이 실패해 이 주소는 ${new Date(e.extra.until).toLocaleString('ko-KR')}까지 차단됐습니다.` : '허용되지 않은 프록시를 거친 연결입니다. 루트 인스턴스의 보안 설정이나 SB_TRUSTED_PROXIES에서 프록시를 허용하세요.'), { 'Content-Type': 'text/html; charset=utf-8' });
      if (e instanceof HttpError) return send(res, e.status, Object.assign({ error: e.message, code: e.code }, e.extra));
      if (e instanceof H.SBError) return send(res, 400, { error: e.message, code: e.code });
      console.error(e);
      return send(res, 500, { error: 'internal error' });
    }
  }

  const server = o.tls ? https.createServer({ key: o.tls.key, cert: o.tls.cert }, (req, res) => { handle(req, res); }) : http.createServer((req, res) => { handle(req, res); });
  server.on('close', () => { finalizer.flushAll(); feed.release(); pirlma.close(); });
  return { server, store, inst, feed, queue, finalizer, security, pirlma, close: () => new Promise(r => { finalizer.flushAll(); store.deriver.close(); feed.release(); pirlma.close(); server.close(() => r()); server.closeAllConnections && server.closeAllConnections(); }) };
}

/* ---------------- start-up (the server's own console) ---------------- */
/** a line typed on the console without showing it (a pipe is read as it is) */
function askHidden(prompt) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    process.stderr.write(prompt);
    if (!input.isTTY) { // not a terminal: the first line of the pipe
      let buf = '';
      const onData = d => { buf += d; const k = buf.indexOf('\n'); if (k >= 0) { done(); resolve(buf.slice(0, k).replace(/\r$/, '')); } };
      const onEnd = () => { done(); buf ? resolve(buf.replace(/\r?\n$/, '')) : reject(new Error('no password on stdin')); };
      const done = () => { input.off('data', onData); input.off('end', onEnd); input.pause(); process.stderr.write("\n"); };
      input.setEncoding('utf8'); input.on('data', onData); input.on('end', onEnd); input.resume();
      return;
    }
    let pw = '';
    input.setRawMode(true); input.setEncoding('utf8'); input.resume();
    const onData = s => {
      for (const ch of s) {
        if (ch === '\r' || ch === '\n') { finish(); return resolve(pw); }
        if (ch === '\u0003') { finish(); return reject(new Error('cancelled')); } // Ctrl+C
        if (ch === '\u007f' || ch === '\b') pw = pw.slice(0, -1); // nothing is echoed, not even stars
        else if (ch >= ' ') pw += ch;
      }
    };
    const finish = () => { input.off('data', onData); input.setRawMode(false); input.pause(); process.stderr.write("\n"); };
    input.on('data', onData);
  });
}
async function askNewPassword(what) {
  const { MIN_PASSWORD } = require('./server/instances.js');
  for (;;) {
    const a = await askHidden(`${what} (${MIN_PASSWORD}+ characters, not shown): `);
    if (a.length < MIN_PASSWORD) { console.log(`at least ${MIN_PASSWORD} characters`); if (!process.stdin.isTTY) throw new Error('password too short'); continue; }
    if (!process.stdin.isTTY) return a;
    const b = await askHidden('once more: ');
    if (a === b) return a;
    console.log('the two did not match');
  }
}
/** the root instance's first password: ./passwordinit (salt, scrypt hash) where the server runs, else the console */
async function rootFirstPassword(app) {
  if (app.inst.rootReady()) return;
  const f = path.join(process.cwd(), 'passwordinit');
  if (fs.existsSync(f)) {
    const [salt, hash] = fs.readFileSync(f, 'utf8').split(/\r?\n/).map(x => x.trim());
    app.inst.setPasswordHash(ROOT, salt || '', hash || '');
    console.log(`the root password was set from ${f} (you can delete the file now)`);
    return;
  }
  console.log('the root instance has no password yet, and there is no passwordinit file here.');
  const pw = await askNewPassword('root password');
  await app.inst.setPassword(ROOT, pw);
  console.log('the root password is set.');
}
/** the TLS key and certificate: SB_TLS_KEY / SB_TLS_CERT, else the server's own local CA (data/tls/, made with node,
    no openssl): a CA certificate to install once per device, and a server certificate it issues for every name and
    address the server answers on (made again when those change) */
function tlsFiles(dataDir) {
  if (process.env.SB_TLS_KEY || process.env.SB_TLS_CERT) {
    if (!process.env.SB_TLS_KEY || !process.env.SB_TLS_CERT) throw new Error('give both SB_TLS_KEY and SB_TLS_CERT');
    return { key: fs.readFileSync(process.env.SB_TLS_KEY), cert: fs.readFileSync(process.env.SB_TLS_CERT), ca: process.env.SB_TLS_CA ? fs.readFileSync(process.env.SB_TLS_CA) : null };
  }
  const X = require('./server/x509.js');
  const hosts = X.serverHosts(String(process.env.SB_TLS_HOSTS || '').split(',').map(x => x.trim()).filter(Boolean));
  const t = X.ensureLocalCA(path.join(dataDir, 'tls'), hosts);
  if (t.made.includes('ca')) console.log(`made the sboard local CA: ${t.files.ca}\n  install it once on each device (or open /ca.crt there) and browsers trust this server. On this computer: node server.js --install-ca`);
  if (t.made.includes('cert')) console.log(`made the server certificate for: ${hosts.join(', ')}`);
  return { key: t.key, cert: t.cert, ca: t.ca, caFile: t.files.ca };
}
/** installs the local CA into this computer's trust store (the user's own store; the system may ask to confirm) */
function installCA(dataDir) {
  const { execFileSync } = require('child_process');
  const t = tlsFiles(dataDir);
  if (!t.caFile) throw new Error('SB_TLS_CERT is set: install that certificate\'s CA yourself (e.g. mkcert -install)');
  const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });
  if (process.platform === 'win32') run('certutil', ['-user', '-addstore', 'Root', t.caFile]); // Windows asks to confirm
  else if (process.platform === 'darwin') run('security', ['add-trusted-cert', '-r', 'trustRoot', '-k', path.join(require('os').homedir(), 'Library/Keychains/login.keychain-db'), t.caFile]);
  else { console.log(`add ${t.caFile} to this system's trusted certificates (e.g. copy it to /usr/local/share/ca-certificates/sboard.crt and run update-ca-certificates)`); return; }
  console.log(`installed ${t.caFile}. Firefox keeps its own list: Settings > Privacy & Security > Certificates > View Certificates > Authorities > Import (tick "identify websites").`);
}

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--install-ca')) return installCA(path.resolve(process.env.SB_DATA || path.join(__dirname, 'data')));
    if (process.argv.includes('--hash-password')) { // makes a passwordinit file's two lines
      const { hashPasswordAsync } = require('./server/instances.js');
      const h = await hashPasswordAsync(await askNewPassword('password'));
      process.stdout.write(`${h.salt}\n${h.hash}\n`);
      return;
    }
    const dataDir = path.resolve(process.env.SB_DATA || path.join(__dirname, 'data'));
    const plain = process.env.SB_HTTP === '1';
    const tls = plain ? null : tlsFiles(dataDir);
    const app = createApp({ dataDir, tls, trustedProxies: String(process.env.SB_TRUSTED_PROXIES || '').split(',').map(x => x.trim()).filter(Boolean), sessionMs: +process.env.SB_SESSION_HOURS > 0 ? +process.env.SB_SESSION_HOURS * 3600e3 : undefined });
    await rootFirstPassword(app);
    const port = +process.env.PORT || 8080, host = process.env.SB_HOST || '0.0.0.0';
    app.server.listen(port, host, () => {
      console.log(`sboard output end: ${plain ? 'http' : 'https'}://${host === '0.0.0.0' ? 'localhost' : host}:${port}/  (display: /display, data: ${app.store.dir})`);
      if (plain) console.log('SB_HTTP=1: plain HTTP. Use it only behind a proxy that does TLS (and allow that proxy: SB_TRUSTED_PROXIES).');
      else if (tls.ca) {
        const fp = new (require('crypto').X509Certificate)(tls.ca).fingerprint256;
        console.log(`devices that warn about the certificate: install the CA once (open /ca.crt on the device, or ${tls.caFile || 'SB_TLS_CA'})\n  its SHA-256 fingerprint (check it on the device's install screen): ${fp}`);
      }
    });
    const stop = () => { app.finalizer.flushAll(); process.exit(0); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  })().catch(e => { console.error(e.message); process.exit(1); });
}

module.exports = { createApp };
