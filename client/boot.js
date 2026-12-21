/* sboard: start-up — gas2-mdl (the greeter / authenticator screen of every instance), the output display (/display) and
 * the pad. */
(function (root) {
  'use strict';
  const SB = root.SB, S = SB.S, App = SB.App, Net = SB.Net, { h, toast } = SB.util;
  const NAMES = root.SBNames;
  const parts = location.pathname.split('/').filter(Boolean);
  const mode = parts[0] === 'display' ? 'display' : parts.length === 2 && parts[1] === 'term' ? 'term' : 'pad';
  Net.inst = mode !== 'display' && parts[0] && NAMES.INSTANCE_RE.test(parts[0]) ? parts[0] : 'root';

  /* ---------------- gas2-mdl ---------------- */
  const TIPS = [
    _t('플립 버튼을 길게 누르면 커밋하고 입력단을 종료합니다.'), _t('커밋하기 전에 다른 입력단이 먼저 커밋했다면, 플립으로 받아온 뒤 다시 커밋하세요.'),
    _t('quiver 양쪽 끝 버튼으로 영역별 마지막 기능을 바로 불러올 수 있습니다.'), _t('/inst 로 접속하면 새 인스턴스가 만들어집니다.'),
    _t('세그먼트를 선택한 채 그리면, 커밋할 때 선택한 세그먼트에 자동으로 합쳐집니다.'), _t('가상 세그먼트는 커밋되지 않는 주석 레이어입니다.'),
    _t('auto viewport는 1/2의 거듭제곱 단위로 캔버스의 일부를 확대합니다.'), _t('line src와 line dst 점을 여러 개 찍으면 개수의 곱만큼 직선이 그려집니다.'),
    _t('히스토리 탐색기에서 원하는 지점으로 되돌릴 수 있습니다.'), _t('메뉴 항목을 한 번 누르면 크게 보이고, 한 번 더 누르면 실행됩니다.'),
  ];
  const G = SB.Greeter = {};
  let clockT = null;
  function greeterShell() {
    const g = document.getElementById('greeter');
    const clock = h('div', { class: 'clock' }), date = h('div', { class: 'date' }), tip = h('div', { class: 'tip' });
    const tick = () => { const d = new Date(); clock.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); date.textContent = d.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }); };
    let ti = Math.floor(Math.random() * TIPS.length);
    const nextTip = () => { tip.textContent = '💡 ' + TIPS[ti++ % TIPS.length]; };
    tick(); nextTip(); clearInterval(clockT);
    clockT = setInterval(() => { tick(); if (Date.now() % 8000 < 1000) nextTip(); }, 1000);
    const themeBtn = h('button', { class: 'themebtn', onclick: () => { S.settings.dark = !S.settings.dark; SB.Features.applyTheme(); App.save(); themeBtn.textContent = S.settings.dark ? '☀' : '☾'; } }, S.settings.dark ? '☀' : '☾');
    g.replaceChildren(themeBtn, clock, date);
    g.classList.remove('hidden');
    return { g, tip };
  }
  /** the start screen; resolves when the instance is entered */
  G.show = function (hello, o) {
    o = o || {};
    return new Promise(resolve => {
      const { g, tip } = greeterShell();
      const i = hello && hello.instance;
      if (!i) {
        g.append(h('div', { class: 'who' }, _t('없는 인스턴스입니다'), h('small', null, parts[0] || '')), h('div', { class: 'row' }, h('a', { href: '/' }, h('button', null, _t('루트로'))), ' ', h('a', { href: '/inst' }, h('button', null, _t('새 인스턴스')))));
        return;
      }
      const err = h('div', { class: 'err' });
      g.append(h('div', { class: 'who' }, i.name, h('small', null, i.id === 'root' ? _t('루트 인스턴스') : i.id)), tip);
      if (o.msg) g.append(h('div', { class: 'date' }, o.msg));
      const go = async pw => {
        err.textContent = '';
        try {
          if (o.term) { await Net.post(`/instances/${i.id}/term`, { password: pw }); g.replaceChildren(h('div', { class: 'who' }, _t('인스턴스 {0} 종료됨', i.id)), h('a', { href: '/' }, h('button', null, _t('루트로')))); return; }
          if (i.password) await Net.post('/login', { inst: i.id, password: pw });
          await SB.Features.restoreClientFile().catch(() => false); // file-oriented storage: read the remembered file (needs this click)
          g.classList.add('hidden'); clearInterval(clockT); resolve();
        } catch (e) { err.textContent = e.status === 403 ? _t('비밀번호가 맞지 않습니다') : e.message; }
      };
      // a password instance always asks, even when this browser is still signed in from earlier (a session cookie lives
      // until the browser closes; without this the greeter showed only 시작하기 until then)
      if (i.password) {
        const pw = h('input', { type: 'password', placeholder: _t('비밀번호'), autocomplete: 'current-password' });
        g.append(h('form', { onsubmit: e => { e.preventDefault(); go(pw.value); } }, pw, h('button', { class: 'primary' }, o.term ? _t('종료') : _t('들어가기'))), err);
        setTimeout(() => pw.focus(), 50);
      } else {
        g.append(h('button', { class: 'primary', style: 'font-size:18px;padding:10px 26px', onclick: () => go('') }, o.term ? _t('종료') : _t('시작하기')), err);
      }
    });
  };
  /** the pad lost its sign-in (the password changed, the server restarted, …): the greeter asks for the password again,
      over the pad, which keeps its uncommitted work; resolves once signed in again */
  let reauth = null;
  G.signInAgain = function (hello, msg) {
    if (reauth) return reauth;
    const pad = document.getElementById('pad');
    reauth = (async () => {
      try {
        await G.show(hello, { msg: msg || _t('다시 로그인해야 합니다. 커밋하지 않은 변경은 그대로 있습니다') });
        const r = await Net.get('/hello');
        if (r.authed && r.canvases) { S.info = r; S.canvases = r.canvases; if (SB.UI && SB.UI.reset) { SB.UI.reset(); SB.UI.refresh(); } }
        if (pad) pad.classList.remove('hidden');
        return r;
      } finally { reauth = null; }
    })();
    return reauth;
  };
  /** after an 'instances' or 'settings' event: still signed in? (not while this pad changes its own password) */
  G.recheck = async function () {
    if (S.pwChanging) return;
    try {
      const r = await Net.get('/hello');
      if (!r.authed) { if (!S.pwChanging) await G.signInAgain(r); return; }
      S.info = r; if (SB.Features.sessionStale) SB.Features.sessionStale(); SB.UI.reset(); SB.UI.refresh();
    } catch (err) { if (err.status === 404) G.ended(_t('이 인스턴스는 종료되었습니다')); }
  };
  G.ended = function (msg) {
    document.getElementById('pad').classList.add('hidden');
    const { g } = greeterShell();
    g.append(h('div', { class: 'who' }, msg || _t('커밋하고 입력단을 종료했습니다')), h('button', { class: 'primary', onclick: () => location.reload() }, _t('다시 시작')));
  };

  /* ---------------- output display ---------------- */
  async function display(hello) {
    const el = document.getElementById('display'); el.classList.remove('hidden');
    const c = h('canvas'), info = h('span', { style: 'color:#aaa;font:12px system-ui;align-self:center' });
    let autoFlip = hello.autoFlip, cid = hello.rootCanvas, doc = null, vp = null;
    const af = h('button', { onclick: async () => { try { const r = await Net.post('/display', { autoFlip: !autoFlip }); autoFlip = r.autoFlip; ctl(); } catch (e) { toast(e.message); } } });
    const ctl = () => { af.textContent = _t('자동 플립: {0}', autoFlip ? _t('켬') : _t('끔')); };
    ctl();
    el.append(c, h('div', { class: 'ctl' }, info, h('button', { onclick: () => flip() }, _t('플립')), af, h('button', { onclick: () => document.documentElement.requestFullscreen && document.documentElement.requestFullscreen() }, '⛶')));
    const draw = () => {
      if (!doc) return;
      const st = doc.state(), dpr = root.devicePixelRatio || 1, W = innerWidth, Hh = innerHeight;
      c.width = W * dpr; c.height = Hh * dpr; c.style.width = W + 'px'; c.style.height = Hh + 'px';
      const r = vp || { x: 0, y: 0, w: st.w, h: st.h }, s = Math.min(c.width / r.w, c.height / r.h);
      const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
      g.setTransform(s, 0, 0, s, (c.width - r.w * s) / 2 - r.x * s, (c.height - r.h * s) / 2 - r.y * s);
      g.fillStyle = doc.background(); g.fillRect(r.x, r.y, r.w, r.h);
      g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip(); SB.Render.drawState(g, st, { scale: s }); g.restore();
      info.textContent = `${doc.name} · rev ${doc.rev}`;
    };
    SB.Render.onReady = draw;
    // flip: the whole screen is refreshed from the output end's latest state
    async function flip(canvas, viewport) {
      if (canvas) cid = canvas;
      if (viewport !== undefined) vp = viewport;
      try { const j = await Net.get(`/canvases/${cid}`); doc = root.SBHistory.Canvas.fromJSON(j, SB.Render.sources); SB.Render.prefetch(doc.state()); draw(); } catch (e) { info.textContent = e.message; }
    }
    addEventListener('resize', draw);
    await flip();
    SB.events(e => {
      if (e.type === 'flip') flip(e.canvas, e.viewport === undefined ? vp : e.viewport);
      else if (e.type === 'settings') Net.get('/hello').then(r => { autoFlip = r.autoFlip; ctl(); }).catch(() => {});
      else if (e.type === 'reset') flip();
      else if (e.type === 'canvases' && doc) Net.get('/canvases').then(r => { const c = r.canvases.find(x => x.id === cid); if (c && doc && (c.bg || null) !== doc.bg) { doc.bg = c.bg || null; draw(); } }).catch(() => {});
    });
  }

  /* ---------------- the pad ---------------- */
  async function pad(hello) {
    S.info = hello; S.canvases = hello.canvases || [];
    await SB.Features.loadThemes();
    SB.Features.applyTheme();
    document.getElementById('pad').classList.remove('hidden');
    SB.UI.bind(); SB.Tools.attach(); SB.UI.layout();
    addEventListener('resize', () => App.resize());
    if (!S.canvases.length) { toast(_t('읽을 수 있는 캔버스가 없습니다 (sync/read 권한 또는 세션 스코프)')); SB.UI.refresh(); return; }
    const cid = S.canvases.some(c => c.id === S.cid) ? S.cid : (S.canvases.some(c => c.id === hello.rootCanvas) ? hello.rootCanvas : S.canvases[0].id);
    S.cid = null;
    await App.openCanvas(cid);
    App.resize(); SB.UI.refresh();
    SB.events(async e => {
      if (e.type === 'commit' && e.canvas === S.cid && e.rev > S.rev && e.by !== Net.inst) { S.stale = true; SB.UI.status(); }
      else if (e.type === 'canvases') App.refreshCanvases().catch(() => {});
      else if (e.type === 'settings' || e.type === 'instances') await G.recheck();
    });
    addEventListener('beforeunload', () => { App.save(true); });
  }

  async function start() {
    await App.load();
    SB.Features.applyTheme();
    let hello = null;
    try { hello = await Net.get('/hello'); } catch (e) { if (e.status !== 404) { toast(e.message, 6000); } }
    await G.show(hello, { term: mode === 'term' });
    if (mode === 'term') return;
    hello = await Net.get('/hello');
    if (mode === 'display') return display(hello);
    if (!S.settings.variant) S.settings.variant = hello.instance.variant;
    return pad(hello);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(typeof self !== 'undefined' ? self : this);
