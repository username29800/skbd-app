'use strict';
const { test, run, assert } = require('./_lib.js');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { createApp } = require('../server.js');
const R = require('../shared/raster.js'), C = require('../shared/codec.js');

async function boot(o) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-'));
  const html = path.join(dir, 'index.html'); fs.writeFileSync(html, '<!doctype html><title>pad</title>');
  const app = createApp(Object.assign({ dataDir: path.join(dir, 'data'), htmlFile: html, finalDelay: 50, pollWait: 200 }, o && o.noRoot ? {} : { rootPassword: 'rootpw' }, o));
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const jar = {}; // a browser's cookies (one per instance it signed in to), sent with every call (o2.bare: none)
  async function call(method, p, body, o2) {
    o2 = o2 || {};
    const headers = { 'x-sb-instance': o2.inst || 'root' };
    const ck = Object.entries(jar).filter(([, v]) => v).map(([k, v]) => k + '=' + v).join('; ');
    if (ck && !o2.bare) headers.cookie = ck;
    Object.assign(headers, o2.headers || {});
    let data;
    if (body !== undefined) { data = Buffer.from(JSON.stringify(body)); headers['content-type'] = 'application/json'; if (o2.gzip) { data = zlib.gzipSync(data); headers['content-encoding'] = 'gzip'; } }
    const r = await fetch(base + p, { method, headers, body: data, redirect: 'manual' });
    const sc = r.headers.get('set-cookie'); if (sc && !o2.bare) { const [k, v] = sc.split(';')[0].split('='); jar[k] = v; }
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { j = t; }
    return { status: r.status, body: j, headers: r.headers };
  }
  /** an instance with a password, signed in in this browser */
  async function enter(id, pw) { await app.inst.setPassword(id, pw || 'pw-' + id); assert.strictEqual((await call('POST', '/api/login', { inst: id, password: pw || 'pw-' + id })).status, 200); }
  if (!(o && o.noRoot)) assert.strictEqual((await call('POST', '/api/login', { inst: 'root', password: 'rootpw' })).status, 200);
  return { app, base, call, dir, jar, enter };
}
const ink = (x, y) => { const s = R.strokeRaster([[[x, y], [x + 20, y + 5]]], 3, 0, [0, 0, 0, 255]); return `${s.x},${s.y},${s.r.w},${s.r.h},${C.encodeSource(s.r)}`; };

test('commit protocol: approval, head, stale, final apply', async () => {
  const { app, call } = await boot();
  try {
    const h = await call('GET', '/api/hello');
    const cid = h.body.rootCanvas; let rev = h.body.canvases[0].rev;
    const a = await call('POST', `/api/canvases/${cid}/approve`, { rev });
    assert.strictEqual(a.status, 200); assert.ok(/^[0-9a-z]+-[\w-]+$/.test(a.body.approval));
    const bad = await call('POST', `/api/canvases/${cid}/commit`, { approval: 'nope', ops: [] });
    assert.strictEqual(bad.status, 409);
    const ok = await call('POST', `/api/canvases/${cid}/commit`, { approval: a.body.approval, ops: ['s1+NEW:' + ink(10, 10)] }, { gzip: true });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body)); assert.strictEqual(ok.body.rev, rev + 1);
    assert.ok(/^0:0 = s1\+NEW:/.test(ok.body.lines[0]));
    const st = await call('POST', `/api/canvases/${cid}/approve`, { rev });
    assert.strictEqual(st.status, 409); assert.strictEqual(st.body.code, 'stale');
    await new Promise(r => setTimeout(r, 120)); // final apply after the quiet period
    const ref = JSON.parse(fs.readFileSync(path.join(app.store.dir, 'canvases', cid, 'ref.json')));
    assert.strictEqual(ref.rev, rev + 1);
    const doc = await call('GET', `/api/canvases/${cid}`);
    assert.strictEqual(doc.body.history.length, 1);
    const src = doc.body.base && doc.body.history[0].split('src:')[1];
    const s = await call('POST', '/api/sources', { ids: [src] });
    assert.ok(s.body.sources[src].startsWith('r:'));
  } finally { await app.close(); }
});

