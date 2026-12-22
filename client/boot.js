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
    _t('quiver 양쪽 끝 버튼으로 영역별 마지막 기능을 바로 불러올 수 있습니다.'), _t('루트 인스턴스에 로그인한 브라우저에서 /inst로 접속하면 새 인스턴스가 만들어집니다.'),
    _t('세그먼트를 선택한 채 그리면, 커밋할 때 선택한 세그먼트에 자동으로 합쳐집니다.'), _t('가상 세그먼트는 커밋되지 않는 주석 레이어입니다.'),
    _t('auto viewport는 1/2의 거듭제곱 단위로 캔버스의 일부를 확대합니다.'), _t('line src와 line dst 점을 여러 개 찍으면 개수의 곱만큼 직선이 그려집니다.'),
    _t('히스토리 탐색기에서 원하는 지점으로 되돌릴 수 있습니다.'), _t('기기에서 인증서 경고가 뜨면 /ca.crt를 받아 한 번 설치하면 됩니다.'), _t('메뉴 항목을 한 번 누르면 크게 보이고, 한 번 더 누르면 실행됩니다.'),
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
      if (!i && o.denied) { // the server turned this browser away before any instance (see deniedText)
        g.append(h('div', { class: 'who' }, deniedText(o.denied)), h('div', { class: 'row' }, h('button', { onclick: () => location.reload() }, _t('다시 시도'))));
        return;
      }
      if (!i) {
        g.append(h('div', { class: 'who' }, _t('없는 인스턴스입니다'), h('small', null, parts[0] || '')), h('div', { class: 'row' }, h('a', { href: '/' }, h('button', null, _t('루트로'))), ' ', h('a', { href: '/inst' }, h('button', null, _t('새 인스턴스')))));
        return;
      }
      const err = h('div', { class: 'err' });
      g.append(h('div', { class: 'who' }, i.name, h('small', null, i.id === 'root' ? _t('루트 인스턴스') : i.id)));
      if (i.greeting) g.append(h('div', { class: 'greeting' }, i.greeting)); // the instance's own greeting (customizable)
      // no root password yet: it is set on the server's console (passwordinit or typed in), nothing opens before
      if (hello.rootReady === false) { g.append(h('div', { class: 'err' }, _t('서버 콘솔에서 루트 비밀번호를 먼저 설정하세요 (passwordinit 파일 또는 서버를 켤 때 입력)'))); return; }
      // every instance needs a password: one without opens only for the root session, which sets it here
      if (hello.needsPassword) { initPassword(g, err, i, resolve); return; }
      g.append(tip);
      if (o.msg) g.append(h('div', { class: 'date' }, o.msg));
      let submit = null, waitT = null;
      const wait = sec => { // the login limit: the form waits, with a countdown
        clearInterval(waitT);
        const end = Date.now() + sec * 1000;
        const tick = () => {
          const left = Math.ceil((end - Date.now()) / 1000);
          if (left <= 0) { clearInterval(waitT); err.textContent = _t('다시 시도할 수 있습니다'); if (submit) submit.disabled = false; return; }
          err.textContent = _t('로그인 시도가 너무 많습니다. {0}초 뒤에 다시 시도하세요 (10초마다 2번까지, 넘기면 기다리는 시간이 늘어납니다)', left);
          if (submit) submit.disabled = true;
        };
        tick(); waitT = setInterval(tick, 500);
      };
      const go = async pw => {
        err.textContent = '';
        if (submit && submit.disabled) return;
        try {
          if (o.term) { await Net.post(`/instances/${i.id}/term`, { password: pw }); g.replaceChildren(h('div', { class: 'who' }, _t('인스턴스 {0} 종료됨', i.id)), h('a', { href: '/' }, h('button', null, _t('루트로')))); return; }
          await Net.post('/login', { inst: i.id, password: pw });
          await SB.Features.restoreClientFile().catch(() => false); // file-oriented storage: read the remembered file (needs this click)
          g.classList.add('hidden'); clearInterval(clockT); resolve();
        } catch (e) {
          if (e.status === 429 && e.code === 'rate') { wait(e.retryAfter || 10); return; }
          if (e.code === 'banned') { err.textContent = deniedText(e); if (submit) submit.disabled = true; return; }
          err.textContent = e.status === 403 ? _t('비밀번호가 맞지 않습니다') : e.message;
        }
      };
      // every instance has a password, and gas2 always asks for it, even when this browser is still signed in
      const pw = h('input', { type: 'password', placeholder: _t('비밀번호'), autocomplete: 'current-password' });
      submit = h('button', { class: 'primary' }, o.term ? _t('종료') : _t('들어가기'));
      g.append(h('form', { onsubmit: e => { e.preventDefault(); go(pw.value); } }, pw, submit), err);
      setTimeout(() => pw.focus(), 50);
    });
  };
  /** why the server turned this browser away (dropped address, proxy not allowed, an instance without a password) */
  function deniedText(e) {
    if (e.code === 'banned') return _t('로그인에 너무 많이 실패해 이 주소는 {0}까지 차단됐습니다', new Date(e.until || Date.now() + (e.retryAfter || 0) * 1000).toLocaleString());
    if (e.code === 'untrusted-proxy') return _t('허용되지 않은 프록시를 거친 연결입니다. 루트 인스턴스의 보안 설정이나 서버의 SB_TRUSTED_PROXIES에서 프록시를 허용해야 합니다');
    if (e.code === 'no-password') return _t('이 인스턴스에는 아직 비밀번호가 없습니다. 루트 인스턴스에 로그인한 브라우저에서 열면 비밀번호를 정할 수 있습니다');
    return e.message || _t('접속할 수 없습니다');
  }
  /** gas2 on an instance without a password, opened by the root session: its password is set here (twice), and the
      instance is signed in with it */
  function initPassword(g, err, i, resolve) {
    const a = h('input', { type: 'password', placeholder: _t('새 비밀번호 (4자 이상)'), autocomplete: 'new-password' });
    const b = h('input', { type: 'password', placeholder: _t('한 번 더'), autocomplete: 'new-password' });
    const btn = h('button', { class: 'primary' }, _t('비밀번호 설정'));
    g.append(h('div', { class: 'setup' },
      h('b', null, _t('이 인스턴스의 비밀번호를 정하세요')),
      h('div', null, _t('모든 인스턴스에는 비밀번호가 필요합니다. 루트 인스턴스에 로그인되어 있어서 여기에서 정할 수 있습니다.')),
      h('form', { onsubmit: async e => {
        e.preventDefault(); err.textContent = '';
        if (a.value.length < 4) { err.textContent = _t('4자 이상으로 정하세요'); return; }
        if (a.value !== b.value) { err.textContent = _t('두 비밀번호가 다릅니다'); return; }
        btn.disabled = true;
        try {
          await Net.post(`/instances/${i.id}/initpw`, { password: a.value }); // signs this instance in too
          g.classList.add('hidden'); clearInterval(clockT); resolve();
        } catch (x) { btn.disabled = false; err.textContent = x.message; }
      } }, a, b, btn)), err);
    setTimeout(() => a.focus(), 50);
  }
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
    let denied = null;
    try { hello = await Net.get('/hello'); } catch (e) { if (e.status === 403) denied = e; else if (e.status !== 404) { toast(e.message, 6000); } }
    await G.show(hello, { term: mode === 'term', denied });
    if (mode === 'term') return;
    hello = await Net.get('/hello');
    if (mode === 'display') return display(hello);
    if (!S.settings.variant) S.settings.variant = hello.instance.variant;
    return pad(hello);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(typeof self !== 'undefined' ? self : this);
