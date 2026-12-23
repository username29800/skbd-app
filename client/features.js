/* sboard pad: the features behind the menu — canvases, segments, segment dynamics, virtual segments, snippets, the history
 * explorer, viewport / auto viewport, information exchange (export / import, .skbd / .sbml), calculator and graphs, advas
 * radius panels, segObj (incl. plc and virtual segObj), themes, instances, root administration and skbd-session. */
(function (root) {
  'use strict';
  const SB = root.SB, S = SB.S, App = SB.App, Tools = SB.Tools, R = SB.Render, C = root.SBCodec, H = root.SBHistory, RA = root.SBRaster;
  const { h, toast, esc } = SB.util, D = SB.dialog, Net = SB.Net;
  const F = SB.Features = {};
  const st = () => S.settings;
  const need = (cap, what) => { if (!App.can(cap)) throw new Error(_t('이 인스턴스에는 {0} 권한이 없습니다 ({1})', cap, what || '')); };
  const pick = (label, n) => new Promise(res => Tools.pick(label, n, pts => res(pts)));
  function selected(min, kind) {
    const world = S.selWorld, stt = App.state(world);
    const ids = S.sel.filter(id => stt && stt.segs[id] && (kind !== 'raster' || stt.segs[id].k !== 'o'));
    if (ids.length < (min || 1)) throw new Error(min > 1 ? _t('세그먼트를 {0}개 이상 선택하세요 (select / select add)', min) : _t('먼저 세그먼트를 선택하세요 (select)'));
    return { world, ids, state: stt };
  }
  const rasterOfSeg = (stt, id) => { const s = R.sources.get(stt.segs[id].src); if (!s) throw new Error(_t('세그먼트 내용을 아직 받아오는 중입니다. 잠시 뒤 다시 시도하세요')); return s; };
  function download(name, data, type) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: type || 'application/octet-stream' });
    const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  F.download = download;
  function fileInput(accept) {
    return new Promise(res => { const i = h('input', { type: 'file', accept: accept || '' }); i.onchange = () => res(i.files[0] || null); i.click(); });
  }
  const safeName = s => String(s || 'sboard').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);

  /* ---------------- canvases ---------------- */
  F.createCanvas = async function (kind) {
    need('sys/canvas', 'create canvas');
    const name = h('input', { placeholder: _t('비우면 랜덤 이름 (지명 + 시간대 + 숫자)'), style: 'width:100%' });
    const w = h('input', { type: 'number', value: 1280, style: 'width:90px' }), hh = h('input', { type: 'number', value: 800, style: 'width:90px' });
    const so = h('input', { type: 'checkbox' }), lim = h('input', { type: 'number', value: 0, style: 'width:110px', title: 'bytes, 0 = no limit' });
    const rnd = h('button', { onclick: () => { name.value = root.SBNames.canvasName(); } }, _t('랜덤 이름'));
    const bg = h('input', { value: '#ffffff', style: 'width:120px', placeholder: '#ffffff' }), bgPick = h('input', { type: 'color', value: '#ffffff' });
    bgPick.addEventListener('input', () => { bg.value = bgPick.value; });
    const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, h('div', { class: 'row' }, name, rnd), SB.dialog.keyboard6(name),
      kind === 'advas' ? h('div', { class: 'row' }, _t('배경색 (html 색상)'), bg, bgPick) : null,
      h('div', { class: 'row' }, _t('크기'), w, '×', hh), h('label', { class: 'row' }, so, _t('segObj 지원'), _t('용량 제한(바이트, 0=없음)'), lim));
    const ok = await D.openDialog(kind === 'advas' ? _t('advas 캔버스 만들기') : 'create canvas', body, [['취소', false], ['만들기', true, true]]);
    if (!ok) return;
    if (kind === 'advas' && !F.isColor(bg.value.trim())) throw new Error(_t('html 색상이 아닙니다: {0}', bg.value));
    const c = await Net.post('/canvases', { name: name.value.trim() || root.SBNames.canvasName(), w: +w.value, h: +hh.value, kind, bg: kind === 'advas' ? bg.value.trim() : undefined, segObj: so.checked ? { limit: +lim.value || 0 } : null });
    await App.refreshCanvases(); await App.openCanvas(c.id); toast(_t('캔버스를 만들었습니다: {0}', c.name));
  };
  F.renameCanvas = async function () {
    need('sys/canvas', 'rename canvas');
    const c = App.canvasInfo(), v = await D.askText('rename canvas', c.name);
    if (!v) return;
    await Net.post(`/canvases/${S.cid}/rename`, { name: v.trim() }); await App.refreshCanvases(); App.render();
  };
  F.isColor = v => H.COLOR_RE.test(v) && (!root.CSS || !CSS.supports || CSS.supports('color', v));
  /** advas only: set or change the canvas background colour (an HTML colour) */
  F.setBackground = async function (v) {
    need('sys/canvas', 'background colour');
    if (!App.canvasInfo() || App.canvasInfo().kind !== 'advas') throw new Error(_t('배경색은 advas 캔버스에서만 바꿀 수 있습니다. 일반 캔버스는 흰색입니다'));
    v = String(v || '').trim();
    if (v && !F.isColor(v)) throw new Error(_t('html 색상이 아닙니다: {0}', v));
    await Net.post(`/canvases/${S.cid}/bg`, { bg: v });
    S.doc.bg = v || null; if (S.syncJSON) S.syncJSON.bg = v || null;
    await App.refreshCanvases(); App.render();
  };
  F.csize = () => { if (!S.csize || S.csize.cid !== S.cid) { const s = App.state(); S.csize = { cid: S.cid, w: s.w, h: s.h }; } return S.csize; };
  F.resizeCanvas = function () {
    need('sys/canvas', 'resize canvas');
    const z = F.csize(), tmp = App.newId(); // a temporary 1x1 segment id stands for the canvas resize entry
    App.op('main', tmp, 'CSZ', [z.w, z.h]);
    if (S.vdoc) { S.vdoc.base.w = z.w; S.vdoc.base.h = z.h; }
    toast(_t('캔버스 크기: {0}×{1} (커밋하면 적용)', z.w, z.h));
  };
  F.migrate = async function (kind) {
    need('sys/canvas', 'continue in a new canvas');
    if (S.actions.length && !await App.commit(true)) return;
    const c = await Net.post(`/canvases/${S.cid}/migrate`, { kind: kind || undefined, name: kind === 'advas' ? App.canvasInfo().name + ' (advas)' : undefined });
    await App.refreshCanvases(); await App.openCanvas(c.id); toast(_t('새 캔버스에서 계속합니다: {0}', c.name));
  };
  F.canvasToSnippet = async function () {
    const stt = App.state(); await R.ensure(stt.order.map(id => stt.segs[id].src));
    const c = R.compose(stt), name = await D.askText('canvas to snippet', App.canvasInfo().name);
    if (!name) return;
    await saveSnippet(name.trim(), R.rasterOf(c));
  };
  F.removeCanvas = async function () {
    need('sys/destructive', 'remove canvas');
    const c = App.canvasInfo();
    if (!await D.confirm('remove canvas', _t('"{0}" 캔버스를 삭제할까요? 되돌릴 수 없습니다.', c.name))) return;
    await Net.del(`/canvases/${S.cid}`); delete S.vdocs[S.cid]; S.actions = [];
    const r = await App.refreshCanvases(); await App.openCanvas(r.canvases[0].id);
  };

  F.sourceGC = async function () { need('sys/segment', 'source GC'); const r = await Net.post(`/canvases/${S.cid}/gc`, {}); toast(_t('세그먼트 원본 {0}개를 정리했습니다', r.removed)); };

  /* ---------------- history explorer ---------------- */
  F.explorer = function (world) {
    world = world || 'main';
    const doc = App.world(world); if (!doc) return;
    S.explorer = { world, n: doc.cursor };
    SB.UI.toggleMenu(false);
    drawExplorer();
  };
  function drawExplorer() {
    let bar = document.getElementById('exBar');
    if (!S.explorer) { if (bar) bar.remove(); App.render(); SB.UI.status(); return; }
    const ex = S.explorer, doc = App.world(ex.world), N = doc.length;
    if (!bar) { bar = h('div', { id: 'exBar', style: 'position:absolute;left:8px;right:8px;top:8px;z-index:9;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:6px;display:flex;flex-direction:column;gap:6px' }); document.getElementById('stage').append(bar); }
    const go = n => { ex.n = Math.max(0, Math.min(N, n)); drawExplorer(); };
    const e = ex.n > 0 ? doc.entry(ex.n - 1) : null;
    const back = doc.backup.length;
    bar.replaceChildren(
      h('div', { class: 'row', style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center' },
        h('b', null, ex.world === 'virtual' ? _t('가상 히스토리') : _t('히스토리')),
        h('select', { onchange: ev => { S.explorer = { world: ev.target.value, n: App.world(ev.target.value).cursor }; drawExplorer(); } },
          h('option', { value: 'main', selected: ex.world === 'main' }, _t('일반 버퍼')), h('option', { value: 'virtual', selected: ex.world === 'virtual' }, _t('로컬(가상) 버퍼'))),
        h('button', { onclick: () => go(0) }, '⏮'), h('button', { onclick: () => go(ex.n - 1) }, '◀'), h('span', null, `${ex.n} / ${N}`), h('button', { onclick: () => go(ex.n + 1) }, '▶'), h('button', { onclick: () => go(N) }, '⏭'),
        h('button', { class: 'primary', onclick: () => { const w = ex.world, n = ex.n; S.explorer = null; restoreTo(w, n); drawExplorer(); } }, _t('여기로 되돌리기')),
        h('button', { onclick: () => { S.explorer = null; drawExplorer(); } }, _t('닫기'))),
      h('div', { style: 'font:12px ui-monospace,monospace;color:var(--muted);overflow:hidden;white-space:nowrap;text-overflow:ellipsis' },
        e ? `${ex.n - 1 < back ? '[backup] ' : ''}${H.formatLine(e).replace(/(src:\w{6})\w+/, '$1…')}` : _t('(베이스 스냅샷, 압축 {0}회)', doc.compressCount)));
    App.render(); SB.UI.status();
  }
  /** the explorer's apply: the cursor moves there (undo / redo, no branching) */
  function restoreTo(world, n) {
    const doc = App.world(world);
    while (doc.cursor > n) App.undo(world);
    while (doc.cursor < n) App.redo(world);
  }

  /* ---------------- segments ---------------- */
  F.segCreate = async function () {
    const [a, b] = await pick(_t('좌측 상단, 우측 하단을 찍으세요'), 2);
    const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), w = Math.max(1, Math.abs(b[0] - a[0])), hh = Math.max(1, Math.abs(b[1] - a[1]));
    const world = App.inkWorld(), id = App.newId();
    App.op(world, id, 'NEW', [x, y, w, hh, RA.blank(w, hh)]);
    App.select(id, false);
  };
  F.segRemove = function () {
    const { world, ids } = selected(1);
    for (const id of ids) { for (const t in S.premerge[world]) S.premerge[world][t] = S.premerge[world][t].filter(x => x !== id); delete S.premerge[world][id]; App.op(world, id, 'DEL', []); }
    S.sel = []; S.selVisible = false; App.changed();
  };
  F.segResize = async function () {
    const { world, ids } = selected(1), id = ids[0];
    const [p] = await pick(_t('새 우측 하단을 찍으세요'), 1);
    App.prepare(world, id, ids);
    const g = App.state(world).segs[id];
    App.op(world, id, 'RSZ', [Math.max(1, Math.round(p[0] - g.x)), Math.max(1, Math.round(p[1] - g.y))]);
  };
  F.segMove = async function () {
    const { world, ids } = selected(1);
    const [p] = await pick(_t('새 좌측 상단을 찍으세요'), 1);
    const g0 = App.state(world).segs[ids[0]], dx = p[0] - g0.x, dy = p[1] - g0.y;
    for (const id of ids) { App.prepare(world, id, ids); const g = App.state(world).segs[id]; App.op(world, id, 'POS', [Math.round(g.x + dx), Math.round(g.y + dy)]); }
  };
  F.segDup = async function () {
    const { world, ids } = selected(1);
    const [p] = await pick(_t('복제할 위치(좌측 상단)를 찍으세요'), 1);
    App.prepare(world, ids[0], ids);
    const nid = App.newId(); App.op(world, nid, 'DUP', [ids[0], Math.round(p[0]), Math.round(p[1])]); App.select(nid, false);
  };
  F.segMerge = function () { const { world, ids } = selected(2, 'raster'); App.prepare(world, ids[0], ids); App.op(world, ids[0], 'MRG', ids.slice(1)); S.sel = [ids[0]]; App.changed(); };
  F.segSubtract = function () { const { world, ids } = selected(2, 'raster'); App.prepare(world, ids[0], ids); App.op(world, ids[0], 'SUB', ids.slice(1)); S.sel = [ids[0]]; App.changed(); };
  F.segOrder = function (where) { const { world, ids } = selected(1); for (const id of where === 'top' ? ids : ids.slice().reverse()) App.op(world, id, 'ORD', [where]); };
  F.capture = function () {
    const { world, ids } = selected(2, 'raster');
    const nid = App.newId(); App.op(world, nid, 'CAP', [ids[0]].concat(ids.slice(1))); App.select(nid, false);
  };
  /** extract: a filled segment on the area, captured from what it meets, then subtracted from those segments */
  F.extract = async function () {
    const [a, b] = await pick(_t('extract: 좌측 상단, 우측 하단을 찍으세요'), 2);
    const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), w = Math.max(1, Math.abs(b[0] - a[0])), hh = Math.max(1, Math.abs(b[1] - a[1]));
    const world = App.inkWorld();
    App.flushPremerge(world);
    const stt = App.state(world), targets = stt.order.filter(id => { const g = stt.segs[id]; return g.k !== 'o' && g.x < x + w && g.x + g.w > x && g.y < y + hh && g.y + g.h > y; });
    if (!targets.length) { toast(_t('그 영역에 세그먼트가 없습니다')); return; }
    const m = App.newId(); App.op(world, m, 'NEW', [x, y, w, hh, RA.filled(w, hh, [0, 0, 0, 255])]);
    const out = App.newId(); App.op(world, out, 'CAP', [m].concat(targets));
    targets.forEach((t, i) => { let cut = m; if (i < targets.length - 1) { cut = App.newId(); App.op(world, cut, 'DUP', [m, x, y]); } App.op(world, t, 'SUB', [cut]); });
    App.select(out, false);
  };
  /* segment dynamics */
  F.defaultDetach = function () {
    const stt = App.state(); if (!stt.segs.default) { toast(_t('기본 세그먼트가 아직 없습니다')); return; }
    App.prepare('main', 'default');
    const g = App.state().segs.default, nid = App.newId();
    App.op('main', nid, 'DUP', ['default', g.x, g.y]); App.op('main', 'default', 'DEL', []);
    toast(_t('기본 세그먼트를 일반 세그먼트({0})로 바꿨습니다. 새 기본 세그먼트는 다음 커밋에서 만들어집니다', nid));
  };
  F.defaultClear = function () { if (!App.state().segs.default) { toast(_t('기본 세그먼트가 아직 없습니다')); return; } delete S.premerge.main.default; App.op('main', 'default', 'DEL', []); };
  F.mergeIntoDefault = function (small) {
    App.flushPremerge('main');
    const stt = App.state(), lim = st().dyn.small;
    const ids = stt.order.filter(id => id !== 'default' && stt.segs[id].k !== 'o' && (!small || (stt.segs[id].w <= lim && stt.segs[id].h <= lim)));
    if (!ids.length) { toast(_t('합칠 세그먼트가 없습니다')); return; }
    if (!stt.segs.default) { const g = stt.segs[ids[0]]; App.op('main', 'default', 'NEW', [g.x, g.y, 1, 1, RA.blank(1, 1)]); }
    App.op('main', 'default', 'MRG', ids);
  };
  /* virtual segments */
  F.virtualToCommon = function () {
    const { world, ids, state: stt } = selected(1);
    if (world !== 'virtual') throw new Error(_t('가상 세그먼트를 선택하세요'));
    for (const id of ids) {
      const g = stt.segs[id], s = R.sources.get(g.src);
      if (!s) throw new Error(_t('세그먼트 내용을 아직 받아오는 중입니다'));
      if (s.t === 'o' && s.role === 'vobj') { toast(_t('가상 segObj는 이 기기에만 남는 세그먼트입니다. 서버에는 cached segObj로 있습니다')); continue; }
      const nid = App.newId(); App.op('main', nid, 'NEW', [g.x, g.y, g.w, g.h, s]); App.op('virtual', id, 'DEL', []);
    }
    S.sel = []; S.selWorld = 'main'; App.changed();
  };

  /* ---------------- snippets ---------------- */
  async function saveSnippet(name, raster, comment) {
    await Net.post('/snippets', { name, src: C.encodeSource(raster), comment: comment || '' });
    toast(_t('스니펫을 저장했습니다: {0}', name));
  }
  F.segToSnippet = async function () {
    const { world, ids, state: stt } = selected(1, 'raster');
    App.prepare(world, ids[0], ids);
    await R.ensure([stt.segs[ids[0]].src]);
    const name = await D.askText('save segment as snippet', ids[0]); if (!name) return;
    const comment = S.info.session ? await D.askText(_t('코멘트 (선택)'), '') : '';
    await saveSnippet(name.trim(), rasterOfSeg(App.state(world), ids[0]), comment || '');
  };
  async function chooseSnippet(title) {
    const r = await Net.get('/snippets');
    const items = [];
    for (const s of r.stores) for (const it of s.items) items.push({ label: `${it.name}  (${it.w}×${it.h})`, desc: `${s.store === '_public' ? _t('공용') : s.store}${it.comment ? ' · ' + it.comment : ''}`, value: { store: s.store, name: it.name } });
    if (!items.length) { toast(_t('스니펫이 없습니다')); return null; }
    return D.choose(title, items);
  }
  F.snippetLoad = async function () {
    const c = await chooseSnippet('load snippet as segment'); if (!c) return;
    const sn = await Net.get(`/snippets/${encodeURIComponent(c.store)}/${encodeURIComponent(c.name)}`);
    const [p] = await pick(_t('놓을 위치(좌측 상단)를 찍으세요'), 1);
    const src = C.decodeSource(sn.src), world = App.inkWorld(), id = App.newId();
    App.op(world, id, 'NEW', [Math.round(p[0]), Math.round(p[1]), src.w, src.h, src]); App.select(id, false);
  };
  F.snippetMenu = function () {
    const M = SB.UI;
    void M;
    return [
      { id: 'snLoad', label: 'load snippet', icon: '📥', kind: 'change', desc: _t('스니펫을 골라 위치를 찍습니다'), run: F.snippetLoad },
      { id: 'snSeg', label: 'segment to snippet', icon: '✂', kind: 'change', desc: _t('선택한 세그먼트를 스니펫으로'), run: F.segToSnippet },
      { id: 'snDel', label: _t('스니펫 삭제'), icon: '🗑', kind: 'change', desc: _t('내 저장소의 스니펫을 지웁니다'), run: async () => { const c = await chooseSnippet(_t('삭제할 스니펫')); if (c) { await Net.del(`/snippets/${encodeURIComponent(c.store)}/${encodeURIComponent(c.name)}`); toast(_t('지웠습니다')); } } },
      { id: 'snPub', label: _t('공용으로 공개'), icon: '📢', kind: 'change', desc: _t('스니펫을 공용 스니펫 저장소에 공개합니다'), when: () => S.info.session, run: async () => { const c = await chooseSnippet(_t('공개할 스니펫')); if (!c) return; const cm = await D.askText(_t('코멘트'), ''); await Net.post(`/snippets/${encodeURIComponent(c.store)}/${encodeURIComponent(c.name)}/publish`, { comment: cm || '' }); toast(_t('공개했습니다')); } },
    ].filter(x => !x.when || x.when());
  };

  /* ---------------- viewport (unversioned) ---------------- */
  F.vpSize = () => { if (!S.vpSize) { const s = App.state(); S.vpSize = { w: Math.round(s.w / 2), h: Math.round(s.h / 2) }; } return S.vpSize; };
  F.vpDraft = () => { const z = F.vpSize(), at = S.vp || { x: 0, y: 0 }; S.vpDraft = { x: at.x, y: at.y, w: z.w, h: z.h }; App.render(); clearTimeout(F._vt); F._vt = setTimeout(() => { S.vpDraft = null; App.render(); }, 1500); };
  F.vpEnable = async function (reposition) {
    if (reposition) S.vp = null; // set viewport position: off for a moment, then made again at the new marker
    App.render();
    const [p] = await pick(_t('뷰포트 좌측 상단 마커를 찍으세요'), 1);
    const z = F.vpSize(); S.vp = { x: Math.round(p[0]), y: Math.round(p[1]), w: z.w, h: z.h }; App.render(); SB.UI.status();
  };
  F.vpResize = function () { if (!S.vp) return F.vpEnable(); const z = F.vpSize(); S.vp = Object.assign({}, S.vp, { w: z.w, h: z.h }); App.render(); };
  F.vpDisable = function () { S.vp = null; App.render(); SB.UI.status(); };
  /** auto viewport: scales of 1/K (K a power of two), an anchor corner */
  F.autovp = function (what, dx, dy) {
    const a = st().autovp, cs = App.state(), anchor = a.anchor || 'tl';
    const place = (w, hh, keep) => {
      let x, y;
      if (keep && S.vp) { x = anchor[1] === 'r' ? S.vp.x + S.vp.w - w : S.vp.x; y = anchor[0] === 'b' ? S.vp.y + S.vp.h - hh : S.vp.y; }
      else { x = anchor[1] === 'r' ? cs.w - w : 0; y = anchor[0] === 'b' ? cs.h - hh : 0; }
      S.vp = { x: Math.round(x), y: Math.round(y), w: Math.max(4, Math.round(w)), h: Math.max(4, Math.round(hh)) };
    };
    if (what === 'create' || !S.vp) place(cs.w / a.kx, cs.h / a.ky, false);
    if (what === 'scroll') {
      const k = a.ks || 2;
      S.vp.x = Math.round(Math.max(0, Math.min(cs.w - S.vp.w, S.vp.x + dx * S.vp.w / k)));
      S.vp.y = Math.round(Math.max(0, Math.min(cs.h - S.vp.h, S.vp.y + dy * S.vp.h / k)));
    }
    if (what === 'resize') place(cs.w / a.kx, cs.h / a.ky, true);
    if (what === 'modify') place(S.vp.w / a.kx, S.vp.h / a.ky, true);
    S.vpSize = { w: S.vp.w, h: S.vp.h };
    App.render(); SB.UI.status();
  };

  /* ---------------- information exchange ---------------- */
  const Exchange = SB.Exchange = {};
  const xesc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /** .skbd (JSON) and .sbml (XML) carry the same document */
  Exchange.encode = function (doc, fmt) {
    if (fmt === 'skbd') return JSON.stringify(doc);
    const { format, version, kind, app, exportedAt, ...rest } = doc;
    void format; void version;
    const parts = Object.entries(rest).map(([k, v]) => {
      if (k === 'sources') return `<sources>${Object.entries(v || {}).map(([id, t]) => `<source id="${xesc(id)}">${xesc(t)}</source>`).join('')}</sources>`;
      if (k === 'client') return `<client instance="${xesc(v.instance)}">${Object.entries(v.items).map(([key, val]) => `<item key="${xesc(key)}" type="json">${xesc(JSON.stringify(val))}</item>`).join('')}</client>`;
      return `<${k} type="json">${xesc(JSON.stringify(v))}</${k}>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?>\n<sbml format="sbml" version="1" kind="${xesc(kind)}" app="${xesc(app || 'sboard')}" exportedAt="${xesc(exportedAt || '')}">${parts.join('\n')}</sbml>\n`;
  };
  Exchange.decode = function (text) {
    text = String(text).replace(/^\uFEFF/, '');
    if (/^\s*\{/.test(text)) { const d = JSON.parse(text); if (d.format !== 'skbd') throw new Error('not a .skbd file'); return d; }
    const x = new DOMParser().parseFromString(text, 'application/xml'), r = x.documentElement;
    if (!r || r.nodeName !== 'sbml') throw new Error('not an .sbml file');
    const d = { format: 'skbd', version: +r.getAttribute('version') || 1, kind: r.getAttribute('kind'), app: r.getAttribute('app'), exportedAt: r.getAttribute('exportedAt') };
    for (const el of Array.from(r.children)) {
      if (el.nodeName === 'sources') { d.sources = {}; for (const s of Array.from(el.children)) d.sources[s.getAttribute('id')] = s.textContent; }
      else if (el.nodeName === 'client') { d.client = { instance: el.getAttribute('instance'), items: {} }; for (const it of Array.from(el.children)) d.client.items[it.getAttribute('key')] = JSON.parse(it.textContent); }
      else d[el.nodeName] = JSON.parse(el.textContent);
    }
    return d;
  };
  const header = kind => ({ format: 'skbd', version: 1, kind, app: 'sboard', exportedAt: new Date().toISOString() });
  /** every source a set of ids needs, as text (fetched when not here) */
  async function sourceTexts(ids) {
    ids = Array.from(new Set(ids));
    await R.ensure(ids.filter(id => { try { return !R.sources.get(id); } catch (e) { return true; } }));
    const out = {};
    for (const id of ids) { const t = R.sources.textOf(id); if (t) out[id] = t; }
    return out;
  }
  Exchange.canvasDoc = async function () {
    App.flushPremerge('main');
    const live = Array.from(S.doc.liveSources()).concat(S.vdoc ? Array.from(S.vdoc.liveSources()) : []); // segment source GC: only what is reachable
    const stt = S.doc.state(), vst = S.vdoc ? S.vdoc.state() : { segs: {}, order: [] };
    const by = (s, f) => Object.fromEntries(s.order.filter(f).map(id => [id, s.segs[id].src]));
    return Object.assign(header('canvas'), {
      canvas: Object.assign(S.doc.toJSON(), { w: stt.w, h: stt.h }),
      sources: await sourceTexts(live),
      segmentSources: { common: by(stt, id => id !== 'default'), default: by(stt, id => id === 'default'), virtual: by(vst, () => true) },
      virtual: S.vdoc ? S.vdoc.toJSON() : null,
    });
  };
  /* image exports (png / jpeg / webp / pdf) of a canvas or a segment carry the smooth viewport AA: the picture is made
     at the export scale (교환 › 이미지 내보내기 배율, default 2) with the AA distance of the viewport settings. .skbd /
     .sbml keep the data itself. */
  const aaDist = () => (S.settings.aaDist == null ? 1 : S.settings.aaDist);
  const canvasOf = r => { const c = document.createElement('canvas'); c.width = r.w; c.height = r.h; c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0); return c; };
  async function aaPicture(raster) {
    const s = R.exportScale(raster.w, raster.h, S.settings.exportScale);
    toast(_t('smooth viewport AA를 적용해 내보내는 중…'));
    return { c: canvasOf(await R.aaRaster(raster, s, aaDist())), s };
  }
  async function exportImage(fmt, name) {
    const stt = App.state(), vst = S.vdoc ? S.vdoc.state() : null;
    await R.ensure(stt.order.map(id => stt.segs[id].src));
    const bg = App.background();
    // the raster segments composited at canvas resolution, AA at the export scale, the background under it and the
    // segObj segments (always on top) drawn over it at the same scale
    const base = document.createElement('canvas'); base.width = stt.w; base.height = stt.h;
    const bgc = base.getContext('2d');
    for (const x of [stt, vst]) if (x) R.drawState(bgc, x, { layer: 'base', smooth: 'pixel' });
    const img = bgc.getImageData(0, 0, stt.w, stt.h);
    const { c: aa, s } = await aaPicture({ w: stt.w, h: stt.h, data: img.data });
    const c = document.createElement('canvas'); c.width = stt.w * s; c.height = stt.h * s;
    const g = c.getContext('2d');
    if (bg) { g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); }
    g.drawImage(aa, 0, 0);
    g.setTransform(s, 0, 0, s, 0, 0);
    for (const x of [stt, vst]) if (x) R.drawState(g, x, { layer: 'top', scale: s });
    if (fmt === 'pdf') return download(name + '.pdf', Exchange.pdf(c, bg, s), 'application/pdf');
    const blob = await new Promise(res => c.toBlob(res, 'image/' + fmt, 0.92));
    if (!blob || (fmt === 'webp' && blob.type !== 'image/webp')) throw new Error(_t('이 브라우저는 {0} 형식으로 저장하지 못합니다', fmt));
    download(name + '.' + (fmt === 'jpeg' ? 'jpg' : fmt), blob);
  }
  /** a one-page PDF with the picture as JPEG (DCTDecode); scale: picture pixels per canvas pixel (the page keeps the
      canvas's own size, 0.75 pt per canvas pixel) */
  Exchange.pdf = function (canvas, bg, scale) {
    const tmp = document.createElement('canvas'); tmp.width = canvas.width; tmp.height = canvas.height;
    const g = tmp.getContext('2d'); g.fillStyle = bg || '#fff'; g.fillRect(0, 0, tmp.width, tmp.height); g.drawImage(canvas, 0, 0);
    const jpg = C.b64decode(tmp.toDataURL('image/jpeg', 0.92).split(',')[1]);
    const k = 0.75 / Math.max(1, scale || 1), W = tmp.width * k, Hh = tmp.height * k, enc = new TextEncoder();
    const objs = [], parts = [];
    let off = 0; const push = b => { parts.push(b); off += b.length; };
    push(enc.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'));
    const obj = (n, body, stream) => { objs[n] = off; push(enc.encode(`${n} 0 obj\n${body}\n`)); if (stream) { push(enc.encode('stream\n')); push(stream); push(enc.encode('\nendstream\n')); } push(enc.encode('endobj\n')); };
    const content = enc.encode(`q ${W.toFixed(2)} 0 0 ${Hh.toFixed(2)} 0 0 cm /Im0 Do Q`);
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${Hh.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
    obj(4, `<< /Type /XObject /Subtype /Image /Width ${tmp.width} /Height ${tmp.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>`, jpg);
    obj(5, `<< /Length ${content.length} >>`, content);
    const xref = off;
    push(enc.encode(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map(n => String(objs[n]).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
    return new Blob(parts, { type: 'application/pdf' });
  };
  const FORMATS = [['skbd', '.skbd (JSON)'], ['sbml', '.sbml (XML)'], ['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP'], ['pdf', 'PDF']];
  F.exportCanvas = async function () {
    const fmt = await D.choose(_t('캔버스 내보내기 형식'), FORMATS.map(([v, label]) => ({ label, value: v }))); if (!fmt) return;
    const name = safeName(App.canvasInfo().name);
    if (fmt === 'skbd' || fmt === 'sbml') return download(`${name}.${fmt}`, Exchange.encode(await Exchange.canvasDoc(), fmt), fmt === 'skbd' ? 'application/json' : 'application/xml');
    await exportImage(fmt, name);
  };
  async function exportRaster(kind, name, raster, meta) {
    const fmt = await D.choose(_t('내보내기 형식'), FORMATS.map(([v, label]) => ({ label, value: v }))); if (!fmt) return;
    if (fmt === 'skbd' || fmt === 'sbml') {
      const d = Object.assign(header(kind), { [kind]: meta, raster: C.encodeSource(raster) });
      return download(`${safeName(name)}.${fmt}`, Exchange.encode(d, fmt));
    }
    let c, s = 1;
    if (kind === 'segment') ({ c, s } = await aaPicture(raster)); // a segment: the smooth viewport AA at the export scale
    else c = canvasOf(raster);
    if (fmt === 'pdf') return download(safeName(name) + '.pdf', Exchange.pdf(c, '#fff', s));
    const blob = await new Promise(res => c.toBlob(res, 'image/' + fmt, 0.92));
    download(safeName(name) + '.' + (fmt === 'jpeg' ? 'jpg' : fmt), blob);
  }
  F.exportSegment = async function () {
    const { world, ids, state: stt } = selected(1, 'raster'); void world;
    await R.ensure([stt.segs[ids[0]].src]);
    const g = stt.segs[ids[0]];
    await exportRaster('segment', ids[0], rasterOfSeg(stt, ids[0]), { id: ids[0], canvas: S.cid, x: g.x, y: g.y, w: g.w, h: g.h });
  };
  F.exportSnippet = async function () {
    const c = await chooseSnippet(_t('내보낼 스니펫')); if (!c) return;
    const sn = await Net.get(`/snippets/${encodeURIComponent(c.store)}/${encodeURIComponent(c.name)}`);
    await exportRaster('snippet', sn.name, C.decodeSource(sn.src), { name: sn.name, store: c.store, comment: sn.comment || '', by: sn.by });
  };
  /** import: own formats (canvas, snippet; a segment comes in as a snippet); anything else only as an attachment segment */
  F.importFile = async function () {
    const f = await fileInput('.skbd,.sbml,image/*,application/pdf'); if (!f) return;
    const head = new Uint8Array(await f.slice(0, 64).arrayBuffer()), headText = new TextDecoder().decode(head);
    if (/\.(skbd|sbml)$/i.test(f.name) || /^\s*(\{|<\?xml|<sbml)/.test(headText)) {
      const d = Exchange.decode(await f.text());
      if (d.kind === 'canvas') {
        need('sys/canvas', 'import canvas');
        const c = await Net.post('/canvases/import', { doc: { canvas: d.canvas, sources: d.sources } }, { gzip: true });
        for (const id in d.sources || {}) R.sources.putText(id, d.sources[id]);
        if (d.virtual) S.vdocs[c.id] = H.Canvas.fromJSON(d.virtual, R.sources);
        await App.refreshCanvases(); await App.openCanvas(c.id); toast(_t('캔버스를 가져왔습니다: {0}', c.name)); return;
      }
      if (d.kind === 'snippet' || d.kind === 'segment') {
        const name = (d.snippet && d.snippet.name) || (d.segment && d.segment.id) || f.name.replace(/\.\w+$/, '');
        await Net.post('/snippets', { name, src: d.raster, comment: (d.snippet && d.snippet.comment) || (d.kind === 'segment' ? _t('세그먼트에서 가져옴') : '') });
        toast(_t('스니펫으로 가져왔습니다: {0}', name)); return;
      }
      if (d.kind === 'client') { App.apply(d.client.items.data || d.client.items); await App.openCanvas(S.cid || S.canvases[0].id); toast(_t('클라이언트 데이터를 불러왔습니다')); return; }
      throw new Error(_t('가져올 수 없는 종류: {0}', d.kind));
    }
    await F.placeObject(f, 'attachment');
  };
  /** a file as an object segment: segObj content or an attachment */
  F.placeObject = async function (file, role, world) {
    const data = new Uint8Array(await file.arrayBuffer()), mime = file.type || guessMime(file.name);
    let w = 96, hh = 96;
    if (role === 'attachment' && /^image\//.test(mime) && root.createImageBitmap) {
      try { const b = await createImageBitmap(new Blob([data], { type: mime })); const k = Math.min(1, 480 / Math.max(b.width, b.height)); w = Math.max(8, Math.round(b.width * k)); hh = Math.max(8, Math.round(b.height * k)); } catch (e) { /* icon size */ }
    }
    const [p] = await pick(_t('놓을 위치(좌측 상단)를 찍으세요'), 1);
    const id = App.newId();
    App.op(world || App.inkWorld(), id, 'NEW', [Math.round(p[0]), Math.round(p[1]), w, hh, { t: 'o', mime, name: file.name, role, data }]);
    return id;
  };
  function guessMime(name) {
    const ext = (/\.(\w+)$/.exec(name || '') || [])[1] || '';
    return ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', bmp: 'image/bmp', gif: 'image/gif', webp: 'image/webp', mp3: 'audio/mpeg', wav: 'audio/wav', opus: 'audio/opus', ogg: 'audio/ogg', wma: 'audio/x-ms-wma', mid: 'audio/midi', midi: 'audio/midi', m4a: 'audio/mp4', aac: 'audio/aac', mp4: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', avi: 'video/x-msvideo', webm: 'video/webm', txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown', xml: 'text/xml', pdf: 'application/pdf', plc: 'application/x-sboard-plc', js: 'text/javascript', ts: 'text/plain', json: 'application/json', html: 'text/html', c: 'text/plain', cpp: 'text/plain', py: 'text/plain', rs: 'text/plain', go: 'text/plain', sh: 'text/plain' })[ext.toLowerCase()] || 'application/octet-stream';
  }
  F.guessMime = guessMime;

  /* client data: the data storage model */
  Exchange.clientDoc = data => Object.assign(header('client'), { client: { instance: Net.inst, items: { data } } });
  Exchange.writeClientFile = async function (data) {
    const fh = S.fileHandle; if (!fh) return;
    const w = await fh.createWritable(); await w.write(Exchange.encode(Exchange.clientDoc(data), 'sbml')); await w.close();
  };
  F.storageChanged = async function () {
    if (st().storage === 'file') {
      if (root.showSaveFilePicker) {
        try {
          S.fileHandle = await root.showSaveFilePicker({ suggestedName: `sboard-${Net.inst}.sbml`, types: [{ description: 'sboard client data', accept: { 'application/xml': ['.sbml'] } }] });
          await SB.KV.set(`sb:${Net.inst}:file`, S.fileHandle);
          await Exchange.writeClientFile(App.collect()); toast(_t('클라이언트 데이터를 이 파일에 저장합니다: {0}', S.fileHandle.name));
        } catch (e) { toast(_t('파일을 고르지 않았습니다. 저장 버튼으로 sbml 파일을 내려받을 수 있습니다')); }
      } else toast(_t('이 브라우저는 파일 위치를 기억하지 못합니다. 저장 버튼으로 sbml 파일을 내려받으세요'));
    } else { S.fileHandle = null; await SB.KV.del(`sb:${Net.inst}:file`); }
    App.save();
  };
  /** file-oriented: read the remembered file again (needs a user gesture for the permission) */
  F.restoreClientFile = async function () {
    if (st().storage !== 'file') return false;
    const fh = await SB.KV.get(`sb:${Net.inst}:file`);
    if (!fh || !fh.getFile) return false;
    try {
      if (fh.queryPermission && (await fh.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await fh.requestPermission({ mode: 'readwrite' })) !== 'granted') return false;
      S.fileHandle = fh;
      const d = Exchange.decode(await (await fh.getFile()).text());
      if (d.kind === 'client') App.apply(d.client.items.data || d.client.items);
      return true;
    } catch (e) { return false; }
  };
  F.saveClientFile = async function () { await App.save(true); download(`sboard-${Net.inst}.sbml`, Exchange.encode(Exchange.clientDoc(App.collect()), 'sbml'), 'application/xml'); };
  F.loadClientFile = async function () {
    const f = await fileInput('.sbml,.skbd'); if (!f) return;
    const d = Exchange.decode(await f.text()); if (d.kind !== 'client') throw new Error(_t('클라이언트 데이터 파일이 아닙니다'));
    App.apply(d.client.items.data || d.client.items); await App.openCanvas(S.cid || S.canvases[0].id); App.save(); toast(_t('불러왔습니다'));
  };

  /* ---------------- calculator, graphs ---------------- */
  const Calc = root.SBCalc;
  F.calculator = function () {
    const input = h('input', { style: 'width:100%', placeholder: 'sin(pi/6) + 2^10' });
    const out = h('div', { style: 'font:20px ui-monospace,monospace;min-height:1.4em' });
    const hist = h('div', { style: 'font:13px ui-monospace,monospace;color:var(--muted);max-height:120px;overflow:auto' });
    let ans = 0;
    const angle = h('select', null, h('option', { value: 'rad' }, 'rad'), h('option', { value: 'deg' }, 'deg'));
    const run = () => {
      try { ans = Calc.evaluate(Calc.parse(input.value), { angle: angle.value, vars: { ans } }); out.textContent = '= ' + Calc.fmt(ans); hist.prepend(h('div', null, `${input.value} = ${Calc.fmt(ans)}`)); }
      catch (e) { out.textContent = e.message; }
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
    const fn = ['sin(', 'cos(', 'tan(', 'asin(', 'ln(', 'log(', 'sqrt(', 'exp(', 'abs(', 'pi', 'e', '^', '!', 'ans'].map(s => h('button', { onclick: () => { input.value += s; input.focus(); } }, s));
    const place = async () => { // the result as text on the canvas
      run(); D.closeDialog();
      const [p] = await pick(_t('결과를 놓을 위치를 찍으세요'), 1);
      const text = `${input.value} = ${Calc.fmt(ans)}`, size = +st().text.size || 32, m = document.createElement('canvas').getContext('2d');
      m.font = `${size}px system-ui, sans-serif`;
      const c = document.createElement('canvas'); c.width = Math.ceil(m.measureText(text).width) + 4; c.height = Math.ceil(size * 1.3);
      const g = c.getContext('2d'); g.font = m.font; g.textBaseline = 'top'; g.fillStyle = st().text.color; g.fillText(text, 2, 2);
      App.newInk(R.rasterOf(c), Math.round(p[0]), Math.round(p[1]));
    };
    D.openDialog(_t('공학 계산기'), h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, h('div', { class: 'row' }, input, angle, h('button', { class: 'primary', onclick: run }, '=')), out, h('div', { class: 'row' }, fn), SB.dialog.keyboard6(input), hist), [['닫기', null], [_t('캔버스에 놓기'), place, true]]);
  };
  F.graph = function () {
    const g = Object.assign({}, st().calc);
    const expr = h('input', { value: g.expr, style: 'flex:1' });
    const x0 = h('input', { type: 'number', value: g.xr[0], style: 'width:80px' }), x1 = h('input', { type: 'number', value: g.xr[1], style: 'width:80px' });
    const integ = h('input', { type: 'checkbox' }); integ.checked = !!g.integ;
    const a = h('input', { type: 'number', value: g.ab[0], step: 'any', style: 'width:80px' }), b = h('input', { type: 'number', value: g.ab[1], step: 'any', style: 'width:80px' });
    const w = h('input', { type: 'number', value: g.w, style: 'width:80px' }), hh = h('input', { type: 'number', value: g.h, style: 'width:80px' });
    const angle = h('select', null, h('option', { value: 'rad' }, 'rad'), h('option', { value: 'deg' }, 'deg')); angle.value = g.angle;
    const pv = h('canvas', { width: 360, height: 240, style: 'width:100%;border:1px solid var(--line);border-radius:8px;background:#fff' }), info = h('div', { style: 'font-size:13px;color:var(--muted)' });
    const opts = () => ({ expr: expr.value, angle: angle.value, xr: [+x0.value, +x1.value], integ: integ.checked, ab: [+a.value, +b.value] });
    const draw = () => { const c = pv.getContext('2d'); c.clearRect(0, 0, pv.width, pv.height); try { const r = Calc.renderGraph(c, pv.width, pv.height, opts()); info.textContent = r.integral != null ? `∫ = ${Calc.fmt(r.integral)}` : ''; } catch (e) { info.textContent = e.message; } };
    for (const el of [expr, x0, x1, integ, a, b, angle]) el.addEventListener('input', draw);
    const presets = h('div', { class: 'row' }, Calc.PRESETS.map(([label, e]) => h('button', { onclick: () => { expr.value = e; draw(); } }, label)));
    const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, h('div', { class: 'row' }, 'f(x) =', expr, angle), presets,
      h('div', { class: 'row' }, 'x:', x0, '…', x1), h('label', { class: 'row' }, integ, _t('적분 영역 색칠'), a, '…', b), pv, info, h('div', { class: 'row' }, _t('캔버스에 놓을 크기'), w, '×', hh));
    setTimeout(draw, 20);
    D.openDialog(_t('그래프 (graphing calc)'), body, [['닫기', null], [_t('캔버스에 놓기'), async () => {
      Object.assign(st().calc, opts(), { w: +w.value, h: +hh.value }); App.save();
      const [p] = await pick(_t('그래프를 놓을 좌측 상단을 찍으세요'), 1);
      const c = document.createElement('canvas'); c.width = Math.max(40, +w.value); c.height = Math.max(40, +hh.value);
      Calc.renderGraph(c.getContext('2d'), c.width, c.height, Object.assign(opts(), { color: st().brush.color }));
      App.newInk(R.rasterOf(c), Math.round(p[0]), Math.round(p[1]));
    }, true]]);
  };

  /* advas: the radius by a tapped point or a drawn circle is part of acosmosu (client/acosmosu.js), F.radiusPanel */

  /* ---------------- segObj ---------------- */
  /* documents: text, markdown, XML, pdf and any format it does not know. An uploaded document goes up as one of two:
       cached segObj  the file as it is, kept on the server; downloaded, then opened as a virtual segObj
       text segObj    the document's text in the canvas, shown as text (never rendered) and editable in witmed:
                      text and markdown as they are, XML as its source, an unknown format read as UTF-8 text, a PDF's
                      text taken out of its pages (only the text: no pictures or layout) */
  F.DOC_KINDS = { text: _t('텍스트'), markdown: _t('마크다운'), xml: 'XML', pdf: 'PDF', unknown: _t('알 수 없는 형식') };
  /** the document kind of a file, or null when it is not a document (an image, audio, video, a plc feed) */
  F.docKind = function (mime, name) {
    mime = String(mime || '').toLowerCase();
    if (mime === 'application/x-sboard-plc' || /\.plc$/i.test(name || '')) return null;
    const k = F.previewKind(mime, name);
    return k === 'none' ? 'unknown' : ['text', 'markdown', 'xml', 'pdf'].includes(k) ? k : null;
  };
  /** a PDF's text, as far as it can be taken out: the strings its pages show (Tj, TJ, ' and "), from plain or
      Flate-compressed content streams, a line for each line it moves to. Fonts that map glyphs without a Unicode
      table (common in CJK PDFs) give nothing readable, so the result can be empty */
  F.pdfText = async function (bytes) {
    const raw = Array.from(bytes, b => String.fromCharCode(b)).join(''), out = [];
    const inflate = async u8 => {
      if (typeof DecompressionStream !== 'function') return null;
      try { const st = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate')); return new Uint8Array(await new Response(st).arrayBuffer()); } catch (e) { return null; }
    };
    const re = /stream\r?\n/g; let m;
    while ((m = re.exec(raw))) {
      if (raw.slice(m.index - 3, m.index) === 'end') continue; // the end of a stream, not a start
      const start = m.index + m[0].length, end = raw.indexOf('endstream', start); if (end < 0) break;
      const dict = raw.slice(Math.max(0, raw.lastIndexOf('<<', m.index)), m.index);
      if (/\/Subtype\s*\/(Image|Form)|\/Type\s*\/(XRef|ObjStm|Metadata)|\/Length1/.test(dict)) { re.lastIndex = end; continue; }
      let body = Uint8Array.from(raw.slice(start, end).replace(/\r?\n$/, ''), c => c.charCodeAt(0));
      if (/FlateDecode/.test(dict)) { body = await inflate(body); if (!body) { re.lastIndex = end; continue; } }
      else if (/\/Filter/.test(dict)) { re.lastIndex = end; continue; }
      const t = pdfShown(Array.from(body, b => String.fromCharCode(b)).join(''));
      if (t.trim()) out.push(t.trim());
      re.lastIndex = end;
    }
    return out.join('\n\n');
  };
  function pdfShown(c) {
    let out = '', i = 0;
    const str = () => { // a (literal) string at c[i] == '('
      let d = 1, r = ''; i++;
      while (i < c.length && d) {
        const ch = c[i++];
        if (ch === '\\') {
          const n = c[i++];
          if (/[0-7]/.test(n)) { let o = n; while (o.length < 3 && /[0-7]/.test(c[i])) o += c[i++]; r += String.fromCharCode(parseInt(o, 8)); }
          else r += ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' })[n] || (n === '\r' || n === '\n' ? '' : n);
        } else if (ch === '(') { d++; r += ch; } else if (ch === ')') { d--; if (d) r += ch; } else r += ch;
      }
      return r;
    };
    const hexs = () => { const e = c.indexOf('>', i); const hx = c.slice(i + 1, e).replace(/\s+/g, ''); i = e + 1; let r = ''; for (let k = 0; k < hx.length; k += 2) r += String.fromCharCode(parseInt((hx.slice(k, k + 2) + '0').slice(0, 2), 16)); return r; };
    const dec = r => { // UTF-16BE with its mark, else one byte a character
      if (r.charCodeAt(0) === 0xfe && r.charCodeAt(1) === 0xff) { let u = ''; for (let k = 2; k + 1 < r.length; k += 2) u += String.fromCharCode(r.charCodeAt(k) << 8 | r.charCodeAt(k + 1)); return u; }
      return r;
    };
    let pend = [];
    while (i < c.length) {
      const ch = c[i];
      if (ch === '(') { pend.push(dec(str())); continue; }
      if (ch === '<' && c[i + 1] !== '<') { pend.push(dec(hexs())); continue; }
      if (ch === '[' || ch === ']') { i++; continue; }
      if (/\s/.test(ch)) { i++; continue; }
      let w = ''; while (i < c.length && !/[\s()<>\[\]\/]/.test(c[i])) w += c[i++];
      if (!w) { i++; continue; }
      if (w === 'Tj' || w === 'TJ') { out += pend.join(''); pend = []; }
      else if (w === "'" || w === '"') { out += '\n' + pend.join(''); pend = []; }
      else if (w === 'T*' || w === 'ET') { out += '\n'; pend = []; }
      else if (w === 'Td' || w === 'TD' || w === 'Tm') { if (!/\n$/.test(out) && out) out += '\n'; pend = []; }
      else if (!/^[-+.\d]+$/.test(w)) pend = [];
    }
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  }
  /** a document as a text segObj's content: { mime, name, data, warn } (throws when a PDF shows no text) */
  F.docAsText = async function (bytes, kind, name) {
    const C8 = C.utf8;
    if (kind === 'text' || kind === 'markdown') return { mime: kind === 'markdown' ? 'text/markdown' : (/^text\/|json|javascript/.test(guessMime(name)) ? guessMime(name) : 'text/plain'), name, data: bytes };
    const txtName = /\.txt$/i.test(name) ? name : name + '.txt';
    if (kind === 'pdf') {
      const t = await F.pdfText(bytes);
      if (!t.trim()) throw new Error(_t('이 PDF에서 글자를 꺼내지 못했습니다 (그림으로 된 PDF이거나 글꼴에 유니코드 표가 없습니다). cached segObj로 올려 보세요'));
      return { mime: 'text/plain', name: txtName, data: C8.encode(t) };
    }
    const text = new TextDecoder('utf-8').decode(bytes); // XML as its source; an unknown format read as text
    let bad = 0; for (const ch of text) if (ch === '\ufffd' || ch === '\u0000') bad++;
    const warn = text.length && bad / text.length > 0.05 ? _t('글자로 읽을 수 없는 부분이 {0}% 있습니다. 바이너리 파일이면 cached segObj가 맞습니다', Math.round(bad * 100 / text.length)) : null;
    return { mime: 'text/plain', name: txtName, data: C8.encode(text.replace(/\u0000/g, '')), warn };
  };
  /** asks how a document goes up: 'text', 'cached' or null (cancelled) */
  F.askDocUpload = async function (file, kind) {
    const what = {
      text: _t('글 그대로 캔버스에 둡니다. witmed로 편집할 수 있습니다.'),
      markdown: _t('마크다운 글 그대로 캔버스에 둡니다. witmed로 편집할 수 있습니다.'),
      xml: _t('XML 소스를 글로 보여 줍니다 (렌더링하지 않음). 이름 끝에 .txt가 붙습니다.'),
      pdf: _t('PDF 페이지의 글자만 꺼내 글로 둡니다. 그림과 배치는 빠지고, 글자를 꺼내지 못하는 PDF도 있습니다.'),
      unknown: _t('파일을 UTF-8 글로 읽습니다. 바이너리 파일이면 글자가 깨집니다.'),
    }[kind];
    const info = App.canvasInfo(), limit = info && info.segObj && info.segObj.limit;
    const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
      h('div', null, h('b', null, file.name), ' · ', F.DOC_KINDS[kind], ' · ', file.size + ' B'),
      h('div', null, h('b', null, _t('텍스트 segObj: ')), what),
      h('div', null, h('b', null, _t('cached segObj: ')), _t('파일을 그대로 서버에 둡니다. 내려받은 뒤 가상 segObj로 불러와 연결 앱으로 엽니다.')),
      limit ? h('div', { style: 'font-size:12px;color:var(--muted)' }, _t('텍스트가 캔버스 용량 제한({0} B)을 넘으면 cached segObj가 됩니다', limit)) : null);
    return D.openDialog(_t('문서 올리기: {0}', F.DOC_KINDS[kind]), body, [[_t('취소'), null], [_t('cached segObj'), 'cached'], [_t('텍스트 segObj'), 'text', true]]);
  };
  /** places an uploaded document as it was chosen ('text' or 'cached'); o.name, o.at. -> the segment id */
  F.placeDoc = async function (file, as, o) {
    o = o || {};
    const info = App.canvasInfo(); if (!info || !info.segObj) throw new Error(_t('segObj가 켜진 캔버스에서만 만들 수 있습니다'));
    const mime = file.type || guessMime(file.name), kind = F.docKind(mime, file.name) || 'unknown';
    let name = String(o.name || '').trim() || file.name;
    if (!/\.\w+$/.test(name)) name += ((/\.\w+$/.exec(file.name) || [''])[0]);
    if (as === 'cached') { const id = await F.placeCached(file, name, mime, o.at); toast(_t('cached segObj로 올렸습니다. 내려받은 뒤 가상 segObj로 불러올 수 있습니다')); return id; }
    const t = await F.docAsText(new Uint8Array(await file.arrayBuffer()), kind, name);
    if (t.warn) toast(t.warn);
    const limit = info.segObj.limit;
    if (limit && t.data.length > limit) {
      const id = await F.placeCached(new Blob([t.data], { type: t.mime }), t.name, t.mime, o.at);
      toast(_t('텍스트가 용량 제한을 넘어 cached segObj로 등록했습니다')); return id;
    }
    const p = o.at || (await pick(_t('놓을 위치(좌측 상단)를 찍으세요'), 1))[0], id = App.newId();
    App.op('main', id, 'NEW', [Math.round(p[0]), Math.round(p[1]), 96, 96, { t: 'o', mime: t.mime, name: t.name, role: 'segobj', data: t.data }]);
    if (S.settings.objMode) App.objSelect(id);
    return id;
  };
  const SEGOBJ_TYPES = /^(image\/(jpeg|png|bmp|gif|webp)|audio\/(mpeg|wav|x-wav|opus|ogg|x-ms-wma|midi|mid|aac|mp4|x-m4a)|video\/(mp4|quicktime|x-matroska|x-msvideo|webm)|text\/(plain|markdown|xml|html|javascript)|application\/(xml|pdf|json|x-sboard-plc))$/;
  F.objUpload = async function () {
    const f = await fileInput(''); if (!f) return;
    const info = App.canvasInfo(); if (!info || !info.segObj) throw new Error(_t('segObj가 켜진 캔버스에서만 만들 수 있습니다'));
    const limit = info.segObj.limit, mime = f.type || guessMime(f.name);
    // a document (text, markdown, XML, pdf, or a format it does not know): a cached segObj or a text segObj, as chosen
    const doc = F.docKind(mime, f.name);
    if (doc) { const as = await F.askDocUpload(f, doc); if (!as) return; await F.placeDoc(f, as); return; }
    if ((limit && f.size > limit) || !SEGOBJ_TYPES.test(mime)) {
      // over the limit (or a format segObj does not show): a cached segObj, the file kept on the server
      await F.placeCached(f, f.name, mime);
      toast(_t('용량 제한을 넘거나 지원하지 않는 형식이라 cached segObj로 등록했습니다. 내려받은 뒤 가상 segObj로 불러올 수 있습니다')); return;
    }
    await F.placeObject(f, 'segobj', 'main');
  };
  /** a cached segObj: a segObj over the canvas's size limit. The file is kept on the server (data/vobj/), and its
      segment, a small reference to that file, is a segment of the canvas, committed with it. It opens only as a
      virtual segObj, after this client has downloaded it. */
  const cachedRef = (canvas, r) => enc(JSON.stringify({ canvas, id: r.id, size: r.size }));
  F.placeCached = async function (file, name, mime, at) {
    const r = await Net.api('POST', `/canvases/${S.cid}/cached?name=${encodeURIComponent(name)}&mime=${encodeURIComponent(mime)}`, file);
    const p = at || (await pick(_t('cached segObj를 놓을 위치를 찍으세요'), 1))[0], id = App.newId();
    App.op('main', id, 'NEW', [Math.round(p[0]), Math.round(p[1]), 96, 96, { t: 'o', mime, name, role: 'cached', data: cachedRef(S.cid, r) }]);
    return id;
  };
  /** a segObj's content as it is saved: past the canvas's size limit it becomes a cached segObj from then on */
  async function segObjSource(world, src) {
    const info = App.canvasInfo(), limit = info && info.segObj && info.segObj.limit;
    if (world !== 'main' || src.role !== 'segobj' || !limit || src.data.length <= limit) return src;
    const r = await Net.api('POST', `/canvases/${S.cid}/cached?name=${encodeURIComponent(src.name)}&mime=${encodeURIComponent(src.mime)}`, new Blob([src.data], { type: src.mime }));
    toast(_t('용량 제한을 넘어 cached segObj로 등록했습니다. 내려받은 뒤 가상 segObj로 불러올 수 있습니다'));
    return { t: 'o', mime: src.mime, name: src.name, role: 'cached', data: cachedRef(S.cid, r) };
  }
  F.segObjSource = segObjSource;
  /* segObj 만들기: a format, and a file to upload if wanted. Without a file a segObj starts empty in that format: an
     empty text, a markdown heading, {} for JSON, an empty XML root, an empty plc feed, a blank white image, a blank
     PDF page. Audio and video can't start empty, so they take a file. */
  const enc = s => C.utf8.encode(s);
  F.OBJ_FORMATS = [
    { key: 'text', group: 'doc', label: _t('텍스트'), icon: '📄', mime: 'text/plain', ext: 'txt', family: /^text\/plain$/, empty: () => enc('') },
    { key: 'markdown', group: 'doc', label: _t('마크다운'), icon: '📝', mime: 'text/markdown', ext: 'md', family: /^text\/markdown$/, empty: () => enc('# \n') },
    { key: 'xml', group: 'doc', label: _t('XML (내려받기만)'), icon: '⟨⟩', mime: 'application/xml', ext: 'xml', family: /^(application|text)\/xml$/, empty: () => enc('<?xml version="1.0" encoding="UTF-8"?>\n<root/>\n') },
    { key: 'pdf', group: 'doc', label: 'PDF', icon: '📕', mime: 'application/pdf', ext: 'pdf', family: /^application\/pdf$/, empty: () => F.blankPdf() },
    { key: 'other', group: 'doc', label: _t('기타 문서 (파일 필요)'), icon: '📎', mime: 'application/octet-stream', ext: 'txt', family: /^/, empty: null },
    { key: 'json', group: 'data', label: 'JSON', icon: '{}', mime: 'application/json', ext: 'json', family: /^application\/json$/, empty: () => enc('{}\n') },
    { key: 'javascript', group: 'data', label: 'JavaScript', icon: 'JS', mime: 'text/javascript', ext: 'js', family: /^text\/javascript$/, empty: () => enc('') },
    { key: 'plc', group: 'data', label: _t('plc 피드'), icon: '🗂', mime: 'application/x-sboard-plc', ext: 'plc', family: /^application\/x-sboard-plc$/, empty: () => enc(JSON.stringify({ posts: [] })) },
    { key: 'image', group: 'media', label: _t('이미지'), icon: '🖼', mime: 'image/png', ext: 'png', family: /^image\/(jpeg|png|bmp|gif|webp)$/, empty: () => root.SBRaster.encodePNG(root.SBRaster.filled(256, 256, [255, 255, 255, 255])) },
    { key: 'audio', group: 'media', label: _t('오디오 (파일 필요)'), icon: '🎵', mime: 'audio/mpeg', ext: 'mp3', family: /^audio\//, empty: null },
    { key: 'video', group: 'media', label: _t('비디오 (파일 필요)'), icon: '🎬', mime: 'video/mp4', ext: 'mp4', family: /^video\//, empty: null },
  ];
  F.OBJ_GROUPS = [['doc', _t('문서')], ['data', _t('데이터·피드')], ['media', _t('미디어')]];
  /** one blank A4 page */
  F.blankPdf = function () {
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>'];
    let out = '%PDF-1.4\n'; const offs = [];
    objs.forEach((b, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${b}\nendobj\n`; });
    const x = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
    return enc(out);
  };
  /** the work of segObj 만들기: format (a key of OBJ_FORMATS), name, file (optional), at ([x, y], else a point request).
      An uploaded file over the canvas's size limit becomes a virtual segObj, as with 파일 올리기. Returns the segment id. */
  F.objMake = async function (o) {
    const fmt = F.OBJ_FORMATS.find(f => f.key === o.format); if (!fmt) throw new Error(_t('형식을 고르세요'));
    const info = App.canvasInfo(); if (!info || !info.segObj) throw new Error(_t('segObj가 켜진 캔버스에서만 만들 수 있습니다'));
    const file = o.file || null;
    let mime = fmt.mime, data, name = String(o.name || '').trim() || (file ? file.name : 'new.' + fmt.ext);
    if (file && fmt.group === 'doc') { // a document file: a text segObj (default) or a cached segObj
      const fm = file.type || guessMime(file.name), kind = F.docKind(fm, file.name);
      if (fmt.key !== 'other' && !fmt.family.test(fm) && kind !== fmt.key) throw new Error(_t('고른 형식({0})과 파일 형식({1})이 다릅니다', fmt.label, fm));
      return F.placeDoc(file, o.as === 'cached' ? 'cached' : 'text', { name: o.name, at: o.at });
    }
    if (file) {
      const fm = file.type || guessMime(file.name);
      if (!fmt.family.test(fm)) throw new Error(_t('고른 형식({0})과 파일 형식({1})이 다릅니다', fmt.label, fm));
      mime = fm;
      if (!/\.\w+$/.test(name)) name += '.' + ((/\.(\w+)$/.exec(file.name) || [])[1] || fmt.ext);
      const limit = info.segObj.limit;
      if (limit && file.size > limit) {
        const id = await F.placeCached(file, name, mime, o.at);
        toast(_t('용량 제한을 넘어 cached segObj로 등록했습니다. 내려받은 뒤 가상 segObj로 불러올 수 있습니다')); return id;
      }
      data = new Uint8Array(await file.arrayBuffer());
    } else {
      if (!fmt.empty) throw new Error(_t('{0} 형식은 올릴 파일이 있어야 합니다', fmt.label));
      data = fmt.empty();
      if (!/\.\w+$/.test(name)) name += '.' + fmt.ext;
    }
    const p = o.at || (await pick(_t('놓을 위치(좌측 상단)를 찍으세요'), 1))[0], id = App.newId();
    App.op('main', id, 'NEW', [Math.round(p[0]), Math.round(p[1]), 96, 96, { t: 'o', mime, name, role: 'segobj', data }]);
    if (S.settings.objMode) App.objSelect(id);
    return id;
  };
  /** segObj 만들기: the dialog (format tiles, a name, a file to upload if wanted), then objMake */
  F.objCreate = async function (at) {
    const info = App.canvasInfo(); if (!info || !info.segObj) { toast(_t('segObj가 켜진 캔버스에서만 만들 수 있습니다. 캔버스를 만들 때 segObj 지원을 켜세요')); return null; }
    let fmt = F.OBJ_FORMATS[0], file = null, as = 'text';
    const name = h('input', { placeholder: _t('비우면 new.{0}', fmt.ext), style: 'width:100%' });
    const tiles = h('div', { style: 'display:flex;flex-direction:column;gap:6px' });
    const fileLb = h('span', { style: 'color:var(--muted)' }, _t('파일 없음 (빈 segObj)'));
    // a document file goes up as a text segObj or a cached segObj
    const asRow = h('div', { class: 'row', style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' });
    const drawAs = () => {
      const show = !!file && fmt.group === 'doc';
      asRow.style.display = show ? 'flex' : 'none';
      asRow.replaceChildren(h('b', null, _t('올리는 방식')),
        h('button', { class: as === 'text' ? 'on' : '', onclick: () => { as = 'text'; drawAs(); } }, _t('텍스트 segObj')),
        h('button', { class: as === 'cached' ? 'on' : '', onclick: () => { as = 'cached'; drawAs(); } }, _t('cached segObj')),
        h('span', { style: 'font-size:12px;color:var(--muted)' }, as === 'text' ? _t('글로 캔버스에 둡니다 (XML은 소스, PDF는 꺼낸 글자, 알 수 없는 형식은 UTF-8 글)') : _t('파일 그대로 서버에 둡니다 (내려받은 뒤 가상 segObj)')));
    };
    const drawTiles = () => tiles.replaceChildren(...F.OBJ_GROUPS.map(([g, gl]) => h('div', null, h('div', { style: 'font-size:12px;color:var(--muted);margin:2px 0' }, gl),
      h('div', { class: 'grid', style: 'display:grid;grid-template-columns:repeat(3,1fr);gap:6px' }, F.OBJ_FORMATS.filter(f => f.group === g).map(f => h('button', { class: f === fmt ? 'on' : '', onclick: () => { fmt = f; name.placeholder = file ? file.name : _t('비우면 new.{0}', f.ext); drawTiles(); drawAs(); } }, f.icon + ' ' + f.label))))));
    drawTiles();
    const pickFile = h('button', { onclick: async () => { const f = await fileInput(fmt.key === 'image' ? 'image/*' : fmt.key === 'audio' ? 'audio/*' : fmt.key === 'video' ? 'video/*' : ''); if (!f) return; file = f; fileLb.textContent = f.name + ' · ' + f.size + ' B'; name.placeholder = f.name; drawAs(); } }, _t('올릴 파일 고르기 (선택)'));
    const dropFile = h('button', { onclick: () => { file = null; fileLb.textContent = _t('파일 없음 (빈 segObj)'); name.placeholder = _t('비우면 new.{0}', fmt.ext); drawAs(); } }, _t('파일 빼기'));
    drawAs();
    const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
      h('b', null, _t('형식')), tiles, h('b', null, _t('이름')), name,
      h('b', null, _t('올릴 파일')), h('div', { class: 'row', style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, pickFile, dropFile, fileLb), asRow,
      at ? h('div', { style: 'font-size:12px;color:var(--muted)' }, _t('누른 자리({0}, {1})에 만듭니다', at[0], at[1])) : null);
    const ok = await D.openDialog(_t('segObj 만들기'), body, [[_t('취소'), null], [_t('만들기'), () => true, true]]);
    if (!ok) return null;
    try { return await F.objMake({ format: fmt.key, name: name.value, file, at, as }); } catch (e) { toast(e.message); return null; }
  };
  F.plcNew = async function () {
    const name = await D.askText(_t('plc 이름'), 'feed'); if (!name) return;
    const [p] = await pick(_t('놓을 위치를 찍으세요'), 1);
    App.op('main', App.newId(), 'NEW', [Math.round(p[0]), Math.round(p[1]), 96, 96, { t: 'o', mime: 'application/x-sboard-plc', name: name.trim() + '.plc', role: 'segobj', data: C.utf8.encode(JSON.stringify({ posts: [] })) }]);
  };
  F.vobjList = async function () {
    const r = await Net.get(`/canvases/${S.cid}/cached`);
    if (!r.files.length) { toast(_t('cached segObj 파일이 없습니다')); return; }
    const f = await D.choose(_t('cached segObj (서버에 저장된 파일)'), r.files.map(x => ({ label: x.name, desc: `${x.mime} · ${x.size} B`, value: x }))); if (!f) return;
    await cachedOpen({ canvas: S.cid, id: f.id }, f.name, f.mime);
  };
  /* cached segObj -> virtual segObj. The cached file stays on the server. Once this client has downloaded it, it can
     be loaded as a virtual segObj: a local virtual segment (never committed) for the downloaded copy, with its path
     (for the preview, read from that copy) and its linked app (an app link such as vscode://file/{path}). That record
     (S.vlocal) is client data, kept by the data storage model (browser cache or the sbml file); a file handle the
     browser can keep goes to the browser cache only. */
  const vkey = ref => `${ref.canvas}/${ref.id}`;
  const vhKey = ref => `sb:${Net.inst}:vh:${vkey(ref)}`;
  const extOf = name => (/\.([a-z0-9]{1,10})$/i.exec(name || '') || [, ''])[1].toLowerCase();
  F.vobjLocal = ref => S.vlocal[vkey(ref)] || null;
  function vlocalSet(ref, patch) { S.vlocal[vkey(ref)] = Object.assign({}, S.vlocal[vkey(ref)] || {}, patch); App.save(); return S.vlocal[vkey(ref)]; }
  /** the server's record of the file (name, size, when it was last uploaded) */
  async function vobjRecord(ref) { const r = await Net.get(`/canvases/${ref.canvas}/cached`); return r.files.find(x => x.id === ref.id) || null; }
  /** downloads the file and records it; where the browser lets the user choose the place, that place is kept */
  F.vobjDownload = async function (ref, name, mime) {
    const r = await Net.api('GET', `/canvases/${ref.canvas}/cached/${ref.id}`, undefined, { raw: true });
    const blob = await r.blob(), rec = await vobjRecord(ref).catch(() => null);
    let handle = null;
    if (root.showSaveFilePicker) {
      try { handle = await root.showSaveFilePicker({ suggestedName: name }); const w = await handle.createWritable(); await w.write(blob); await w.close(); }
      catch (e) { if (e && e.name === 'AbortError') return null; handle = null; }
    }
    if (!handle) download(name, blob);
    if (handle) await SB.KV.set(vhKey(ref), handle);
    return vlocalSet(ref, { downloaded: Date.now(), name, mime, size: blob.size, serverAt: rec ? rec.at : null, local: handle ? handle.name : null });
  };
  /** the downloaded copy's path, as the user gives it (browsers never tell a page where a file was saved) */
  F.vobjSetPath = async function (ref) {
    const l = F.vobjLocal(ref); if (!l || !l.downloaded) { toast(_t('먼저 내려받아야 경로를 지정할 수 있습니다')); return null; }
    const v = await D.askText(_t('내려받은 파일의 경로 (예: C:\\Users\\나\\Downloads\\{0})', l.name), l.path || '', { keyboard: false, hint: _t('외부 앱 연결에 씁니다. 미리보기는 "로컬 파일 고르기"로 그 파일을 고르면 됩니다') });
    if (v == null) return null;
    return vlocalSet(ref, { path: v.trim() || null });
  };
  /** points at the downloaded copy on this device (kept where the browser allows: a file handle) */
  F.vobjPickLocal = async function (ref) {
    const l = F.vobjLocal(ref); if (!l || !l.downloaded) { toast(_t('먼저 내려받아야 경로를 지정할 수 있습니다')); return null; }
    let file = null;
    if (root.showOpenFilePicker) {
      try { const [hd] = await root.showOpenFilePicker({ multiple: false }); await SB.KV.set(vhKey(ref), hd); file = await hd.getFile(); }
      catch (e) { if (e && e.name === 'AbortError') return null; }
    }
    if (!file) file = await fileInput('');
    if (!file) return null;
    vlocalSet(ref, { local: file.name });
    return file;
  };
  /** the downloaded copy's bytes: the kept handle, else the user picks the file now */
  async function vobjLocalFile(ref) {
    const hd = await SB.KV.get(vhKey(ref));
    if (hd && hd.getFile) {
      try {
        if (hd.queryPermission && (await hd.queryPermission({ mode: 'read' })) !== 'granted' && (await hd.requestPermission({ mode: 'read' })) !== 'granted') throw new Error('denied');
        return await hd.getFile();
      } catch (e) { /* moved, or no permission: pick it */ }
    }
    return F.vobjPickLocal(ref);
  }
  /** the preview, read from the downloaded copy on this device (the server's file is not fetched for it) */
  F.vobjPreview = async function (ref, name, mime) {
    const l = F.vobjLocal(ref); if (!l || !l.downloaded) { toast(_t('먼저 내려받아야 미리보기를 볼 수 있습니다')); return; }
    const f = await vobjLocalFile(ref); if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    const note = l.size != null && bytes.length !== l.size ? _t(' · 내려받은 파일과 크기가 다릅니다') : '';
    viewer(name + ' (' + _t('로컬 사본') + note + ')', previewOf(bytes, f.type || mime, name), [h('button', { onclick: () => vobjOpen(ref, name, mime) }, _t('돌아가기'))]);
  };
  /** opens the downloaded copy in an app on this device, through the app's link (vscode://file/{path} and the like);
      the link is remembered per file type */
  F.vobjExternal = async function (ref, name) {
    let l = F.vobjLocal(ref); if (!l || !l.downloaded) { toast(_t('먼저 내려받아야 외부 앱으로 연결할 수 있습니다')); return; }
    if (!l.path) { l = await F.vobjSetPath(ref); if (!l || !l.path) return; }
    const ext = extOf(name), links = S.settings.appLinks || (S.settings.appLinks = {});
    let tpl = l.appLink || links[ext];
    if (!tpl) { tpl = await F.vobjSetApp(ref, name); if (tpl == null) return; }
    if (!tpl || !/^[a-z][a-z0-9+.-]*:/i.test(tpl) || /^(javascript|data|vbscript):/i.test(tpl)) {
      try { await navigator.clipboard.writeText(l.path); toast(_t('경로를 복사했습니다. 탐색기나 앱에서 붙여 넣으세요')); } catch (e) { toast(l.path, 8000); }
      return;
    }
    const a = h('a', { href: F.vobjAppUrl(tpl, l.path), rel: 'noopener' }); document.body.append(a); a.click(); a.remove(); // the browser asks before it opens the app
  };
  /** the linked app of this virtual segObj: an app link with {path}; '' copies the path instead; null: cancelled.
      Also remembered for its file type, as the default of the next ones. */
  F.vobjSetApp = async function (ref, name) {
    const l = F.vobjLocal(ref); if (!l || !l.downloaded) { toast(_t('먼저 내려받아야 연결 앱을 지정할 수 있습니다')); return null; }
    const ext = extOf(name), links = S.settings.appLinks || (S.settings.appLinks = {});
    const v = await D.askText(_t('.{0} 파일을 열 앱의 링크 ({path} 자리에 경로가 들어갑니다)', ext || '?'), l.appLink || links[ext] || '', { keyboard: false, hint: _t('예: vscode://file/{path} · obsidian://open?path={path} · 앱이 등록한 링크 형식을 쓰세요. 비우면 경로만 복사합니다') });
    if (v == null) return null;
    const tpl = v.trim();
    if (tpl) links[ext] = tpl;
    vlocalSet(ref, { appLink: tpl || null });
    return tpl;
  };
  /** an app link with the path in it (forward slashes, URL-escaped) */
  F.vobjAppUrl = (tpl, path) => tpl.split('{path}').join(encodeURI(String(path).replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F'));
  F.vobjForgetLocal = async function (ref) { delete S.vlocal[vkey(ref)]; await SB.KV.del(vhKey(ref)); App.save(); };
  const when = t => t ? new Date(t).toLocaleString() : '-';
  const infoTable = rows => h('table', null, rows.map(([k, v]) => h('tr', null, h('th', { style: 'text-align:left;padding-right:12px' }, k), h('td', null, v))));
  /** loads a downloaded cached segObj as a virtual segObj: a local virtual segment (this device only) */
  F.vobjLoad = async function (ref, name, mime, at) {
    const l = F.vobjLocal(ref); if (!l || !l.downloaded) { toast(_t('먼저 내려받아야 가상 segObj로 불러올 수 있습니다')); return null; }
    const p = at || (await pick(_t('가상 segObj를 놓을 위치를 찍으세요'), 1))[0], id = App.newId();
    App.op('virtual', id, 'NEW', [Math.round(p[0]), Math.round(p[1]), 96, 96, { t: 'o', mime, name, role: 'vobj', data: enc(JSON.stringify(ref)) }]);
    App.changed && App.changed();
    return id;
  };
  /** a cached segObj: the server's file; download, then load as a virtual segObj */
  async function cachedOpen(ref, name, mime) {
    const rec = await vobjRecord(ref).catch(() => null), l = F.vobjLocal(ref), done = l && l.downloaded;
    const stale = done && rec && l.serverAt && rec.at > l.serverAt;
    const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px;padding:12px' },
      h('div', null, _t('cached segObj는 캔버스의 용량 제한을 넘어 서버에 저장된 segObj입니다. 내려받은 뒤에만 가상 segObj로 불러와 이 기기에서 열 수 있습니다.')),
      stale ? h('div', { class: 'err' }, _t('내려받은 뒤 서버 파일이 바뀌었습니다. 다시 내려받으세요')) : null,
      infoTable([[_t('서버 파일'), rec ? `${rec.mime} · ${rec.size} B · ${when(rec.at)}` : _t('(서버에 없음)')], [_t('내려받음'), done ? when(l.downloaded) : _t('아직 안 받음')]]));
    const again = fn => async () => { try { await fn(); } catch (e) { toast(e.message); } cachedOpen(ref, name, mime); };
    viewer(name + ' (cached segObj)', body, [
      h('button', { onclick: again(() => F.vobjDownload(ref, name, mime)) }, done ? _t('다시 내려받기') : _t('내려받기')),
      done ? h('button', { class: 'primary', onclick: async () => { try { document.getElementById('viewer').classList.add('hidden'); const id = await F.vobjLoad(ref, name, mime); if (id) toast(_t('가상 segObj로 불러왔습니다. 열어서 경로와 연결 앱을 지정할 수 있습니다')); } catch (e) { toast(e.message); } } }, _t('가상 segObj로 불러오기')) : null,
      h('button', { onclick: again(async () => { const f = await fileInput(''); if (!f) return; await Net.api('POST', `/canvases/${ref.canvas}/cached?id=${ref.id}&name=${encodeURIComponent(f.name)}&mime=${encodeURIComponent(f.type || guessMime(f.name))}`, f); toast(_t('파일을 교체했습니다')); }) }, _t('파일 교체')),
    ]);
  }
  /** a virtual segObj (local): the downloaded copy of a cached segObj, its path and its linked app */
  async function vobjOpen(ref, name, mime) {
    const l = F.vobjLocal(ref), rec = await vobjRecord(ref).catch(() => null);
    const stale = l && l.downloaded && rec && l.serverAt && rec.at > l.serverAt;
    const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px;padding:12px' },
      h('div', null, _t('가상 segObj는 이 기기에만 있는 세그먼트입니다. 내려받은 사본의 경로를 지정해 미리보기를 보거나, 연결 앱으로 열 수 있습니다.')),
      stale ? h('div', { class: 'err' }, _t('내려받은 뒤 서버 파일이 바뀌었습니다. 다시 내려받으세요')) : null,
      infoTable([[_t('내려받음'), l && l.downloaded ? when(l.downloaded) : _t('아직 안 받음')], [_t('로컬 파일'), l && l.local || '-'], [_t('경로'), l && l.path || '-'], [_t('연결 앱'), l && l.appLink || (S.settings.appLinks || {})[extOf(name)] || '-']]));
    const again = fn => async () => { try { await fn(); } catch (e) { toast(e.message); } vobjOpen(ref, name, mime); };
    const done = l && l.downloaded;
    viewer(name + ' (' + _t('가상 segObj') + ')', body, done ? [
      h('button', { onclick: () => F.vobjPreview(ref, name, mime).catch(e => toast(e.message)) }, _t('미리보기 (로컬 사본)')),
      h('button', { onclick: again(() => F.vobjPickLocal(ref)) }, _t('로컬 파일 고르기')),
      h('button', { onclick: again(() => F.vobjSetPath(ref)) }, _t('경로 지정')),
      h('button', { onclick: again(() => F.vobjSetApp(ref, name)) }, _t('연결 앱 지정')),
      h('button', { onclick: () => F.vobjExternal(ref, name).catch(e => toast(e.message)) }, _t('외부 앱으로 열기')),
      h('button', { onclick: again(() => F.vobjDownload(ref, name, mime)) }, _t('다시 내려받기')),
    ] : [h('button', { onclick: again(() => F.vobjDownload(ref, name, mime)) }, _t('내려받기'))]);
  }
  function viewer(title, body, buttons) {
    const v = document.getElementById('viewer');
    v.replaceChildren(h('div', { class: 'bar' }, h('b', null, title), buttons || [], h('button', { onclick: () => { v.classList.add('hidden'); v.replaceChildren(); } }, _t('닫기'))), h('div', { class: 'body' }, body));
    v.classList.remove('hidden');
  }
  /* segObj previews: images and documents (text, markdown, pdf) are previewed; XML documents (and the markup kinds that
     are XML or behave like it: html, xhtml, svg, xsl, rss, atom) are only downloaded, for security; audio and video play. */
  const XML_EXT = /\.(xml|html?|xhtml|svg|xsl|xslt|rss|atom|plist|xaml|kml|gpx)$/i;
  F.previewKind = function (mime, name) {
    mime = String(mime || '').toLowerCase();
    if (/xml|html|svg/.test(mime) || XML_EXT.test(name || '')) return 'xml';
    if (/^image\//.test(mime)) return 'image';
    if (mime === 'application/pdf') return 'pdf';
    if (mime === 'text/markdown' || /\.(md|markdown)$/i.test(name || '')) return 'markdown';
    if (/^text\/|json|javascript/.test(mime) || /\.(txt|js|ts|c|cpp|h|cs|m|java|kt|rs|zig|pl|go|sh|bash|zsh|py|json)$/i.test(name || '')) return 'text';
    if (/^audio\//.test(mime)) return 'audio';
    if (/^video\//.test(mime)) return 'video';
    return 'none';
  };
  function previewOf(data, mime, name) {
    const kind = F.previewKind(mime, name);
    if (kind === 'xml') return h('div', null, _t('XML 문서는 보안을 위해 미리보기 없이 내려받기만 할 수 있습니다.'));
    if (kind === 'text' || kind === 'markdown') return h('pre', { style: 'white-space:pre-wrap' }, C.utf8.decode(data)); // shown as text, never rendered
    if (kind === 'none') return h('div', null, _t('미리보기를 지원하지 않는 형식입니다. 내려받아 외부 앱으로 여세요.'));
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    if (kind === 'image') return h('img', { src: url, alt: name });
    if (kind === 'pdf') return h('iframe', { src: url, title: name, style: 'height:80vh' });
    if (kind === 'audio') return h('audio', { src: url, controls: true });
    return h('video', { src: url, controls: true });
  }
  /** replaces an object segment's content: a new segment at the same place, the old one removed (both in history) */
  function replaceObject(world, id, src) {
    const g = App.state(world).segs[id], nid = App.newId();
    App.op(world, nid, 'NEW', [g.x, g.y, g.w, g.h, src]); App.op(world, id, 'DEL', []);
    S.sel = S.sel.map(x => x === id ? nid : x);
    return nid;
  }
  F.openSegment = async function (id) {
    const world = App.worldOf(id), g = App.state(world).segs[id];
    if (g.k !== 'o') { toast(_t('세그먼트 {0}: {1},{2} {3}×{4}', id, g.x, g.y, g.w, g.h)); return; }
    await R.ensure([g.src]);
    const s = R.sources.get(g.src); if (!s) { toast(_t('받아오는 중입니다')); return; }
    if (s.role === 'cached') { const ref = JSON.parse(C.utf8.decode(s.data)); return cachedOpen(ref, s.name, s.mime); }
    if (s.role === 'vobj') { const ref = JSON.parse(C.utf8.decode(s.data)); return vobjOpen(ref, s.name, s.mime); }
    if (s.mime === 'application/x-sboard-plc') return plcOpen(world, id, s);
    const kind = F.previewKind(s.mime, s.name), dl = h('button', { onclick: () => download(s.name, new Blob([s.data], { type: 'application/octet-stream' })) }, _t('내려받기'));
    const edit = (kind === 'text' || kind === 'markdown') && SB.WitmedView ? h('button', { onclick: () => {
      document.getElementById('viewer').classList.add('hidden');
      let cur = id;
      SB.WitmedView.open({
        text: C.utf8.decode(s.data), name: s.name,
        save: async (text, name) => {
          const now = App.state(world).segs[cur]; if (!now) throw new Error(_t('세그먼트가 없어졌습니다'));
          if (F.previewKind(guessMime(name), name) === 'xml') throw new Error(_t('XML 문서 이름으로는 저장할 수 없습니다'));
          const src = await segObjSource(world, { t: 'o', mime: guessMime(name) === 'application/octet-stream' ? s.mime : guessMime(name), name, role: s.role, data: C.utf8.encode(text) });
          cur = replaceObject(world, cur, src);
          if (src.role === 'cached') { SB.WitmedView.close && SB.WitmedView.close(); }
          return { version: App.world(world).length };
        },
      });
    } }, _t('witmed로 편집')) : null;
    viewer(s.name, previewOf(s.data, s.mime, s.name), [edit, dl]);
  };
  /* plc (Penless Canvas): a feed of other segObjs with comments; "#3" in a comment links to post 3 */
  function plcOpen(world, id, s) {
    let doc; try { doc = JSON.parse(C.utf8.decode(s.data)); } catch (e) { doc = { posts: [] }; }
    let cur = id;
    const body = h('div', { class: 'feed' });
    const linkify = text => esc(text).replace(/#(\d+)/g, (m, n) => `<a href="#" data-post="${n}">#${n}</a>`);
    const render = () => {
      body.replaceChildren(...doc.posts.map((p, i) => {
        const el = h('div', { class: 'post', id: 'post-' + (i + 1) }, h('div', { class: 'n' }, `#${i + 1} · ${new Date(p.at).toLocaleString()}`));
        if (p.seg) { const gg = App.state(world).segs[p.seg]; const ss = gg && R.sources.get(gg.src); el.append(h('div', null, h('button', { onclick: () => F.openSegment(p.seg) }, (ss ? R.iconOf(ss.mime) + ' ' + ss.name : _t('(지워진 segObj)'))))); }
        el.append(h('div', { html: linkify(p.text || '') }));
        return el;
      }));
      body.querySelectorAll('a[data-post]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); const t = document.getElementById('post-' + a.dataset.post); if (t) t.scrollIntoView({ behavior: 'smooth' }); }));
    };
    const add = async () => {
      const stt = App.state(world), objs = stt.order.filter(x => stt.segs[x].k === 'o' && x !== cur);
      const segChoice = objs.length ? await D.choose(_t('게시할 segObj (닫기: 글만)'), objs.map(x => { const ss = R.sources.get(stt.segs[x].src); return { label: ss ? ss.name : x, value: x }; })) : null;
      const text = await D.askText(_t('코멘트 (#번호로 다른 게시물 참조)'), '', { multiline: true });
      if (text == null && !segChoice) return;
      doc.posts.push({ seg: segChoice || null, text: text || '', at: Date.now() });
      const src = await segObjSource(world, { t: 'o', mime: s.mime, name: s.name, role: s.role, data: C.utf8.encode(JSON.stringify(doc)) });
      cur = replaceObject(world, cur, src);
      if (src.role === 'cached') { document.getElementById('viewer').classList.add('hidden'); return; }
      render();
    };
    render();
    viewer('🗂 ' + s.name, body, [h('button', { class: 'primary', onclick: add }, _t('게시'))]);
  }

  /* ---------------- settings: variant, themes, instances ---------------- */
  F.setVariant = async function (v) {
    st().variant = v; App.save();
    try { await Net.post(`/instances/${Net.inst}`, { variant: v }); S.info.instance.variant = v; } catch (e) { /* local choice still holds */ }
    SB.UI.layout(); SB.UI.reset(); SB.UI.refresh();
  };
  F.applyTheme = () => SB.Theme.apply(st().theme, st().dark);
  F.themeMenu = function () {
    const mk = t => ({ id: 'th:' + t.name, label: t.name, icon: '●', kind: 'action', cur: () => st().theme === t.name, run: () => { st().theme = t.name; F.applyTheme(); App.save(); App.render(); } });
    return [
      { id: 'thDark', label: _t('다크 테마'), icon: '◐', kind: 'param', param: { type: 'bool', get: () => st().dark, set: v => { st().dark = v; F.applyTheme(); App.save(); App.render(); } }, value: () => st().dark ? _t('켬') : _t('끔') },
      ...SB.Theme.MOODS.map(m => ({ id: 'mood:' + m.id, label: m.ko, icon: '🎨', kind: 'sub', items: () => SB.Theme.all().filter(t => t.mood === m.id).map(mk) })),
      { id: 'thNew', label: _t('사용자 테마 만들기'), icon: '＋', kind: 'action', run: F.themeCreate },
      { id: 'thDel', label: _t('사용자 테마 삭제'), icon: '🗑', kind: 'action', run: async () => { const t = await D.choose(_t('삭제할 테마'), SB.Theme.custom.map(x => ({ label: x.name, value: x.name }))); if (!t) return; await Net.del('/themes/' + encodeURIComponent(t)); await F.loadThemes(); } },
      { id: 'thEditor', label: _t('witmed에 sboard 테마'), icon: '⌨', kind: 'param', param: { type: 'bool', get: () => st().editorTheme === 'sboard', set: v => { st().editorTheme = v ? 'sboard' : 'dark'; App.save(); } }, value: () => st().editorTheme === 'sboard' ? _t('켬') : _t('끔') },
    ];
  };
  F.loadThemes = async function () { try { SB.Theme.custom = (await Net.get('/themes')).themes; } catch (e) { SB.Theme.custom = []; } };
  F.themeCreate = async function () {
    const cur = SB.Theme.find(st().theme);
    const name = h('input', { placeholder: _t('이름') }), mood = h('select', null, SB.Theme.MOODS.map(m => h('option', { value: m.id }, m.ko)));
    const col = v => h('input', { type: 'color', value: v });
    const acc = col(cur.accent), sec = col(cur.secondary), pt = col(cur.point);
    const alter = h('select', null, Object.entries(SB.Theme.ALTERS).map(([k, v]) => h('option', { value: k }, `${k} — ${v}`))); alter.value = cur.alter;
    const ok = await D.openDialog(_t('사용자 테마 만들기'), h('div', { style: 'display:grid;grid-template-columns:auto 1fr;gap:8px;align-items:center' },
      _t('이름'), name, _t('분위기'), mood, _t('액센트'), acc, _t('액센트 효과'), alter, _t('세컨더리'), sec, _t('포인트'), pt), [['취소', false], ['저장', true, true]]);
    if (!ok || !name.value.trim()) return;
    await Net.post('/themes', { name: name.value.trim(), mood: mood.value, accent: acc.value, alter: alter.value, secondary: sec.value, point: pt.value });
    await F.loadThemes(); st().theme = name.value.trim(); F.applyTheme(); App.save();
  };
  F.setAutoFlip = async function (v) { const r = await Net.post('/display', { autoFlip: v }); S.info.autoFlip = r.autoFlip; SB.UI.refresh(); };
  F.instanceMenu = function () {
    const i = S.info.instance;
    return [
      { id: 'iInfo', label: `${i.name}`, icon: '🍱', kind: 'action', wide: true, value: () => location.origin + (i.id === 'root' ? '/' : '/' + i.id), run: () => toast(location.origin + (i.id === 'root' ? '/' : '/' + i.id)) },
      { id: 'iRename', label: _t('인스턴스 이름 바꾸기'), icon: '✎', kind: 'action', run: async () => { const v = await D.askText(_t('인스턴스 이름'), i.name); if (!v) return; await Net.post(`/instances/${i.id}`, { name: v.trim() }); S.info.instance.name = v.trim(); SB.UI.refresh(); } },
      { id: 'iPw', label: _t('비밀번호 설정/해제'), icon: '🔒', kind: 'action', run: F.passwordDialog },
      { id: 'iGreet', label: _t('gas2 인사말'), icon: '💬', kind: 'action', value: () => i.greeting || '-', run: async () => { const v = await D.askText(_t('시작 화면(gas2)에 보일 인사말 (비우면 없음)'), i.greeting || ''); if (v == null) return; const r = await Net.post(`/instances/${i.id}`, { greeting: v }); S.info.instance.greeting = r.greeting; toast(r.greeting ? _t('인사말을 바꿨습니다') : _t('인사말을 지웠습니다')); } },
      { id: 'iNew', label: _t('새 인스턴스 열기'), icon: '＋', kind: 'action', run: () => root.open('/inst', '_blank') },
      { id: 'iTerm', label: _t('이 인스턴스 종료'), icon: '⏻', kind: 'action', when: () => i.id !== 'root', run: F.terminateSelf },
    ].filter(x => !x.when || x.when());
  };
  F.passwordDialog = async function () {
    const i = S.info.instance;
    const old = h('input', { type: 'password', placeholder: _t('현재 비밀번호'), autocomplete: 'current-password' }), nw = h('input', { type: 'password', placeholder: _t('새 비밀번호 (4자 이상)'), autocomplete: 'new-password' });
    const ok = await D.openDialog(_t('비밀번호'), h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, i.password ? old : null, nw, h('div', { style: 'font-size:12px;color:var(--muted)' }, _t('솔트를 넣은 해시로 서버의 data/cred/에 저장됩니다'))), [['취소', false], ['저장', true, true]]);
    if (!ok) return;
    S.pwChanging = true; // the 'instances' event of this change must not ask this pad to sign in again
    try {
      await Net.post(`/instances/${i.id}`, { password: nw.value, oldPassword: old.value }); // the reply signs this pad in with the new password
      S.info.instance.password = true;
    } finally { S.pwChanging = false; }
    toast(_t('비밀번호를 바꿨습니다'));
    if (SB.Greeter && SB.Greeter.recheck) SB.Greeter.recheck();
  };
  F.terminateSelf = async function () {
    const i = S.info.instance;
    let password = '';
    if (i.password) { const v = await D.askText(_t('종료하려면 비밀번호를 입력하세요'), '', { type: 'password', keyboard: false }); if (v == null) return; password = v; }
    else if (!await D.confirm(_t('인스턴스 종료'), _t('{0} 인스턴스를 종료할까요?', i.id))) return;
    await App.commit(true);
    await Net.post(`/instances/${i.id}/term`, { password });
    S.ended = true; SB.Greeter.ended(_t('인스턴스를 종료했습니다'));
  };
  F.logout = async function () { await Net.post('/logout', { inst: Net.inst }); location.reload(); };

  /* ---------------- root administration ---------------- */
  async function chooseInstance(title, filter) {
    const r = await Net.get('/instances');
    const list = r.instances.filter(x => x.id !== 'root' && (!filter || filter(x)));
    if (!list.length) { toast(_t('인스턴스가 없습니다')); return null; }
    return D.choose(title, list.map(x => ({ label: `${x.name} (${x.id})`, desc: `${x.variant} · ${(x.caps || []).join(' ')}${x.role ? ' · role ' + x.role : ''}${x.parent ? ' · ↑' + x.parent : ''}${x.password ? ' · 🔒' : ''}`, value: x })));
  }
  F.adminMenu = function () {
    return [
      ssSub('adCaps', _t('인스턴스 권한 (capability)'), '🔑', () => ssInstances('adCaps', null, x =>
        ssSub('ac:' + x.id, instLabel(x), '🍱', () => (S.info.caps || []).map(c => tile(`acc:${x.id}:${c}`, c, x.caps.includes(c) ? '☑' : '☐', 'action', async () => {
          const caps = x.caps.includes(c) ? x.caps.filter(y => y !== c) : x.caps.concat(c);
          const out = await Net.post(`/instances/${x.id}`, { caps }); x.caps = out.caps; SS.insts = null;
        }, { cur: () => x.caps.includes(c) })), { value: () => short(x.caps) }))),
      { id: 'adRename', label: _t('인스턴스 이름 바꾸기'), icon: '✎', kind: 'action', run: async () => { const x = await chooseInstance(_t('이름을 바꿀 인스턴스')); if (!x) return; const v = await D.askText(_t('새 이름'), x.name); if (v) await Net.post(`/instances/${x.id}`, { name: v.trim() }); } },
      { id: 'adVariant', label: _t('인스턴스 입력단 유형'), icon: '▤', kind: 'action', run: async () => { const x = await chooseInstance(_t('유형을 바꿀 인스턴스')); if (!x) return; const v = await D.choose(_t('입력단 유형'), ['integrated', 'synced', 'local-cached', 'dedicated'].map(k => ({ label: k, value: k }))); if (v) await Net.post(`/instances/${x.id}`, { variant: v }); } },
      { id: 'adTerm', label: _t('강제 종료 (비밀번호 없이)'), icon: '⏻', kind: 'action', run: async () => { const x = await chooseInstance(_t('종료할 인스턴스')); if (!x) return; if (await D.confirm(_t('강제 종료'), _t('{0} 인스턴스를 종료할까요?', x.id))) { await Net.post(`/instances/${x.id}/term`, { force: true }); toast(_t('종료했습니다')); } } },
      { id: 'adNew', label: _t('새 인스턴스 만들기'), icon: '＋', kind: 'action', run: async () => {
        const r = await Net.post('/instances', {});
        const pw = await D.askText(_t('{0}의 비밀번호 (모든 인스턴스에 필요합니다. 비우면 그 주소의 gas2 화면에서 정합니다)', r.id), '', { type: 'password', keyboard: false });
        if (pw) await Net.post(`/instances/${r.id}`, { password: pw });
        toast(location.origin + '/' + r.id, 6000);
      } },
    ];
  };
  /* ---------------- the root's security settings: the IP drop list and the allowed proxies ---------------- */
  const SEC = { data: null, busy: false };
  F.securityStale = function () { SEC.data = null; };
  async function secPost(body, done) { SEC.data = await Net.post('/security', body); toast(done); SB.UI.refresh(); }
  F.securityMenu = function () {
    if (!SEC.data) {
      if (!SEC.busy) { SEC.busy = true; Net.get('/security').then(d => { SEC.data = d; }, e => toast(e.message)).finally(() => { SEC.busy = false; SB.UI.refresh(); }); }
      return [tile('sec:wait', _t('불러오는 중…'), '⏳', 'action', () => {}, { wide: true })];
    }
    const d = SEC.data, when = t => new Date(t).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return [
      ssSub('secDrop', _t('차단 목록'), '⛔', () => d.drop.length
        ? d.drop.map(x => tile('drop:' + x.ip, x.ip, '⛔', 'change', () => secPost({ action: 'unban', ip: x.ip }, _t('{0} 차단을 풀었습니다', x.ip)), { desc: _t('{0}까지 차단됨. 누르면 차단을 풀고 실패 횟수를 0으로 되돌립니다', when(x.until)), value: () => _t('~{0}', when(x.until)) }))
        : ssNone('secDrop', _t('차단된 주소가 없습니다')), { value: () => String(d.drop.length) }),
      tile('secBan', _t('주소 차단하기'), '＋', 'action', async () => {
        const ip = await D.askText(_t('6시간 동안 차단할 IP 주소'), ''); if (!ip) return;
        await secPost({ action: 'ban', ip }, _t('{0}을(를) 차단했습니다', ip));
      }),
      ssSub('secProxy', _t('허용 프록시'), '🛡', () => {
        const env = d.proxies.env.map(ip => tile('penv:' + ip, ip, '🔒', 'action', () => toast(_t('서버 환경 변수(SB_TRUSTED_PROXIES)에서 허용한 프록시입니다')), { value: () => 'env' }));
        const set = d.proxies.settings.map(ip => tile('pset:' + ip, ip, '🛡', 'change', () => secPost({ action: 'removeProxy', ip }, _t('{0} 프록시 허용을 뺐습니다', ip)), { desc: _t('누르면 이 프록시를 허용 목록에서 뺍니다') }));
        const add = tile('padd', _t('프록시 허용하기'), '＋', 'action', async () => {
          const ip = await D.askText(_t('허용할 프록시의 IP 주소 (이 서버에 직접 연결하는 주소)'), ''); if (!ip) return;
          await secPost({ action: 'addProxy', ip }, _t('{0} 프록시를 허용했습니다', ip));
        });
        return env.concat(set, [add]);
      }, { value: () => String(d.proxies.env.length + d.proxies.settings.length) }),
      tile('secYou', _t('지금 접속한 주소'), 'ⓘ', 'action', () => toast(d.you), { value: () => d.you }),
      tile('secReload', _t('다시 불러오기'), '⟳', 'action', () => { SEC.data = null; SB.UI.refresh(); }),
    ];
  };
  /* ---------------- skbd-session: permission management as a button menu ----------------
     Everything is menu tiles (point and flip): lists of instances, role tags, capabilities and canvases are tiles, a
     tile that changes something asks for the second press (enlarged confirmation), the role name is the menu's own text
     parameter (6-button keyboard). What the server knows is kept here and fetched when a menu needs it. */
  const SS = { view: undefined, tags: null, insts: null, name: '', busy: {} };
  F.sessionStale = function () { SS.tags = null; SS.insts = null; SS.view = undefined; };
  function ssLoad(key, fn) {
    if (SS.busy[key]) return;
    SS.busy[key] = true;
    fn().then(v => { SS[key] = v; }, e => { toast(e.message); SS[key] = key === 'view' ? null : []; })
      .finally(() => { SS.busy[key] = false; if (SB.UI && SB.UI.refresh) SB.UI.refresh(); });
  }
  const tile = (id, label, icon, kind, run, o) => Object.assign({ id, label, icon, kind, run }, o);
  const ssSub = (id, label, icon, items, o) => Object.assign({ id, label, icon, kind: 'sub', items }, o);
  const ssWait = id => [tile(id + ':wait', _t('불러오는 중…'), '⏳', 'action', () => {}, { wide: true })];
  const ssNone = (id, text) => [tile(id + ':none', text, 'ⓘ', 'action', () => toast(text), { wide: true })];
  const short = a => (a && a.length ? a.join(' ') : '-');
  function ssTags(id, make) {
    if (!SS.tags) { ssLoad('tags', async () => (await Net.get('/roles')).tags); return ssWait(id); }
    return Object.entries(SS.tags).map(([t, v]) => make(t, v));
  }
  function ssInstances(id, filter, make) {
    if (!SS.insts) { ssLoad('insts', async () => (await Net.get('/instances')).instances); return ssWait(id); }
    const list = SS.insts.filter(x => x.id !== 'root' && (!filter || filter(x)));
    return list.length ? list.map(make) : ssNone(id, _t('해당하는 인스턴스가 없습니다'));
  }
  const instLabel = x => `${x.name}`;
  const instValue = x => `${x.id}${x.role ? ' · ' + x.role : ''}`;

  /* role build: an empty temporary role space; select one source tag and commit, as often as needed; the override;
     then masking by this instance's own capabilities and scope, saved as <instance>_<name> */
  async function build(body) {
    try { SS.view = await Net.post('/roles/build', body); }
    catch (e) { if (e.code === 'no-build') SS.view = null; throw e; }
  }
  function overrideSet(side, kind, value, on) {
    const o = JSON.parse(JSON.stringify(SS.view.override)), other = side === 'add' ? 'remove' : 'add';
    o[side][kind] = o[side][kind].filter(x => x !== value); o[other][kind] = o[other][kind].filter(x => x !== value); // one side at a time
    if (on) o[side][kind].push(value);
    return build({ action: 'override', add: o.add, remove: o.remove });
  }
  function overrideTiles(side, kind) {
    const v = SS.view, has = x => v.override[side][kind].includes(x);
    const values = kind === 'caps' ? (S.info.caps || []).map(c => [c, c])
      : [['*', _t('모든 캔버스 (*)')]].concat(S.canvases.map(c => [c.id, c.name])).concat(v.override[side].scope.filter(x => x !== '*' && !S.canvases.some(c => c.id === x)).map(x => [x, x]));
    return values.map(([x, label]) => tile(`bo:${side}:${kind}:${x}`, label, has(x) ? '☑' : '☐', 'action', () => overrideSet(side, kind, x, !has(x)), { cur: () => SS.view && SS.view.override[side][kind].includes(x), value: () => kind === 'scope' && x !== '*' ? x : '' }));
  }
  function buildItems() {
    if (SS.view === undefined) { ssLoad('view', async () => { try { return await Net.post('/roles/build', { action: 'view' }); } catch (e) { if (e.code === 'no-build') return null; throw e; } }); return ssWait('bld'); }
    const v = SS.view, me = Net.inst;
    if (!v) return [tile('bStart', _t('빌드 시작'), '▶', 'change', () => build({ action: 'start' }), { desc: _t('빈 임시 role space를 만듭니다'), wide: true })];
    return [
      tile('bSpace', _t('임시 role space'), 'ℹ', 'action', () => toast(_t('권한: {0} · scope: {1}', short(v.caps), short(v.scope)), 5000), { wide: true, value: () => `${short(v.caps)} · ${short(v.scope)}` }),
      ssSub('bTags', _t('source 태그 선택'), '🏷', () => ssTags('bTags', (t, x) => tile('bt:' + t, t, '🏷', 'action', () => build({ action: 'select', tag: t }), { cur: () => SS.view && SS.view.selected === t, value: () => short(x.caps) })), { value: () => (SS.view && SS.view.selected) || '-' }),
      tile('bCommit', _t('커밋 (병합)'), '⊕', 'change', () => { if (!SS.view.selected) { toast(_t('먼저 source 태그를 고르세요')); return; } return build({ action: 'commit' }); }, { desc: v.selected ? _t('{0}을(를) 임시 role space에 합칩니다', v.selected) : _t('먼저 source 태그를 고르세요') }),
      ssSub('bOver', 'override', '±', () => [
        ssSub('bAddC', _t('부여할 권한'), '＋', () => overrideTiles('add', 'caps'), { value: () => short(SS.view.override.add.caps) }),
        ssSub('bRemC', _t('제거할 권한'), '－', () => overrideTiles('remove', 'caps'), { value: () => short(SS.view.override.remove.caps) }),
        ssSub('bAddS', _t('부여할 스코프'), '＋', () => overrideTiles('add', 'scope'), { value: () => short(SS.view.override.add.scope) }),
        ssSub('bRemS', _t('제거할 스코프'), '－', () => overrideTiles('remove', 'scope'), { value: () => short(SS.view.override.remove.scope) }),
      ]),
      tile('bResult', _t('결과 (마스킹 전)'), '≡', 'action', () => toast(_t('권한: {0} · scope: {1}', short(v.result.caps), short(v.result.scope)), 5000), { wide: true, value: () => `${short(v.result.caps)} · ${short(v.result.scope)}` }),
      { id: 'bName', label: _t('역할 이름'), icon: '✎', kind: 'param', param: { type: 'text', get: () => SS.name, set: x => { SS.name = String(x || '').trim(); } }, value: () => SS.name || '-' },
      tile('bFinish', _t('완료 (저장)'), '✔', 'change', async () => {
        if (!SS.name) { toast(_t('먼저 역할 이름을 정하세요')); return; }
        const r = await Net.post('/roles/build', { action: 'finish', name: SS.name });
        SS.view = null; SS.tags = null; SS.name = '';
        toast(_t('역할 {0}: {1}', r.name, short(r.caps)), 5000);
      }, { desc: _t('{0}_{1} 로 저장합니다 (내 권한과 스코프로 마스킹)', me, SS.name || _t('이름')) }),
      tile('bRestart', _t('처음부터 다시'), '↺', 'change', () => build({ action: 'start' }), { desc: _t('임시 role space를 비웁니다') }),
    ];
  }

  F.sessionMenu = function () {
    const on = S.info.session, me = Net.inst;
    const items = [];
    if (me === 'root') items.push({ id: 'ssOn', label: _t('session 모드'), icon: '🏛', kind: 'param', param: { type: 'bool', get: () => S.info.session, set: async v => { await Net.post('/session', { on: v }); S.info.session = v; F.sessionStale(); SB.UI.reset(); SB.UI.refresh(); } }, value: () => S.info.session ? _t('켬') : _t('끔') });
    if (!on) return items;
    const mine = x => me === 'root' || x.parent === me; // my direct children
    items.push(
      ssSub('ssBuild', _t('역할 빌드'), '🧱', buildItems),
      ssSub('ssAssign', _t('직계 하위에 역할 할당'), '🏷', () => ssInstances('ssAssign', mine, x =>
        ssSub('as:' + x.id, instLabel(x), '🍱', () => ssTags('as:' + x.id, (t, r) => tile(`asr:${x.id}:${t}`, t, '🏷', 'change', async () => {
          const out = await Net.post(`/instances/${x.id}`, { role: t }); SS.insts = null;
          toast(_t('{0}에 {1} 할당 (마스킹 후: {2})', x.id, t, short(out.caps)), 5000);
        }, { cur: () => x.role === t, value: () => short(r.caps), desc: _t('{0}({1})에 {2}을(를) 할당합니다. 내 권한으로 마스킹됩니다', x.name, x.id, t) })), { value: () => instValue(x) }))),
      ssSub('ssParent', _t('소속 / 위임'), '🌳', () => ssInstances('ssParent', mine, x =>
        ssSub('pa:' + x.id, instLabel(x), '🍱', () => [['root', _t('(루트만)')]].concat(SS.insts.filter(i => i.id !== x.id && i.id !== 'root').map(i => [i.id, `${i.name}`])).map(([p, label]) =>
          tile(`pap:${x.id}:${p}`, label, '↑', 'change', async () => { await Net.post(`/instances/${x.id}`, { parent: p }); SS.insts = null; toast(_t('{0}의 직계 상위: {1}', x.id, p)); },
            { cur: () => (x.parent || 'root') === p, value: () => p === 'root' ? '' : p, desc: _t('{0}의 실질적 직계 상위를 {1}(으)로 바꿉니다', x.id, p) })), { value: () => `${x.id} · ↑${x.parent || 'root'}` }))),
      tile('ssChild', _t('직계 하위 인스턴스 만들기'), '＋', 'change', async () => { const r = await Net.post('/instances', {}); SS.insts = null; toast(location.origin + '/' + r.id, 6000); }, { when: () => App.can('sys/destructive'), desc: _t('새 인스턴스를 내 직계 하위로 만듭니다') }),
      ssSub('ssTerm', _t('직계 하위 인스턴스 종료'), '⏻', () => ssInstances('ssTerm', mine, x =>
        tile('tm:' + x.id, instLabel(x), '⏻', 'change', async () => { await Net.post(`/instances/${x.id}/term`, { force: true }); SS.insts = null; toast(_t('{0} 종료함', x.id)); }, { value: () => x.id, desc: _t('{0}({1})을(를) 종료합니다', x.name, x.id) })), { when: () => App.can('sys/destructive') }),
    );
    return items.filter(x => !x.when || x.when());
  };

  /* ---------------- pirlma (extension module) ----------------
     The machine runs on the server, on its own and without stopping (it asks nothing and answers nothing); this is its
     output device (I3): the text stream, the extension output (a colour, I4), a field to type into one of its input
     channels and a like / dislike (its learning). The root instance turns the module on and off for everyone, sets the
     loop unit and the input vector size, and can reset it. */
  F.pirlmaOn = () => !!(S.info && S.info.pirlma);
  F.setPirlma = async function (on) {
    const r = await Net.post('/pirlma/enable', { on: !!on });
    S.info.pirlma = !!r.enabled; SB.UI.refresh();
    toast(r.enabled ? _t('pirlma를 켰습니다. 서버에서 계속 작동합니다') : _t('pirlma를 껐습니다. 상태는 저장되어 다시 켜면 이어서 작동합니다'));
  };
  F.pirlmaMenu = function () {
    const items = [];
    if (F.pirlmaOn()) items.push(tile('pirlmaOpen', _t('pirlma 콘솔 열기'), '∞', 'action', () => F.pirlmaConsole(), { desc: _t('출력 흐름을 보고 입력 채널에 글을 넣습니다') }));
    else items.push(tile('pirlmaOff', _t('pirlma가 꺼져 있습니다'), 'ⓘ', 'action', () => toast(_t('루트 인스턴스가 켤 수 있습니다')), { wide: true }));
    if (SB.Net.inst === 'root' && F.pirlmaOn()) items.push(
      tile('pirlmaExport', _t('pirlma 데이터 내보내기 (JSON)'), '⬇', 'action', async () => {
        try { const d = await Net.get('/pirlma/export'); download(`pirlma-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(d), 'application/json'); }
        catch (e) { toast(e.message); }
      }, { desc: _t('항목, 신경망, 배운 단어, 출력 기록을 모두 JSON 파일로 받습니다 (루트 전용)') }),
      tile('pirlmaImport', _t('pirlma 데이터 가져오기 (JSON)'), '⬆', 'change', async () => {
        const f = await fileInput('.json,application/json'); if (!f) return;
        let d; try { d = JSON.parse(await f.text()); } catch (e) { return toast(_t('JSON 파일이 아닙니다')); }
        if (!await D.confirm(_t('pirlma 데이터 가져오기'), _t('지금 pirlma의 상태를 모두 {0}의 내용으로 바꿉니다. 지금 상태는 사라지니 먼저 내보내 두세요.', f.name))) return;
        try { await Net.post('/pirlma/import', d); toast(_t('pirlma 데이터를 가져왔습니다')); } catch (e) { toast(e.message); }
      }, { desc: _t('내보낸 JSON 파일로 지금 상태를 바꿉니다 (루트 전용)') }),
      tile('pirlmaReset', _t('pirlma 데이터 초기화'), '🗑', 'change', async () => {
        if (!await D.confirm(_t('pirlma 데이터 초기화'), _t('항목, 신경망, 배운 단어, 출력 기록을 모두 지우고 새 pirlma로 다시 시작합니다. 되돌릴 수 없습니다.'))) return;
        try { await Net.post('/pirlma/reset', {}); toast(_t('pirlma를 초기화했습니다')); } catch (e) { toast(e.message); }
      }, { desc: _t('지금까지의 상태를 모두 지우고 새로 시작합니다 (루트 전용)') }));
    if (SB.Net.inst === 'root') items.push({ id: 'pirlmaEnable', label: _t('pirlma 확장 모듈 사용'), icon: '⏻', kind: 'param', param: { type: 'bool', get: F.pirlmaOn, set: v => F.setPirlma(v).catch(e => toast(e.message)) }, value: () => (F.pirlmaOn() ? _t('켬') : _t('끔')) });
    return items;
  };
  /* a paragraph that introduces pirlma, to type into it in one press */
  const PIRLMA_INTRO = '나는 pirlma다. persona, infinitely recursive logical machine array, self-generative model의 줄임말이다. 나는 스스로를 읽고 쓰는 유한한 항목들로 이루어져 있고, 각 항목은 벡터 하나와 그 항목만의 신경망으로 되어 있다. 해석기는 입력단과 신경망과 출력단으로 항목과 바깥의 입력을 맹목적으로 해석하고, 그 출력으로 다시 자기 자신을 바꾼다. 나는 묻고 답하지 않고, 환경에서 들어오는 입력을 받으며 멈추지 않고 이어지는 의식처럼 작동한다. 내 출력의 의미는 같은 해석기가 다시 읽기 전까지 알 수 없다.';
  F.pirlmaIntro = PIRLMA_INTRO;
  /* sample texts by field, written for pirlma (one paragraph each, under the input limit of 500 characters) */
  const PIRLMA_SAMPLES = [
    ['과학', '물은 섭씨 0도에서 얼고 100도에서 끓는다. 얼음이 물 위에 뜨는 것은 얼면서 부피가 늘어 밀도가 작아지기 때문이다. 빛은 프리즘을 지나며 파장에 따라 다르게 꺾여 무지개 색으로 나뉜다. 식물은 햇빛과 물과 이산화탄소로 포도당을 만들고 산소를 내놓는다. 과학은 관찰하고, 가설을 세우고, 실험으로 확인하는 일을 되풀이하며 세상을 이해해 간다.'],
    ['역사', '사람들은 강가에 모여 농사를 지으며 마을을 이루었고, 마을은 자라서 도시와 나라가 되었다. 문자가 생기자 법과 약속과 이야기를 기록할 수 있었다. 길이 이어지면서 상인들은 물건과 함께 생각과 기술을 실어 날랐다. 전쟁과 평화가 번갈아 오는 동안에도 사람들은 집을 짓고, 아이를 기르고, 다음 세대에게 배운 것을 남겼다. 역사는 지나간 일을 통해 지금을 비추어 보는 거울이다.'],
    ['수학', '수는 셈에서 시작했다. 하나에 하나를 더하면 둘이 되고, 같은 수를 여러 번 더하는 일은 곱셈이 되었다. 삼각형의 세 각을 모두 더하면 언제나 180도이다. 원의 둘레를 지름으로 나누면 끝없이 이어지는 수 파이가 나온다. 수학은 몇 가지 약속에서 출발해 한 걸음씩 논리로 증명하며, 한 번 증명된 것은 시간이 지나도 바뀌지 않는다.'],
    ['문학', '새벽 골목에 첫 버스가 지나가자 창문마다 불빛이 하나둘 켜졌다. 할머니는 언제나처럼 문 앞을 쓸었고, 바람은 어제 떨어진 잎을 다시 모퉁이로 데려갔다. 소녀는 주머니 속 조약돌을 만지작거리며 오늘은 무언가 달라질 것 같다고 생각했다. 하늘은 아직 푸르스름했고, 멀리서 빵 굽는 냄새가 천천히 번져 왔다.'],
    ['일상', '오늘은 아침에 늦잠을 자서 서둘러 집을 나섰다. 버스를 놓칠 뻔했지만 다행히 겨우 탔다. 점심에는 친구와 김치찌개를 먹으며 주말 계획을 이야기했다. 저녁에는 비가 내려서 우산을 쓰고 천천히 걸어왔다. 집에 와서 따뜻한 차를 마시고 일찍 잠자리에 들었다. 내일은 조금 더 일찍 일어나야겠다.'],
    ['컴퓨터', '컴퓨터는 모든 정보를 0과 1로 나타낸다. 프로그램은 컴퓨터가 따라 할 명령을 순서대로 적은 것이다. 변수는 값을 담는 이름이고, 함수는 입력을 받아 출력을 돌려주는 작은 기계다. 반복문은 같은 일을 여러 번 하고, 조건문은 상황에 따라 다른 길을 고른다. 버그를 찾아 고치는 일은 프로그램을 만드는 일만큼 중요하다.'],
  ];
  F.pirlmaSamples = PIRLMA_SAMPLES;
  F.pirlmaConsole = function () {
    const out = h('pre', { style: 'font:14px ui-monospace,monospace;white-space:pre-wrap;word-break:break-all;min-height:8em;max-height:40vh;overflow:auto;margin:0;padding:8px;border-radius:8px;background:var(--bg)' });
    const swatch = h('span', { style: 'display:inline-block;width:18px;height:18px;border-radius:50%;vertical-align:middle;border:1px solid var(--line)', title: _t('확장 출력기: 색') });
    const stat = h('span', { style: 'font-size:12px;color:var(--muted)' });
    const input = h('input', { style: 'flex:1', placeholder: _t('입력 채널에 넣을 글') });
    const fb = async v => { try { const r = await Net.post('/pirlma/feedback', { value: v }); toast(v > 0 ? _t('좋아요: 최근 출력 {0}개를 강화했습니다', r.outputs) : _t('싫어요: 최근 출력 {0}개를 약화했습니다', r.outputs)); } catch (e) { toast(e.message); } };
    // the loop unit and the input vector size: the root sets them here (one machine for everyone)
    const isRoot = SB.Net.inst === 'root';
    const unitSel = h('select', { disabled: !isRoot }, [['char', _t('글자')], ['word', _t('단어')], ['sentence', _t('문장')]].map(([v, l]) => h('option', { value: v }, l)));
    const sizeIn = h('input', { type: 'number', min: 8, max: 256, step: 8, style: 'width:80px', disabled: !isRoot, title: _t('입력 벡터 크기: 글자·단어·문장 하나를 담는 벡터의 차원 (8~256)') });
    // the experimental learning options (off unless the root turns them on)
    const deepBox = h('input', { type: 'checkbox', disabled: !isRoot });
    const dimSel = h('select', { disabled: !isRoot, title: _t('단어 벡터: 고정(24차원) 또는 학습하면서 바뀌는 벡터(64~128차원)') }, [[0, _t('고정')], [64, _t('학습 64')], [96, _t('학습 96')], [128, _t('학습 128')]].map(([v, l]) => h('option', { value: v }, l)));
    const orderBox = h('input', { type: 'checkbox', disabled: !isRoot });
    const showOpts = r => { deepBox.checked = !!r.deep; dimSel.value = String(r.wordDim || 0); dimSel.dataset.cur = String(r.wordDim || 0); orderBox.checked = !!r.order; };
    const setting = async b => { try { const r = await Net.post('/pirlma/settings', b); unitSel.value = r.unit; sizeIn.value = r.inputSize; showOpts(r); } catch (e) { toast(e.message); } };
    deepBox.addEventListener('change', () => setting({ deep: deepBox.checked }));
    orderBox.addEventListener('change', () => setting({ order: orderBox.checked }));
    dimSel.addEventListener('change', async () => {
      if (+dimSel.dataset.cur && !await D.confirm(_t('단어 벡터 바꾸기'), _t('지금까지 학습한 단어 벡터와 단어 순서를 버리고 새로 시작합니다.'))) { dimSel.value = dimSel.dataset.cur; return; }
      setting({ wordDim: +dimSel.value });
    });
    unitSel.addEventListener('change', () => setting({ unit: unitSel.value }));
    sizeIn.addEventListener('change', () => setting({ inputSize: +sizeIn.value }));
    let settingsShown = false;
    const send = async () => {
      const t = input.value; if (!t) return;
      try { await Net.post('/pirlma/input', { text: t }); input.value = ''; } catch (e) { toast(e.message); }
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
    const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
      h('div', { style: 'font-size:12px;color:var(--muted)' }, _t('pirlma는 묻고 답하지 않습니다. 넣은 글은 환경의 일부로 들어가고, 출력은 계속 흘러갑니다.')),
      h('div', { class: 'row' }, swatch, stat), out,
      h('div', { class: 'row' }, input, h('button', { class: 'primary', onclick: send }, _t('넣기')),
        h('button', { title: _t('pirlma를 소개하는 한 문단을 입력 채널에 넣습니다'), onclick: async () => { try { await Net.post('/pirlma/input', { text: PIRLMA_INTRO + ' ' }); toast(_t('소개 글을 넣었습니다')); } catch (e) { toast(e.message); } } }, _t('소개 글 넣기'))),
      h('div', { class: 'row' }, h('span', null, _t('분야별 예시 글 학습')),
        PIRLMA_SAMPLES.map(([field, text]) => h('button', { title: _t('{0} 분야의 예시 글 한 문단을 입력 채널에 넣습니다', field), onclick: async () => { try { await Net.post('/pirlma/input', { text: text + ' ' }); toast(_t('{0} 예시 글을 넣었습니다', field)); } catch (e) { toast(e.message); } } }, field)),
        h('button', { title: _t('모든 분야의 예시 글을 차례로 넣습니다'), onclick: async () => { try { for (const [, text] of PIRLMA_SAMPLES) await Net.post('/pirlma/input', { text: text + ' ' }); toast(_t('모든 분야의 예시 글을 넣었습니다')); } catch (e) { toast(e.message); } } }, _t('전부'))),
      h('div', { class: 'row' }, h('button', { onclick: () => fb(1), title: _t('최근 출력과 그때의 상태를 강화합니다') }, '👍 ' + _t('좋아요')), h('button', { onclick: () => fb(-1), title: _t('최근 출력과 그때의 상태를 약화합니다') }, '👎 ' + _t('싫어요'))),
      h('div', { class: 'row' }, h('span', null, _t('루프 단위')), unitSel, h('span', null, _t('입력 벡터 크기')), sizeIn, isRoot ? null : h('span', { style: 'font-size:12px;color:var(--muted)' }, _t('루트만 바꿀 수 있습니다'))),
      h('div', { class: 'row' }, h('span', null, _t('실험 옵션')),
        h('label', { title: _t('예측 오차를 순환망과 입력단까지 최근 8단계에 걸쳐 거꾸로 보내 학습합니다 (시간 역전파)') }, deepBox, ' ' + _t('깊은 학습')),
        h('span', null, _t('단어 벡터')), dimSel,
        h('label', { title: _t('문장 단위에서 다음 문장을 단어 하나씩, 앞 단어에 이어서 예측하고 말합니다') }, orderBox, ' ' + _t('문장 안 단어 순서'))));
    let since = 0, first = true;
    const poll = async () => {
      if (!body.isConnected && !first) return; // the console was closed
      first = false;
      try {
        const r = await Net.get('/pirlma?since=' + since);
        if (!r.enabled) { stat.textContent = _t('꺼져 있음'); return; }
        if (r.text) { out.textContent += r.text; if (out.textContent.length > 20000) out.textContent = out.textContent.slice(-20000); out.scrollTop = out.scrollHeight; }
        since = r.seq;
        swatch.style.background = `rgb(${r.color.join(',')})`;
        stat.textContent = _t('{0}단계 · 항목 {1}/{2} · 단어 {3} · 학습 {4}회 · 온도 {5} · 템포 {6} · 대기 입력 {7}', r.tick, r.items, r.maxItems, r.vocab, r.learnt, r.params.temperature.toFixed(2), r.params.tempo.toFixed(2), r.inbox);
        if (!settingsShown || document.activeElement !== sizeIn) { unitSel.value = r.unit; if (document.activeElement !== sizeIn) sizeIn.value = r.inputSize; settingsShown = true; }
        if (document.activeElement !== dimSel) showOpts(r);
      } catch (e) { stat.textContent = e.message; }
      setTimeout(poll, 1000);
    };
    D.openDialog('pirlma', body, [[_t('닫기'), null]]);
    poll();
  };
})(typeof self !== 'undefined' ? self : this);