test('two approvals queue up; the second waits for the first', async () => {
  const { app, call, enter } = await boot();
  try {
    const h = await call('GET', '/api/hello'); const cid = h.body.rootCanvas;
    const i = await call('GET', '/inst'); const other = i.headers.get('location').slice(1); await enter(other);
    const a1 = await call('POST', `/api/canvases/${cid}/approve`, { rev: 0 });
    const a2 = await call('POST', `/api/canvases/${cid}/approve`, { rev: 0 }, { inst: other });
    const early = await call('POST', `/api/canvases/${cid}/commit`, { approval: a2.body.approval, ops: [] }, { inst: other });
    assert.strictEqual(early.body.code, 'queued');
    const c1 = await call('POST', `/api/canvases/${cid}/commit`, { approval: a1.body.approval, ops: ['x+NEW:' + ink(5, 5)] });
    assert.strictEqual(c1.status, 200);
    const late = await call('POST', `/api/canvases/${cid}/commit`, { approval: a2.body.approval, ops: [] }, { inst: other });
    assert.strictEqual(late.body.code, 'stale'); // head now, but the canvas moved on
  } finally { await app.close(); }
});

test('approval times out after the timeout', async () => {
  const { app, call } = await boot({ approvalTimeout: 30 });
  try {
    const h = await call('GET', '/api/hello'); const cid = h.body.rootCanvas;
    const a = await call('POST', `/api/canvases/${cid}/approve`, { rev: 0 });
    await new Promise(r => setTimeout(r, 60));
    const c = await call('POST', `/api/canvases/${cid}/commit`, { approval: a.body.approval, ops: [] });
    assert.strictEqual(c.body.code, 'approval');
  } finally { await app.close(); }
});

test('instances: /inst needs the root session, every instance a password, capabilities, /term', async () => {
  const { app, call } = await boot();
  try {
    assert.strictEqual((await call('GET', '/inst', undefined, { bare: true })).status, 403, 'no root session: no new instance');
    const r = await call('GET', '/inst'); assert.strictEqual(r.status, 302);
    const id = r.headers.get('location').slice(1); assert.ok(/^[a-z]+\d{4}$/.test(id));
    // no password yet: closed to everyone but the root session, which sets it (gas2)
    assert.strictEqual((await call('GET', '/api/hello', undefined, { inst: id, bare: true })).body.code, 'no-password');
    assert.strictEqual((await call('GET', '/api/canvases', undefined, { inst: id })).status, 401, 'no session without a password');
    const h0 = await call('GET', '/api/hello', undefined, { inst: id }); assert.strictEqual(h0.body.needsPassword, true);
    assert.strictEqual((await call('POST', `/api/instances/${id}/initpw`, { password: 'pw1a' }, { bare: true })).body.code, 'root-session');
    const set = await call('POST', `/api/instances/${id}/initpw`, { password: 'pw1a' });
    assert.strictEqual(set.status, 200);
    assert.ok(/^sb_[a-z]+\d{4}=[^;]+; .*Max-Age=43200/.test(set.headers.get('set-cookie') || ''), 'and signed in, with an expiring session');
    assert.strictEqual((await call('POST', `/api/instances/${id}/initpw`, { password: 'pw2a' })).status, 409, 'only the first one');
    assert.strictEqual((await call('GET', '/api/canvases', undefined, { inst: id })).status, 200);
    assert.strictEqual((await call('POST', `/api/instances/${id}`, { password: '', oldPassword: 'pw1a' }, { inst: id })).body.code, 'password-required', 'never removed');
    assert.strictEqual((await call('POST', `/api/instances/${id}`, { password: 'pw1a', oldPassword: 'pw1a' }, { inst: id })).status, 200, 'changed: stays signed in');
    assert.strictEqual((await call('GET', '/api/canvases', undefined, { inst: id })).status, 200);
    await call('POST', '/api/logout', { inst: id }, { inst: id }); // a browser without that sign-in
    const cred = JSON.parse(fs.readFileSync(path.join(app.store.dir, 'cred', id + '.json')));
    assert.ok(cred.salt && cred.hash && !JSON.stringify(cred).includes('pw1a'));
    let clock = Date.now(); app.inst.gate.now = () => clock; clock += 60e3; // later: a new login window (2 tries each)
    assert.strictEqual((await call('GET', '/api/canvases', undefined, { inst: id })).status, 401);
    assert.strictEqual((await call('POST', '/api/login', { inst: id, password: 'no' })).status, 403);
    assert.strictEqual((await call('POST', '/api/login', { inst: id, password: 'pw1a' }, { inst: id })).status, 200);
    clock += 60e3;
    assert.strictEqual((await call('GET', '/api/canvases', undefined, { inst: id })).status, 200);
    await call('POST', `/api/instances/${id}`, { caps: ['sync/read'] });
    const h = await call('GET', '/api/hello', undefined, { inst: id });
    const ap = await call('POST', `/api/canvases/${h.body.rootCanvas}/approve`, { rev: 0 }, { inst: id });
    assert.strictEqual(ap.body.code, 'capability');
    assert.strictEqual((await call('GET', `/${id}/term`)).status, 200, 'a GET only shows gas2');
    assert.ok(app.inst.get(id), 'and terminates nothing');
    assert.strictEqual((await call('POST', `/api/instances/${id}/term`, { password: 'x' })).status, 403);
    assert.strictEqual((await call('POST', `/api/instances/${id}/term`, { password: 'pw1a' })).status, 200);
    assert.ok(!app.inst.get(id));
  } finally { await app.close(); }
});

