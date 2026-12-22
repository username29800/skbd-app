'use strict';
const { test, run, assert } = require('./_lib.js');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { createApp } = require('../server.js');
const R = require('../shared/raster.js'), C = require('../shared/codec.js');

async function boot(o) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-'));
  const html = path.join(dir, 'index.html'); fs.writeFileSync(html, '<!doctype html><title>pad</title>');
  const app = createApp(Object.assign({ dataDir: path.join(dir, 'data'), htmlFile: html, finalDelay: 50, pollWait: 200 }, o));
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const jar = {};
  async function call(method, p, body, o2) {
    o2 = o2 || {};
    const headers = { 'x-sb-instance': o2.inst || 'root' };
    if (jar[o2.inst || 'root']) headers.cookie = jar[o2.inst || 'root'];
    Object.assign(headers, o2.headers || {});
    let data;
    if (body !== undefined) { data = Buffer.from(JSON.stringify(body)); headers['content-type'] = 'application/json'; if (o2.gzip) { data = zlib.gzipSync(data); headers['content-encoding'] = 'gzip'; } }
    const r = await fetch(base + p, { method, headers, body: data, redirect: 'manual' });
    const sc = r.headers.get('set-cookie'); if (sc) jar[o2.inst || 'root'] = sc.split(';')[0];
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { j = t; }
    return { status: r.status, body: j, headers: r.headers };
  }
  if (!(o && o.noSetup)) assert.strictEqual((await call('POST', '/api/setup', { password: 'rootpw' })).status, 200); // gas2's first run: the root password (signs root in)
  return { app, base, call, dir };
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
  const { app, call } = await boot();
  try {
    const h = await call('GET', '/api/hello'); const cid = h.body.rootCanvas;
    const i = await call('GET', '/inst'); const other = i.headers.get('location').slice(1);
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

test('instances: /inst, password, capabilities, /term', async () => {
  const { app, call } = await boot();
  try {
    const r = await call('GET', '/inst'); assert.strictEqual(r.status, 302);
    const id = r.headers.get('location').slice(1); assert.ok(/^[a-z]+\d{4}$/.test(id));
    const set = await call('POST', `/api/instances/${id}`, { password: 'pw1' }, { inst: id });
    assert.strictEqual(set.status, 200);
    assert.ok(/^sb_[a-z]+\d{4}=/.test(set.headers.get('set-cookie') || ''), 'the instance that set its own password stays signed in');
    assert.strictEqual((await call('GET', '/api/canvases', undefined, { inst: id })).status, 200);
    await call('POST', '/api/logout', { inst: id }, { inst: id }); // a browser without that sign-in
    const cred = JSON.parse(fs.readFileSync(path.join(app.store.dir, 'cred', id + '.json')));
    assert.ok(cred.salt && cred.hash && !JSON.stringify(cred).includes('pw1'));
    assert.strictEqual((await call('GET', '/api/canvases', undefined, { inst: id })).status, 401);
    assert.strictEqual((await call('POST', '/api/login', { inst: id, password: 'no' })).status, 403);
    assert.strictEqual((await call('POST', '/api/login', { inst: id, password: 'pw1' }, { inst: id })).status, 200);
    let clock = Date.now(); app.inst.gate.now = () => clock; clock += 60e3; // later: a new login window (2 tries each)
    assert.strictEqual((await call('GET', '/api/canvases', undefined, { inst: id })).status, 200);
    await call('POST', `/api/instances/${id}`, { caps: ['sync/read'] });
    const h = await call('GET', '/api/hello', undefined, { inst: id });
    const ap = await call('POST', `/api/canvases/${h.body.rootCanvas}/approve`, { rev: 0 }, { inst: id });
    assert.strictEqual(ap.body.code, 'capability');
    assert.strictEqual((await call('POST', `/api/instances/${id}/term`, { password: 'x' })).status, 403);
    assert.strictEqual((await call('POST', `/api/instances/${id}/term`, { password: 'pw1' })).status, 200);
    assert.ok(!app.inst.get(id));
  } finally { await app.close(); }
});

test('session mode: role build masking, hierarchy, snippet stores', async () => {
  const { app, call } = await boot();
  try {
    await call('POST', '/api/session', { on: true });
    const p = (await call('POST', '/api/instances', {})).body.id;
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
    const ch = (await call('POST', '/api/instances', {})).body.id;
    await call('POST', `/api/instances/${ch}`, { parent: p });
    assert.strictEqual((await call('POST', `/api/instances/${ch}`, { role: p + '_helper' }, { inst: p })).status, 200);
    const other = (await call('POST', '/api/instances', {})).body.id;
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

test('gas2 first run: no root password, nothing answers but hello and the setup; then the limit over HTTP', async () => {
  const { app, call } = await boot({ noSetup: true });
  try {
    const h = await call('GET', '/api/hello'); assert.strictEqual(h.body.rootReady, false);
    assert.strictEqual((await call('GET', '/api/canvases')).body.code, 'root-setup');
    assert.strictEqual((await call('POST', '/api/login', { inst: 'root', password: 'x' })).body.code, 'root-setup');
    assert.strictEqual((await call('GET', '/inst')).status, 200, '/inst makes no instance before the setup (the page shows gas2)');
    assert.strictEqual(Object.keys(app.inst.list).length, 1);
    // the first to reach the server cannot claim root: from elsewhere (here: relayed by a proxy) the console's code is needed
    const relayed = { headers: { 'x-forwarded-for': '203.0.113.9' } };
    assert.strictEqual(h.body.setupCode, false, 'from this machine: no code');
    assert.strictEqual((await call('GET', '/api/hello', undefined, relayed)).body.setupCode, true, 'from elsewhere: the code');
    assert.strictEqual((await call('POST', '/api/setup', { password: 'stolen1' }, relayed)).body.code, 'setup-code');
    assert.strictEqual((await call('POST', '/api/setup', { password: 'stolen1', code: 'NOPE' }, relayed)).body.code, 'setup-code');
    assert.strictEqual((await call('POST', '/api/setup', { password: 'stolen1', code: 'NOPE' }, relayed)).status, 429, 'code guesses count like logins');
    assert.strictEqual((await call('POST', '/api/setup', { password: 'abc' })).body.code, 'root-password', 'at least 4 characters');
    assert.strictEqual((await call('POST', '/api/setup', { password: 'root1234' })).status, 200);
    assert.strictEqual((await call('POST', '/api/setup', { password: 'other' })).status, 409, 'only once');
    assert.strictEqual((await call('GET', '/api/canvases')).status, 200, 'the setup signed root in');
    assert.strictEqual((await call('POST', '/api/instances/root', { password: '' })).body.code, 'root-password', 'the root keeps a password');
    // the limit, over HTTP: a stranger's wrong tries get 429 with how long to wait
    const codes = [];
    for (let k = 0; k < 3; k++) { const r = await call('POST', '/api/login', { inst: 'root', password: 'nope' }, { inst: 'x' }); codes.push(r.status + (r.body.retryAfter ? ':' + r.body.retryAfter : '')); }
    assert.deepStrictEqual(codes.slice(0, 2), ['403', '403']); assert.ok(/^429:\d+$/.test(codes[2]), codes[2]);
    // a login's body is read small, before anyone is signed in
    assert.strictEqual((await call('POST', '/api/login', { inst: 'root', password: 'x'.repeat(20000) }, { inst: 'y' })).status, 413);
    // the greeting: set by the instance, shown by hello before signing in
    await call('POST', '/api/instances/root', { greeting: '  어서 오세요  ' });
    assert.strictEqual(app.inst.public('root').greeting, '어서 오세요');
  } finally { await app.close(); }
});

test('gas2 first run from another machine: the one-time code from the console sets the root password', async () => {
  const { app, call } = await boot({ noSetup: true, setupCode: 'C0FFEE1234' });
  try {
    assert.strictEqual(app.setupCode, 'C0FFEE1234');
    const relayed = { headers: { 'x-forwarded-for': '198.51.100.4' } };
    assert.strictEqual((await call('POST', '/api/setup', { password: 'root5678', code: ' c0ffee1234 ' }, relayed)).status, 200);
    assert.strictEqual(app.inst.rootReady(), true);
    assert.strictEqual((await call('GET', '/api/canvases')).status, 200);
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
