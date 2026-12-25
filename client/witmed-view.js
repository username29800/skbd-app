/* witmed (windowed-input text mode editor) — the screen of the editing model (shared/witmed.js) inside the pad: the default
 * editor of text segObjs. The window is shown inline: it opens on the line under the cursor with two rows (the last one
 * its status line: lines / characters / row and column), grows by a row with every new line and never shrinks; the
 * lines it covers move down. Prompts a window needs take its status line. The key button bar (always shown, scrollable,
 * a page-scroll and a position button at each end; position cycles top -> bottom -> right -> left) shows the keys of
 * the state, each as "key : what it does". A cell's size comes from an invisible run of 320 characters, measured again when the size changes and
 * when a render comes 400 ms after the last measurement.
 * Key code mode takes IME text (Hangul and any other composed text) through an invisible text area that holds the focus:
 * keys an IME is composing go to it untouched, the text being composed shows underlined at the cursor, and the finished
 * text is typed into the window or prompt. Text that comes with no key code (a phone keyboard) is taken the same way. */
(function (root) {
  'use strict';
  const SB = root.SB, W = root.SBWitmed, Syn = root.SBSyntax, { h, esc, toast } = SB.util;
  const V = SB.WitmedView = {};
  let model = null, host = null, el = null, scr = null, bar = null, measureEl = null, cell = { w: 9, h: 19, at: 0, size: '' };
  let shift = false, textField = false, winRows = 0, opts = null, tfEl = null, imeEl = null, imeText = '';
  const st = () => SB.S.settings;
  function snippetsKey() { return 'sb:' + SB.Net.inst + ':witmed-snippets'; }

  function measure(force) {
    const now = performance.now(), size = scr.clientWidth + 'x' + scr.clientHeight;
    if (!force && size === cell.size && now - cell.at < 400) return;
    const r = measureEl.getBoundingClientRect();
    cell = { w: r.width / 320 || 9, h: r.height || 19, at: now, size };
    const cols = Math.max(10, Math.floor((scr.clientWidth - 8) / cell.w)), rows = Math.max(4, Math.floor((scr.clientHeight - 8) / cell.h));
    model.view.cols = cols; model.totalRows = rows;
  }
  /* witmed's own themes (t in navigation mode). Each sets the screen's colours, the popups' (suggestions, snippet menu)
   * and the status lines', and the syntax colours made for its background; the rest of each look (a glow and scan lines,
   * shadowed grey popups, plastic) is in the page's CSS under #witmed.wt-<theme>. */
  const TK = (keyword, type, constant, builtin, string, number, comment, operator, punctuation, fn, tag, attr, heading, emphasis, link, meta, variable) =>
    ({ keyword, type, constant, builtin, string, number, comment, operator, punctuation, function: fn, tag, attr, heading, emphasis, link, meta, variable });
  const WM_THEMES = {
    // 80s Unix terminal: amber monochrome; syntax as shades of amber
    retro0: { bg: '#140b00', fg: '#ffb000', gut: '#8a5a10', caret: '#ffb000', caretFg: '#140b00', win: 'rgba(255,176,0,.10)', st: 'rgba(255,176,0,.28)',
      stl: '#ffb000', stlFg: '#140b00', bar: '#0e0700', pop: '#1f1200', popFg: '#ffb000', sel: '#ffb000', selFg: '#140b00',
      tk: TK('#ffd36b', '#ffc85a', '#ffcf80', '#ffbf40', '#ff8f2a', '#ffcc66', '#9a6418', '#ffb000', '#d08c00', '#ffe0a0', '#ffd36b', '#ff9f3a', '#ffe6b0', '#ffc040', '#ffd080', '#b37a1e', '#ffb000') },
    // 90s DOS IDE: blue screen, grey popups with a shadow, cyan status; syntax in the bright CGA colours that read on blue
    retro10: { bg: '#0000aa', fg: '#ffff55', gut: '#aaaaaa', caret: '#ffff55', caretFg: '#0000aa', win: 'rgba(255,255,255,.08)', st: '#00aaaa',
      stl: '#aaaaaa', stlFg: '#000000', bar: '#aaaaaa', pop: '#aaaaaa', popFg: '#000000', sel: '#00aa00', selFg: '#000000',
      tk: TK('#ffffff', '#ffffff', '#ff55ff', '#55ffff', '#55ffff', '#ff55ff', '#aaaaaa', '#ffff55', '#ffff55', '#ffffff', '#ffffff', '#55ff55', '#ffffff', '#ffff55', '#55ffff', '#55ff55', '#ffff55') },
    // light grey with a plastic, raised look; syntax deep enough to read on it
    elegant: { bg: '#e9e9ec', fg: '#2a2b30', gut: '#9a9ca3', caret: '#3a6fd8', caretFg: '#ffffff', win: 'rgba(58,111,216,.10)', st: 'rgba(58,111,216,.22)',
      stl: '#d4d4da', stlFg: '#2a2b30', bar: '#dcdce1', pop: '#f7f7f9', popFg: '#2a2b30', sel: '#3a6fd8', selFg: '#ffffff',
      tk: TK('#2848a8', '#7a3fa8', '#a2462a', '#20768a', '#2f7d32', '#b04a1a', '#8a8d95', '#4a4d55', '#5a5d65', '#1f5fbf', '#2848a8', '#8a5a00', '#1c1d22', '#7a3fa8', '#1f5fbf', '#6a6d75', '#2a2b30') },
  };
  const theme = () => W.THEMES.includes(st().witmedTheme) ? st().witmedTheme : 'default';
  const THEME_KEYS = ['--wm-caret-fg', '--wm-stl', '--wm-stl-fg', '--wm-bar', '--wm-pop', '--wm-pop-fg', '--wm-sel', '--wm-sel-fg'];
  function themeVars() {
    const out = {}, T = WM_THEMES[theme()];
    for (const k of THEME_KEYS) el.style.removeProperty(k); // what only witmed's themes set: gone in the default look
    if (T) {
      Object.assign(out, { '--wm-bg': T.bg, '--wm-fg': T.fg, '--wm-gut': T.gut, '--wm-caret': T.caret, '--wm-caret-fg': T.caretFg, '--wm-win': T.win, '--wm-st': T.st,
        '--wm-stl': T.stl, '--wm-stl-fg': T.stlFg, '--wm-bar': T.bar, '--wm-pop': T.pop, '--wm-pop-fg': T.popFg, '--wm-sel': T.sel, '--wm-sel-fg': T.selFg });
      for (const t of Syn.TOKENS) out['--tk-' + t] = T.tk[t];
    } else if (st().editorTheme === 'sboard') {
      const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim();
      Object.assign(out, { '--wm-bg': v('--panel'), '--wm-fg': v('--fg'), '--wm-gut': v('--muted'), '--wm-caret': v('--accent'), '--wm-win': 'color-mix(in srgb, ' + v('--accent') + ' 18%, transparent)', '--wm-st': 'color-mix(in srgb, ' + v('--accent') + ' 40%, transparent)' });
      for (const t of Syn.TOKENS) out['--tk-' + t] = ['keyword', 'type', 'tag', 'heading', 'function'].includes(t) ? v('--accent') : ['string', 'number', 'constant', 'link', 'attr'].includes(t) ? v('--point') : t === 'comment' ? v('--muted') : v('--fg');
    } else {
      const name = Object.keys(Syn.THEMES)[0], tv = Syn.themeVars(name, true);
      Object.assign(out, { '--wm-bg': tv['--ed-bg'], '--wm-fg': tv['--ed-fg'], '--wm-gut': tv['--ed-gut-fg'], '--wm-caret': tv['--ed-caret'] });
      for (const t of Syn.TOKENS) out['--tk-' + t] = tv['--tk-' + t];
    }
    for (const k in out) el.style.setProperty(k, out[k]);
    let css = document.getElementById('wm-tokens');
    if (!css) { css = h('style', { id: 'wm-tokens' }); document.head.append(css); css.textContent = Syn.TOKENS.map(t => `#witmed .tk-${t}{color:var(--tk-${t})}`).join('\n'); }
  }

  /* ---------------- drawing ---------------- */
  function cellsHtml(text, from, to, lang, stateIn, marks) {
    // highlighted html of text[from..to), with the cursor cell (marks.cur) and marked range classes
    const seg = text.slice(from, to);
    if (marks && marks.cur != null && marks.cur >= from && marks.cur <= to) {
      const i = marks.cur - from, ch = seg[i] || ' ';
      const a = Syn.highlight(lang, seg.slice(0, i), stateIn);
      const b = Syn.highlight(lang, seg.slice(i + ch.length), null);
      return a.html + `<span class="cur">${esc(ch)}</span>` + b.html;
    }
    return Syn.highlight(lang, seg, stateIn).html;
  }
  function render() {
    if (!model || !el) return;
    measure(false);
    const total = model.totalRows || 24, win = model.win && model.mode === 'window' && !model.win.hidden ? model.win : null;
    if (!win) winRows = 0;
    else winRows = Math.max(winRows, 2, model.winVisualRows().rows.length + 1); // wrapped lines take their rows
    model.view.rows = Math.max(2, total - winRows); // the document scrolls in what the window leaves
    model.view.gutter = String(model.lines.length).length + 1;
    const G = model.view.gutter, lang = Syn.forExt(model.ext);
    const rows = model.visualRows(), curPos = model.cursorScreen();
    const out = [];
    let hl = null; // multi-line highlighting state from the first visible line (approximate: from the top of the view)
    rows.forEach((vr, i) => {
      const s = model.lines[vr.l], num = vr.sub === 0 ? String(vr.l + 1).padStart(G - 1) + ' ' : ' '.repeat(G);
      const marked = (model.del && model.del.has(vr.l)) || (model.dup && dupLine(vr.l));
      const cur = !win && model.cur.l === vr.l && model.cur.c >= vr.start && (model.cur.c < vr.end || vr.end === s.length) ? model.cur.c : null;
      const html = cellsHtml(s, vr.start, vr.end, lang, vr.sub === 0 ? hl : null, { cur: cur != null && curPos && curPos.row === i ? cur : null });
      if (vr.end === s.length) hl = Syn.highlight(lang, s, hl).state;
      out.push(`<div class="ln${marked ? ' mk' : ''}"><span class="g">${esc(num)}</span>${html}</div>`);
      if (win && vr.l === model.cur.l && (i + 1 === rows.length || rows[i + 1].l !== vr.l)) out.push(windowHtml(win, G));
    });
    while (out.length < total - 1 + (win ? 0 : 0) && out.length < total - 1) out.push('<div class="ln"><span class="g">~</span></div>');
    out.length = Math.min(out.length, total - 1 + (win ? winRows : 0));
    out.push(`<div class="ln st">${esc(statusText())}</div>`);
    scr.innerHTML = out.join('') + '<span class="measure">' + 'M'.repeat(320) + '</span>';
    measureEl = scr.querySelector('.measure');
    drawSuggestions(win, G);
    drawSnippetMenu(win, G);
    drawBar();
    if (model.closed) V.close();
  }
  function dupLine(l) { const d = model.dup; if (!d) return false; if (d.marks && d.marks.some(m => m.l === l)) return true; if (d.src != null && d.dst != null) { const a = Math.min(d.src, d.dst), b = Math.max(d.src, d.dst); return l >= a && l <= b; } return d.src === l || d.dst === l; }
  function windowHtml(win, G) {
    const pad = ' '.repeat(G), lines = [];
    const vis = model.winVisualRows();
    for (let i = 0; i < winRows - 1; i++) {
      const vr = vis.rows[i];
      if (!vr) { lines.push(`<div class="ln win">${pad}</div>`); continue; }
      const s = win.lines[vr.k].slice(vr.start, vr.end);
      const cur = win.state === 'active' && i === vis.cur ? win.c - vr.start : null;
      const html = cur == null ? esc(s) : esc(s.slice(0, cur)) + imeHtml() + `<span class="cur">${esc(s[cur] || ' ')}</span>` + esc(s.slice(cur + 1));
      lines.push(`<div class="ln win">${pad}${html}</div>`);
    }
    let stat;
    if (model.prompt) { const p = model.prompt; stat = `${p.label}: ${p.value.slice(0, p.caret)}${imeText}▏${p.value.slice(p.caret)}`; }
    else { const chars = win.lines.join('\n').length; stat = `[${win.state === 'active' ? 'INSERT' : 'STANDBY'}] ${win.lines.length} ${_t('줄')} · ${chars} ${_t('자')} · ${win.r + 1}:${win.c + 1}${acHint()}${model.msg ? ' · ' + model.msg : ''}`; }
    lines.push(`<div class="ln wst">${pad}${esc(stat)}</div>`);
    return lines.join('');
  }
  const imeHtml = () => imeText ? `<span class="imec">${esc(imeText)}</span>` : '';
  /** the completion's keys on the window's status line, while there is a list */
  function acHint() {
    const a = model.win && model.win.state === 'active' && model.suggest(); if (!a) return '';
    return a.inList ? ' · ' + _t('목록: e/p 이전 · f/k 다음 · l 입력 · ⌫ 나가기 · ⏎ 줄바꿈') : ' · ' + _t('⏎ 자동완성 목록');
  }
  function statusText() {
    if (model.prompt && !(model.win && model.mode === 'window' && !model.win.hidden)) { const p = model.prompt; return `${p.label}: ${p.value.slice(0, p.caret)}${imeText}▏${p.value.slice(p.caret)}`; }
    if (model.menu) { const m = model.menu; return `${_t('스니펫')} ${m.i + 1}/${m.items.length}: ${(m.items[m.i] || {}).name || '-'}  (↑↓ Enter x Esc)`; }
    const mode = { nav: 'NAV', del: 'DELETE', dup: 'DUPLICATE', window: model.win && model.win.hidden ? 'SEARCH' : 'WINDOW' }[model.mode] || model.mode;
    return `${mode} · ${model.fullName() || _t('(스크래치 버퍼)')}${model.dirty() ? ' *' : ''} · ${model.cur.l + 1}:${model.cur.c + 1}${model.wrap ? ' · wrap' : ''}${model.msg ? ' · ' + model.msg : ''}`;
  }
  function drawSuggestions(win, G) {
    const old = el.querySelector('.acl'); if (old) old.remove();
    const a = win && model.suggest(); if (!a) return;
    const box = h('div', { class: 'acl' + (a.inList ? ' in' : ''), title: a.inList ? _t('e/p 이전 · f/k 다음 · l 입력 · ⌫ 나가기 · ⏎ 줄바꿈') : _t('⏎ 목록으로 · Shift/Mod+⏎ 줄바꿈') }, a.items.slice(0, 8).map((x, i) => h('div', { class: i === a.i ? 'sel' : '' }, x)));
    const vis = model.winVisualRows(), vr = vis.rows[vis.cur], rowEl = scr.querySelectorAll('.ln.win')[vis.cur];
    if (rowEl && vr) { box.style.top = (rowEl.offsetTop + cell.h) + 'px'; box.style.left = (4 + (G + W.cells(win.lines[win.r].slice(vr.start, win.c))) * cell.w) + 'px'; }
    scr.append(box);
  }
  /* The snippet menu (Shift+D in standby) as a box joined to the window: under its status line, or over its first row
   * when there is no room under it. It lists the snippets (the chosen one marked; a long list scrolls with the choice)
   * or, while one is looked at, its text. */
  const MENU_ROWS = 8;
  function snippetMenuRows() {
    const mn = model.menu, out = [];
    if (mn.view) {
      out.push({ cls: 'hd', text: `${_t('스니펫')}: ${mn.view.name}` });
      const lines = String(mn.view.text == null ? '' : mn.view.text).split('\n');
      lines.slice(0, MENU_ROWS).forEach(l => out.push({ text: l || ' ' }));
      if (lines.length > MENU_ROWS) out.push({ cls: 'mu', text: _t('… {0}줄 더', lines.length - MENU_ROWS) });
      out.push({ cls: 'mu', text: _t('아무 키: 목록으로') });
      return out;
    }
    out.push({ cls: 'hd', text: mn.items.length ? `${_t('스니펫')} ${mn.i + 1}/${mn.items.length}` : _t('스니펫') });
    if (!mn.items.length) { out.push({ cls: 'mu', text: _t('저장한 스니펫이 없습니다') }); return out; }
    const from = Math.max(0, Math.min(mn.i - Math.floor(MENU_ROWS / 2), mn.items.length - MENU_ROWS));
    mn.items.slice(from, from + MENU_ROWS).forEach((s, k) => out.push({ cls: from + k === mn.i ? 'sel' : '', text: s.name || '-' }));
    return out;
  }
  function drawSnippetMenu(win, G) {
    const old = el.querySelector('.smenu'); if (old) old.remove();
    if (!model.menu || !win) return;
    const rows = snippetMenuRows();
    const box = h('div', { class: 'smenu' }, rows.map(r => h('div', { class: r.cls || '' }, r.text)));
    const winRowsEl = scr.querySelectorAll('.ln.win'), stEl = scr.querySelector('.ln.wst');
    const first = winRowsEl[0] || stEl, height = rows.length * cell.h + 2;
    if (stEl && first) {
      const below = stEl.offsetTop + cell.h, above = first.offsetTop - height;
      box.style.top = (below + height <= scr.clientHeight || above < 0 ? below : above) + 'px';
    }
    box.style.left = (4 + G * cell.w) + 'px';
    scr.append(box);
  }
  function drawBar() {
    const keys = model.barKeys(shift);
    const pos = st().witmedBar || 'top';
    el.className = 'bar-' + pos + ' wt-' + theme();
    const btns = keys.map(k => {
      if (k.action === 'shift') return h('button', { class: k.on ? 'on' : '', onclick: () => { shift = !shift; render(); } }, 'Shift');
      if (k.action === 'input') return h('button', { class: textField ? 'on' : '', onclick: () => { textField = !textField; render(); } }, textField ? _t('텍스트 필드') : _t('키 코드'));
      return h('button', { onclick: () => press(k.key, Object.assign({}, k.mods, shift && k.key.length === 1 ? { shift: true } : {})) }, k.label);
    });
    const scroll = d => h('button', { onclick: () => { bar.scrollBy({ left: d * bar.clientWidth * 0.8, top: d * bar.clientHeight * 0.8 }); } }, d < 0 ? '‹' : '›');
    const posBtn = h('button', { title: _t('버튼 바 위치'), onclick: () => { st().witmedBar = W.nextBarPos(pos); SB.App.save(); render(); } }, '⇆');
    bar.replaceChildren(scroll(-1), posBtn, ...btns, closeBtn(), scroll(1));
    textFieldPart(textField && model.wantsText());
  }
  /* The text field stays the same element while it is wanted: made and focused once when it comes, removed when it goes.
   * A field made again on every render lost its focus each time, and on a phone the keyboard that opens resizes the
   * window, which renders again: the keyboard kept closing and opening. A tap on the bar keeps the focus in the field. */
  function textFieldPart(want) {
    if (!want) { if (tfEl) { const had = document.activeElement === tfEl; tfEl.remove(); tfEl = null; if (had) focusKeys(); } return; }
    if (tfEl) return;
    tfEl = h('input', { class: 'tf', placeholder: _t('여기에 입력 후 Enter'), enterkeyhint: 'enter', onkeydown: e => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.keyCode === 13) { e.preventDefault(); const v = e.target.value; e.target.value = ''; model.type(v); press('Enter', {}); }
    } });
    el.insertBefore(tfEl, scr);
    tfEl.focus();
  }
  function keepFieldFocus(e) { const a = document.activeElement; if (a && (a === tfEl || a === imeEl)) e.preventDefault(); }

  /* ---------------- IME in key code mode ---------------- */
  /** is this keydown one an IME takes (composing, or the key that starts or ends a composition)? */
  const imeKey = e => e.isComposing || e.key === 'Process' || e.keyCode === 229;
  function focusKeys() { if (imeEl && !tfEl) imeEl.focus({ preventScroll: true }); }
  /** finished text from the IME or a keyboard with no key codes: typed as text where text is wanted, else key by key */
  function feed(text) {
    if (!model || !text) return;
    if (model.type(text)) { render(); return; }
    for (const ch of text) press(ch, {});
  }
  function makeIme() {
    imeEl = h('textarea', { class: 'ime', tabindex: '-1', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-hidden': 'true',
      oncompositionstart: () => { imeText = ''; },
      oncompositionupdate: e => { imeText = e.data || ''; render(); },
      oncompositionend: e => { imeText = ''; imeEl.value = ''; feed(e.data || ''); render(); },
      onbeforeinput: e => {
        if (e.isComposing || /Composition/.test(e.inputType || '')) return; // the composition's own steps
        if (e.inputType === 'insertText') { e.preventDefault(); feed(e.data || ''); }
        else if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') { e.preventDefault(); press('Enter', {}); }
        else if (e.inputType === 'deleteContentBackward') { e.preventDefault(); press('Backspace', {}); }
      },
      oninput: e => { if (!e.isComposing && !/Composition/.test(e.inputType || '') && !imeText && imeEl.value) { const v = imeEl.value; imeEl.value = ''; feed(v); } }, // where beforeinput can't be prevented
      onblur: () => { if (imeText) { imeText = ''; render(); } },
    });
    return imeEl;
  }
  const coarse = () => !!(root.matchMedia && root.matchMedia('(pointer: coarse)').matches);
  const closeBtn = () => h('button', { onclick: () => press('Q', { shift: true }) }, '✕');
  async function press(k, m) {
    try {
      const r = model.key(k, m || {});
      if (k.length === 1 && shift) shift = false;
      render();
      if (r && r.then) { await r; render(); }
    } catch (e) { toast(e.message); }
  }
  function onKey(e) {
    if (!model || el.classList.contains('hidden')) return;
    if (e.target && e.target.classList && e.target.classList.contains('tf')) return;
    if (imeKey(e)) return; // the IME's: its text comes at compositionend
    e.preventDefault(); e.stopPropagation();
    const m = { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey };
    if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
    press(e.key, m);
  }
  function onPaste(e) {
    if (!model || el.classList.contains('hidden')) return; if (e.target === tfEl) return;
    const t = e.clipboardData.getData('text');
    if (t && model.type(t)) { e.preventDefault(); render(); } else if (e.target === imeEl) e.preventDefault(); // never run as keys
  }

  /** opens the editor. o: { text, name, save(text, name) -> { version } } */
  V.open = function (o) {
    opts = o;
    el = document.getElementById('witmed');
    el.replaceChildren(); tfEl = null; imeText = ''; bar = h('div', { class: 'bar', onmousedown: keepFieldFocus }); scr = h('div', { class: 'scr', onpointerup: () => { if (tfEl) tfEl.focus(); else focusKeys(); } }, h('span', { class: 'measure' }, 'M'.repeat(320)));
    el.append(bar, scr, makeIme()); el.classList.remove('hidden');
    measureEl = scr.querySelector('.measure');
    const dot = o.name.lastIndexOf('.');
    host = {
      asked: () => render(),
      commit: async text => { const r = await o.save(text, model.fullName()); return r; },
      saveAs: async (name, ext, text) => { const full = `${name}.${ext}`; await o.save(text, full); return { name, ext, eid: 'seg' }; },
      folders: async () => ['/'], here: () => '/',
      paths: async () => textualObjects().map(x => '/' + x.name),
      open: async p => { const x = textualObjects().find(t => '/' + t.name === p || t.name === p.replace(/^\//, '')); if (!x) return null; V.close(); SB.Features.openSegment(x.id); return null; },
      reset: () => {}, quit: () => V.close(),
      snippets: async () => (await SB.KV.get(snippetsKey())) || [],
      saveSnippet: async (name, text) => { const l = ((await SB.KV.get(snippetsKey())) || []).filter(s => s.name !== name); l.push({ name, text }); await SB.KV.set(snippetsKey(), l); },
      deleteSnippet: async s => { const l = ((await SB.KV.get(snippetsKey())) || []).filter(x => x.name !== s.name); await SB.KV.set(snippetsKey(), l); },
      saveSettings: s => { st().witmed = s; SB.App.save(); }, saveWrap: on => { st().witmedWrap = on; SB.App.save(); },
      theme: () => { st().witmedTheme = W.nextTheme(theme()); SB.App.save(); themeVars(); if (model) model.msg = _t('테마: {0}', _t(W.THEME_LABELS[theme()])); },
      help: () => toast(_t('탐색: hjkl0- · w 창 · d 삭제 · m 복제 · e 줄바꿈 · r 반복 · u/U 실행 취소/다시 · t 테마 · Shift+O 열기 · Shift+N 새 파일 · Shift+Q 종료'), 6000),
    };
    model = new W.Model(o.text, { host, name: dot > 0 ? o.name.slice(0, dot) : o.name, ext: dot > 0 ? o.name.slice(dot + 1) : 'txt', eid: 'seg', settings: st().witmed, wrap: !!st().witmedWrap });
    winRows = 0; shift = false;
    themeVars();
    measure(true);
    render();
    root.addEventListener('keydown', onKey, true);
    root.addEventListener('paste', onPaste, true);
    root.addEventListener('resize', onResize);
    if (!coarse()) focusKeys();
  };
  function onResize() { if (model) { measure(true); render(); } }
  function textualObjects() {
    const out = [];
    for (const w of ['main', 'virtual']) {
      const s = SB.App.state(w); if (!s) continue;
      for (const id of s.order) { const g = s.segs[id]; if (g.k !== 'o') continue; const src = SB.Render.sources.get(g.src); if (src && ['text', 'markdown'].includes(SB.Features.previewKind(src.mime, src.name))) out.push({ id, name: src.name }); }
    }
    return out;
  }
  V.close = function () {
    root.removeEventListener('keydown', onKey, true); root.removeEventListener('paste', onPaste, true); root.removeEventListener('resize', onResize);
    if (el) { el.classList.add('hidden'); el.replaceChildren(); }
    model = null; tfEl = null; imeEl = null; imeText = '';
  };
  V.model = () => model;
})(typeof self !== 'undefined' ? self : this);