test('session mode: role build masking, hierarchy, snippet stores', async () => {
  const { app, call, enter } = await boot();
  try {
    await call('POST', '/api/session', { on: true });
    const p = (await call('POST', '/api/instances', {})).body.id; await enter(p);
    await call('POST', `/api/instances/${p}`, { role: 'editor' });
    assert.deepStrictEqual((await call('GET', '/api/hello', undefined, { inst: p })).body.instance.caps.sort(), ['sync/read', 'sync/write', 'sys/segment']);
    // p builds a role from manager (more than p has): masked down to p's own capabilities
    await call('POST', '/api/roles/build', { action: 'start' }, { inst: p });
    await call('POST', '/api/roles/build', { action: 'select', tag: 'manager' }, { inst: p });
    await call('POST', '/api/roles/build', { action: 'commit' }, { inst: p });
    const fin = await call('POST', '/api/roles/build', { action: 'finish', name: 'helper' }, { inst: p });
    assert.deepStrictEqual(fin.body.caps.sort(), ['sync/read', 'sync/write', 'sys/segment']);
    assert.ok(fs.existsSync(path.join(app.store.dir, 'cred', 'role', 'presets', p + '_helper.json')));
    // p cannot create children without sys/destructive; root makes one and puts it under p
    assert.strictEqual((await call('POST', '/api/instances', {}, { inst: p })).status, 403);
    const ch = (await call('POST', '/api/instances', {})).body.id; await enter(ch);
    await call('POST', `/api/instances/${ch}`, { parent: p });
    assert.strictEqual((await call('POST', `/api/instances/${ch}`, { role: p + '_helper' }, { inst: p })).status, 200);
    const other = (await call('POST', '/api/instances', {})).body.id; await enter(other);
    assert.strictEqual((await call('POST', `/api/instances/${other}`, { role: 'viewer' }, { inst: p })).status, 403);
    // snippet stores: p reads its child's store
    const r = R.filled(2, 2, [1, 2, 3, 255]);
    assert.strictEqual((await call('POST', '/api/snippets', { name: 'dot', src: C.encodeSource(r) }, { inst: ch })).status, 200);
    const list = (await call('GET', '/api/snippets', undefined, { inst: p })).body.stores.map(s => s.store);
    assert.ok(list.includes(ch));
    assert.strictEqual((await call('GET', `/api/snippets/${ch}/dot`, undefined, { inst: other })).status, 403);
    assert.strictEqual((await call('POST', `/api/snippets/${ch}/dot/publish`, { comment: 'hi' }, { inst: p })).status, 200);
    assert.strictEqual((await call('GET', '/api/snippets/_public/dot', undefined, { inst: other })).status, 200);
  } finally { await app.close(); }
});

test('advas background colour: set, changed, refused on other canvases', async () => {
  const { app, call } = await boot();
  try {
    assert.strictEqual((await call('POST', '/api/canvases', { kind: 'canvas', bg: '#000000' })).body.code, 'bg');
    const a = (await call('POST', '/api/canvases', { kind: 'advas', bg: '#223344' })).body;
    assert.strictEqual(a.bg, '#223344');
    assert.strictEqual((await call('POST', `/api/canvases/${a.id}/bg`, { bg: 'lavender' })).body.bg, 'lavender');
    assert.strictEqual((await call('POST', `/api/canvases/${a.id}/bg`, { bg: 'url(evil)' })).status, 400);
    const plain = (await call('GET', '/api/hello')).body.rootCanvas;
    assert.strictEqual((await call('POST', `/api/canvases/${plain}/bg`, { bg: '#000' })).body.code, 'bg');
    assert.strictEqual(app.store.loadCanvas(a.id).background(), 'lavender'); // kept on disk
  } finally { await app.close(); }
});

test('flip event reaches the long poll', async () => {
  const { app, call } = await boot();
  try {
    const first = await call('GET', '/api/events');
    const p = call('GET', `/api/events?after=${first.body.seq}&epoch=${first.body.epoch}&wait=1`);
    await new Promise(r => setTimeout(r, 20));
    await call('POST', '/api/flip', {});
    const got = await p;
    assert.strictEqual(got.body.events[0].type, 'flip');
  } finally { await app.close(); }
});

test('gas2 login limit: 10 s windows from the first contact, 2 tries each; tries over it shut the next windows', async () => {
  const { LoginGate } = require('../server/instances.js');
  let t = 1000; const g = new LoginGate(() => t);
  const tryAt = () => { try { g.check('mango1234', '1.2.3.4'); return 'ok'; } catch (e) { return e.status + ':' + e.extra.retryAfter; } };
  g.touch('mango1234', '1.2.3.4'); // the greeter opened at t = 1 s
  t += 1000; assert.strictEqual(tryAt(), 'ok'); assert.strictEqual(tryAt(), 'ok');
  assert.strictEqual(tryAt(), '429:19', 'the third try in the window: refused, the rest of this window and the next shut (until 21 s)');
  t += 9500; assert.strictEqual(tryAt(), '429:20', 'trying while shut shuts one more window (until 31 s)');
  t += 20000; assert.strictEqual(tryAt(), 'ok', 'after the shut windows: tries again');
  assert.strictEqual(tryAt(), 'ok');
  g.check('mango1234', '5.6.7.8'); // another client has its own windows: the owner is never locked out by someone else
  // and the instance's own cap over every client: many addresses at once get no more than 10 tries per 10 s
  const { GATE_INST_CAP, GATE_WINDOW } = require('../server/instances.js');
  t = 100000; const many = []; for (let k = 0; k < GATE_INST_CAP + 2; k++) { try { g.check('lime5678', '10.0.0.' + k); many.push('ok'); } catch (e) { many.push(e.status); } }
  assert.deepStrictEqual(many, Array(GATE_INST_CAP).fill('ok').concat([429, 429]));
  t += GATE_WINDOW; g.check('lime5678', '10.0.1.1'); // the next stretch takes tries again
});

test('no root password yet (set on the console): nothing answers but hello', async () => {
  const { app, call } = await boot({ noRoot: true });
  try {
    const h = await call('GET', '/api/hello'); assert.strictEqual(h.body.rootReady, false);
    assert.strictEqual((await call('GET', '/api/canvases')).body.code, 'root-setup');
    assert.strictEqual((await call('POST', '/api/login', { inst: 'root', password: 'x' })).body.code, 'root-setup');
    assert.strictEqual((await call('POST', '/api/setup', { password: 'stolen1' })).body.code, 'root-setup', 'no setup over the network');
    assert.strictEqual((await call('GET', '/inst')).status, 403);
    // passwordinit: a salt and its scrypt hash
    const { hashPassword } = require('../server/instances.js'), hp = hashPassword('fromfile1');
    app.inst.setPasswordHash('root', hp.salt, hp.hash);
    assert.strictEqual((await call('POST', '/api/login', { inst: 'root', password: 'fromfile1' })).status, 200);
    assert.throws(() => app.inst.setPasswordHash('root', 'salt', 'nothex'), e => e.code === 'passwordinit');
  } finally { await app.close(); }
});

test('gas2 login limit over HTTP; small login bodies; greeting; sessions expire', async () => {
  const { app, call } = await boot();
  try {
    let clock = Date.now() + 60e3; app.inst.gate.now = () => clock; // a fresh login window
    const codes = [];
    for (let k = 0; k < 3; k++) { const r = await call('POST', '/api/login', { inst: 'root', password: 'nope' }, { bare: true }); codes.push(r.status + (r.body.retryAfter ? ':' + r.body.retryAfter : '')); }
    assert.deepStrictEqual(codes.slice(0, 2), ['403', '403']); assert.ok(/^429:\d+$/.test(codes[2]), codes[2]);
    assert.strictEqual((await call('POST', '/api/login', { inst: 'root', password: 'x'.repeat(20000) }, { bare: true })).status, 413);
    await call('POST', '/api/instances/root', { greeting: '  어서 오세요  ' });
    assert.strictEqual(app.inst.public('root').greeting, '어서 오세요');
    // the session id expires (12 h by default)
    assert.strictEqual((await call('GET', '/api/canvases')).status, 200);
    const real = app.inst.now; app.inst.now = () => real() + 12 * 3600e3 + 1;
    try { assert.strictEqual((await call('GET', '/api/canvases')).status, 401, 'expired'); } finally { app.inst.now = real; }
    assert.strictEqual((await call('GET', '/api/canvases')).status, 401, 'and gone');
  } finally { await app.close(); }
});

test('proxies: only allowed ones; the client address is the last one the allowed proxy was handed', async () => {
  const { app, call } = await boot();
  try {
    const xff = v => ({ headers: { 'x-forwarded-for': v }, bare: true });
    assert.strictEqual((await call('GET', '/api/hello', undefined, xff('203.0.113.9'))).body.code, 'untrusted-proxy', 'a proxy (or a tunnel on this machine) not allowed');
    const pg = await call('GET', '/', undefined, xff('203.0.113.9')); assert.strictEqual(pg.status, 403); assert.ok(/프록시/.test(pg.body));
    // the root allows 127.0.0.1 (here: the test's own connection) as a proxy
    assert.strictEqual((await call('POST', '/api/security', { action: 'addProxy', ip: '127.0.0.1' })).status, 200);
    const seen = [];
    const orig = app.security.client.bind(app.security); app.security.client = req => { const c = orig(req); seen.push(c.ip); return c; };
    await call('GET', '/api/hello', undefined, xff('6.6.6.6, 198.51.100.7'));
    assert.strictEqual(seen.pop(), '198.51.100.7', 'not the first value (anyone can write that)');
    await call('GET', '/api/hello', undefined, { bare: true });
    assert.strictEqual(seen.pop(), '127.0.0.1');
  } finally { await app.close(); }
});

test('the drop list: 30 failed logins in an hour drop the address for 6 hours; the root reads and edits it', async () => {
  const { app, call, dir } = await boot({ trustedProxies: ['127.0.0.1'] });
  try {
    let clock = Date.now(); app.inst.gate.now = () => clock;
    const as = ip => ({ headers: { 'x-forwarded-for': ip }, bare: true });
    for (let k = 0; k < 29; k++) { clock += 30e3; assert.strictEqual((await call('POST', '/api/login', { inst: 'root', password: 'no' + k }, as('198.51.100.20'))).status, 403); }
    assert.strictEqual((await call('GET', '/api/hello', undefined, as('198.51.100.20'))).status, 200, '29: not yet');
    clock += 30e3; await call('POST', '/api/login', { inst: 'root', password: 'no' }, as('198.51.100.20'));
    const h = await call('GET', '/api/hello', undefined, as('198.51.100.20'));
    assert.strictEqual(h.body.code, 'banned'); assert.ok(h.body.until > Date.now() + 5.9 * 3600e3);
    assert.strictEqual((await call('POST', '/api/login', { inst: 'root', password: 'rootpw' }, as('198.51.100.20'))).body.code, 'banned', 'from every instance, the right password too');
    assert.strictEqual((await call('GET', '/', undefined, as('198.51.100.20'))).status, 403, 'the pages too');
    assert.strictEqual((await call('GET', '/api/hello', undefined, as('198.51.100.21'))).status, 200, 'another address is not');
    const drop = fs.readFileSync(path.join(dir, 'data', 'security', 'drop'), 'utf8');
    assert.ok(/^198\.51\.100\.20 \d{13}\n$/.test(drop), 'plain text: address and ban start: ' + drop);
    // a client with a valid session id is not checked
    const withSession = { headers: { 'x-forwarded-for': '198.51.100.20' } };
    assert.strictEqual((await call('GET', '/api/canvases', undefined, withSession)).status, 200);
    // the root reads the list and lifts the ban; the count starts over
    const list = (await call('GET', '/api/security')).body;
    assert.deepStrictEqual(list.drop.map(x => x.ip), ['198.51.100.20']);
    assert.strictEqual((await call('POST', '/api/security', { action: 'unban', ip: '198.51.100.20' })).body.drop.length, 0);
    assert.strictEqual((await call('GET', '/api/hello', undefined, as('198.51.100.20'))).status, 200);
    clock += 30e3; await call('POST', '/api/login', { inst: 'root', password: 'no' }, as('198.51.100.20'));
    assert.strictEqual((await call('GET', '/api/hello', undefined, as('198.51.100.20'))).status, 200, 'one failure after the reset is not 31');
    // the root can drop an address by hand; a line removed from the file by hand lifts it (and resets its count)
    assert.strictEqual((await call('POST', '/api/security', { action: 'ban', ip: '203.0.113.50' })).status, 200);
    assert.strictEqual((await call('GET', '/api/hello', undefined, as('203.0.113.50'))).body.code, 'banned');
    fs.writeFileSync(path.join(dir, 'data', 'security', 'drop'), '');
    assert.strictEqual((await call('GET', '/api/hello', undefined, as('203.0.113.50'))).status, 200);
    // the ban ends after 6 hours
    await call('POST', '/api/security', { action: 'ban', ip: '203.0.113.51' });
    const real = app.security.now; app.security.now = () => real() + 6 * 3600e3 + 1;
    try { assert.strictEqual((await call('GET', '/api/hello', undefined, as('203.0.113.51'))).status, 200); } finally { app.security.now = real; }
    assert.ok(!/203\.0\.113\.51/.test(fs.readFileSync(path.join(dir, 'data', 'security', 'drop'), 'utf8')));
    // only the root
    const other = app.inst.create({}).id; await app.inst.setPassword(other, 'otherpw');
    await call('POST', '/api/login', { inst: other, password: 'otherpw' });
    assert.strictEqual((await call('GET', '/api/security', undefined, { inst: other })).body.code, 'root-only');
  } finally { await app.close(); }
});

test('this machine (loopback, not through a proxy) is never dropped', async () => {
  const { app, call } = await boot();
  try {
    let clock = Date.now(); app.inst.gate.now = () => clock;
    for (let k = 0; k < 32; k++) { clock += 30e3; await call('POST', '/api/login', { inst: 'root', password: 'no' }, { bare: true }); }
    assert.strictEqual((await call('GET', '/api/hello', undefined, { bare: true })).status, 200);
    assert.strictEqual(app.security.list().length, 0);
  } finally { await app.close(); }
});

test('HTTPS with the local CA: trusted once the CA is, cookies Secure, the CA served at /ca.crt, renewed for new names', async () => {
  const X = require('../server/x509.js'), crypto = require('crypto');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sbt-'));
  const t = X.ensureLocalCA(path.join(d, 'tls'), ['localhost', '127.0.0.1']);
  assert.deepStrictEqual(t.made, ['ca', 'cert']);
  const ca = new crypto.X509Certificate(t.ca), cert = new crypto.X509Certificate(t.cert);
  assert.ok(ca.ca && !cert.ca && cert.checkIssued(ca) && cert.verify(ca.publicKey));
  assert.ok(cert.checkHost('localhost') && cert.checkIP('127.0.0.1'));
  assert.deepStrictEqual(X.ensureLocalCA(path.join(d, 'tls'), ['localhost', '127.0.0.1']).made, [], 'kept while nothing changed');
  const again = X.ensureLocalCA(path.join(d, 'tls'), ['localhost', '127.0.0.1', '192.0.2.44']);
  assert.deepStrictEqual(again.made, ['cert'], 'a new address: a new server certificate from the same CA (devices need nothing new)');
  assert.ok(new crypto.X509Certificate(again.cert).checkIP('192.0.2.44'));
  const app = createApp({ dataDir: path.join(d, 'data'), htmlFile: __filename, rootPassword: 'rootpw', tls: { key: again.key, cert: again.cert, ca: again.ca } });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  try {
    const https = require('https'), port = app.server.address().port;
    const req = (p, body) => new Promise((resolve, reject) => {
      // rejectUnauthorized stays on: the connection is trusted through the CA alone (as on a device that installed it)
      const rq = https.request({ host: '127.0.0.1', servername: 'localhost', port, path: p, method: body ? 'POST' : 'GET', ca: again.ca, headers: body ? { 'content-type': 'application/json' } : {} }, res => { const ch = []; res.on('data', c => ch.push(c)); res.on('end', () => resolve({ res, body: Buffer.concat(ch) })); });
      rq.on('error', reject); rq.end(body ? JSON.stringify(body) : undefined);
    });
    const login = await req('/api/login', { inst: 'root', password: 'rootpw' });
    assert.strictEqual(login.res.statusCode, 200);
    assert.ok(/; Secure/.test(login.res.headers['set-cookie'][0]));
    const got = await req('/ca.crt');
    assert.strictEqual(got.res.headers['content-type'], 'application/x-x509-ca-cert');
    assert.ok(new crypto.X509Certificate(got.body).ca, 'the CA, in DER');
    await assert.rejects(new Promise((resolve, reject) => { const rq = https.request({ host: '127.0.0.1', port, path: '/', rejectUnauthorized: true }, resolve); rq.on('error', reject); rq.end(); }), 'without the CA: not trusted');
  } finally { await app.close(); }
});

test('cached segObj: only on a segObj canvas; a virtual segObj is never committed', async () => {
  const { app, call } = await boot();
  try {
    const plain = (await call('GET', '/api/hello')).body.rootCanvas;
    assert.strictEqual((await call('POST', `/api/canvases/${plain}/cached?name=a.bin`, {})).body.code, 'segobj', 'no file store without segObj');
    const obj = (await call('POST', '/api/canvases', { name: 'o', segObj: { limit: 8 } })).body.id;
    const src = role => C.encodeSource({ t: 'o', mime: 'application/octet-stream', name: 'a.bin', role, data: new TextEncoder().encode('{}') });
    const commit = async (cid, ops) => { const rev = (await call('GET', `/api/canvases/${cid}`)).body.rev; const a = await call('POST', `/api/canvases/${cid}/approve`, { rev }); return call('POST', `/api/canvases/${cid}/commit`, { approval: a.body.approval, ops }); };
    assert.strictEqual((await commit(plain, ['c1+NEW:0,0,96,96,' + src('cached')])).body.code, 'segobj');
    assert.strictEqual((await commit(obj, ['c1+NEW:0,0,96,96,' + src('cached')])).status, 200);
    assert.strictEqual((await commit(obj, ['v1+NEW:0,0,96,96,' + src('vobj')])).body.code, 'vobj-local');
  } finally { await app.close(); }
});

test('segment transforms make new sources; a compaction isolates their inputs and the GC after it removes them', async () => {
  const { app, call } = await boot({ finalDelay: 20 });
  try {
    const h = await call('GET', '/api/hello'), cid = h.body.rootCanvas;
    const inkL = (x, y, len) => { const s = R.strokeRaster([[[x, y], [x + len, y + 7]]], 3, 0, [0, 0, 0, 255]); return `${s.x},${s.y},${s.r.w},${s.r.h},${C.encodeSource(s.r)}`; };
    const commit = async ops => { const rev = (await call('GET', `/api/canvases/${cid}`)).body.rev; const a = await call('POST', `/api/canvases/${cid}/approve`, { rev }); const r = await call('POST', `/api/canvases/${cid}/commit`, { approval: a.body.approval, ops }); assert.strictEqual(r.status, 200, JSON.stringify(r.body)); };
    await commit(['a+NEW:' + inkL(10, 10, 20), 'b+NEW:' + inkL(40, 30, 21), 'c+NEW:' + inkL(100, 100, 22), 'e+NEW:' + inkL(60, 60, 23), 'f+NEW:' + inkL(62, 62, 24)]);
    const c = app.store.canvases.get(cid), before = c.state(), inputs = ['a', 'b', 'c', 'e', 'f'].map(id => before.segs[id].src);
    await commit(['k+CAP:c,a', 'a+MRG:b', 'c+RSZ:30,30', 'e+SUB:f']);
    const st = c.state(), made = ['a', 'c', 'e', 'k'].map(id => st.segs[id].src);
    assert.ok(made.every(id => /^d/.test(id)) && !st.segs.b && !st.segs.f, 'new sources; the argument segments left the state');
    await app.store.deriver.idle();
    const files = () => fs.readdirSync(path.join(app.store.dir, 'sources'));
    assert.ok(made.every(id => files().includes(id) && !files().includes(id + '.recipe')), 'each stored as pixels of its own');
    assert.ok(inputs.every(id => files().includes(id)), 'the inputs stay while the history reaches them');
    const moves = []; for (let k = 0; k < 1100; k++) moves.push(`a+POS:${k % 9},${k % 4}`);
    await commit(moves); // one compaction: the transforms fall outside the latest 32 changes
    assert.strictEqual(c.compressCount, 1);
    for (let k = 0; k < 50 && inputs.some(id => files().includes(id)); k++) await new Promise(r => setTimeout(r, 20));
    assert.ok(inputs.every(id => !files().includes(id)), 'the isolated inputs went with the compaction');
    assert.ok(made.every(id => files().includes(id) && app.store.sources.get(id)), 'the new sources stay and draw');
  } finally { await app.close(); }
});

run(__filename);
