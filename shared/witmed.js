/* witmed — windowed-input text mode editor: the editing model (DOM-free), shared by the browser and node
 * An upgraded line editor with a full text-mode interface (a grid of character cells, a status line), syntax highlighting
 * (shared/syntax.js: built-in rules, extended by rule files in XML or JSON) and colour themes. It is the default editor of
 * sboard's text segObjs; the files it opens and saves, the snippets and the settings come from its host (opts.host), so
 * the model does not know where they are kept. Moved out of wspc-web when wspc-web was removed; its window (drawing and
 * keys in a page) is rebuilt with the segObj editor.
 *
 * Modal editing:
 *   navigation mode   hjkl / arrows, 0 (first character) and - (last character); w windowed mode, d delete mode,
 *                     m duplicate mode; e line wrapping on / off (display only), r the last navigation again a number
 *                     of times (asked on the status line), u undo, U redo (a diff stack without branches), O open a file
 *                     (its path), N a new file (a scratch buffer), Q quit; t / T colour theme / dark-light, ? keys
 *   windowed mode     a window at the cursor (its top-left corner, or another corner when the screen edge is near), active at once,
 *     active          free input; Ctrl+p/n/f/b/a/e move (previous / next row, forward / back a column, line start / end);
 *                     the escape pattern alone on a line + Enter removes that line and lets the window out to standby;
 *                     completion from the keyword history buffer while the window is active (words typed in this session
 *                     + the words within 1 kB before and after the cursor; a word is a run of word characters, see
 *                     isWordAt): the list shows under the cursor; Enter goes into it (the first suggestion chosen), then
 *                     e or p the previous suggestion, f or k the next, l types the chosen one; Backspace leaves the list, Enter
 *                     leaves it and types a new line, any other key leaves it and does what it does; Shift+Enter or
 *                     Mod(Ctrl/Alt/Super)+Enter a new line past the completion; Esc hides the list (until the text changes)
 *     standby         one-stroke keys i a f r b d s l p e c D S O N Q (below); arrows, 0 and - still move the document cursor;
 *                     f (chained search) moves the cursor to what it finds and hides the window until Esc or Shift+F
 *                     (shown again at the cursor), hjkl 0 - moving the cursor meanwhile; it does not wrap around
 *   delete mode       x or d marks / unmarks the current line, Enter deletes the marked lines (one undo step), q / Esc leaves
 *   duplicate mode    r cursor markers (any number), s / d the src / dst marker (one pair, at line starts: the range is
 *                     the lines from one to the other, each line's start a marker, placed again as the range changes);
 *                     w a window (only with a marker) whose i / a put its text at every marker and whose r / b read
 *                     the selected range into the window, line by line in line order (r whole lines, b K characters
 *                     from each line's start; with no range, from the lines of the cursor markers); the cursor
 *                     only places markers; closing the window comes back here, q goes to navigation mode
 *   A prompt the window needs (K, a snippet name, the settings, the file name, the path) takes the window's top row while
 *   it is asked and gives it back afterwards; in navigation mode a prompt takes the status line.
 * The key button bar, always shown (top of the window, or bottom / right / left; scrolls; at its two ends a page scroll
 * button and a position button) shows the keys of the state: navigation w e r d m u U hjkl0-, delete x d q Enter hjkl0-,
 * duplicate r s d w q hjkl0-, standby i a f r b d s p e c l q n o and a one-shot Shift, the chained search f Shift+F
 * hjkl0-, the active window and a prompt the switch between key code mode (keys typed straight in) and text field mode
 * (a text field at the top: a touch keyboard types there as in any field; Enter puts the line in the window, or answers
 * the prompt), Tab, Enter (labelled ⏎ 목록 while there are suggestions), Shift+Enter, Mod+Enter, Backspace, Esc, the arrows,
 * Ctrl+A and Ctrl+E; inside the suggestion list e d f (previous, type, next), Backspace (leave), Enter (leave + new line), Esc.
 * One cell's geometry comes from an invisible run of 320 characters on the screen, measured again when the window's size
 * changes and at a render 400 ms after the last time.
 * The model (Model) is DOM-free and runs in node (test/witmed.test.js). Browser: window.SBWitmed; node: module.exports.
 */
(function (root) {
  'use strict';
  /* UI text: the page's _t when there is one (looked up when used), else {0} {1} … filled in place (node) */
  const _t = function (s) { const g = root._t || (typeof globalThis !== 'undefined' && globalThis._t); if (g) return g.apply(null, arguments); const a = arguments; return String(s).replace(/\{(\d+)\}/g, (m, i) => a[+i + 1] == null ? m : a[+i + 1]); };
  const TEXTUAL = ['text', 'markdown', 'xml', 'data'];
  const DEFAULTS = { w: 40, h: 8, esc: '.' };
  const LIMITS = { wMin: 4, wMax: 240, hMin: 1, hMax: 120 };

  /* ---------- character cells: wide (East Asian, emoji) characters take two, a tab four ---------- */
  const WIDE = /^(?:[ᄀ-ᅟ⌚⌛〈〉⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏ꥠ-꥿가-힣豈-﫿︐-︙︰-﹯＀-｠￠-￦]|[\ud83c-\ud83e][\udc00-\udfff]|[\ud840-\ud87f][\udc00-\udfff])$/;
  const TAB = 4;
  const cellW = ch => ch === '\t' ? TAB : WIDE.test(ch) ? 2 : 1;
  const cells = s => { let n = 0; for (const ch of String(s)) n += cellW(ch); return n; };
  /** the UTF-16 index of line s whose cell column is nearest to (not past) cell x */
  /** where each screen row of s starts when s is wrapped at TC cells (broken before the character that would not fit) -> [UTF-16 index] */
  const wrapAt = (s, TC) => { const out = [0]; let x = 0, i = 0; for (const ch of s) { const w = cellW(ch); if (x + w > TC && x > 0) { out.push(i); x = 0; } x += w; i += ch.length; } return out; };
  function indexAtCell(s, x) { let n = 0, i = 0; for (const ch of s) { const w = cellW(ch); if (n + w > x) break; n += w; i += ch.length; } return i; }
  const nextIdx = (s, i) => i >= s.length ? s.length : i + (/[\ud800-\udbff]/.test(s[i]) && /[\udc00-\udfff]/.test(s[i + 1] || '') ? 2 : 1);
  const prevIdx = (s, i) => i <= 0 ? 0 : i - (/[\udc00-\udfff]/.test(s[i - 1]) && /[\ud800-\udbff]/.test(s[i - 2] || '') ? 2 : 1);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- window settings: "<cols>x<rows> <escape pattern>" ---------- */
  function parseSettings(s, prev) {
    prev = prev || DEFAULTS;
    const m = /^\s*(\d{1,3})\s*[xX×*]\s*(\d{1,3})(?:\s+(\S+))?\s*$/.exec(String(s == null ? '' : s));
    if (!m) return null;
    return { w: clamp(+m[1], LIMITS.wMin, LIMITS.wMax), h: clamp(+m[2], LIMITS.hMin, LIMITS.hMax), esc: m[3] || prev.esc || DEFAULTS.esc };
  }
  const fmtSettings = s => `${s.w}x${s.h} ${s.esc}`;

  /**
   * Where a window of W×H cells goes for the cursor cell (row, col) on a screen of rows×cols cells: its top-left corner
   * on the cursor, or — when there is no room below or to the right — the bottom and/or right corner on it (the side with
   * more room wins when neither fits); clamped to the screen. -> { top, left, corner: 'tl' | 'tr' | 'bl' | 'br' }
   */
  function place(row, col, Wd, Ht, rows, cols) {
    let top = row, left = col, v = 't', h = 'l';
    if (row + Ht > rows && (row - Ht + 1 >= 0 || row > rows - 1 - row)) { top = row - Ht + 1; v = 'b'; }
    if (col + Wd > cols && (col - Wd + 1 >= 0 || col > cols - 1 - col)) { left = col - Wd + 1; h = 'r'; }
    return { top: clamp(top, 0, Math.max(0, rows - Ht)), left: clamp(left, 0, Math.max(0, cols - Wd)), corner: v + h };
  }

  /* ---------- words: a word is a run of the characters that make up words — letters of any script (ASCII A–Z a–z,
     Hangul, kana, CJK, Cyrillic, …) with their combining marks, digits and _ ; everything else (spaces, punctuation,
     symbols) splits them ---------- */
  const WCH = '[\\p{L}\\p{M}\\p{N}_]';
  const WORDS = new RegExp(WCH + '+', 'gu');
  const WORD_END = new RegExp(WCH + '+$', 'u');
  const WORD_ONE = new RegExp('^' + WCH + '$', 'u');
  /** whether the UTF-16 unit at i belongs to a word character (the low half of a pair: its pair) */
  function isWordAt(text, i) {
    if (i < 0 || i >= text.length) return false;
    let c = text.codePointAt(i);
    if (c >= 0xdc00 && c <= 0xdfff && i > 0) c = text.codePointAt(i - 1);
    return WORD_ONE.test(String.fromCodePoint(c));
  }
  /** the word after the one that holds position pos-1 (the next word) -> { from, to } | null */
  function nextToken(text, pos) {
    let i = pos;
    while (i < text.length && isWordAt(text, i)) i++;
    while (i < text.length && !isWordAt(text, i)) i++;
    if (i >= text.length) return null;
    let j = i; while (j < text.length && isWordAt(text, j)) j++;
    return { from: i, to: j };
  }
  /** the first place at or after from where w stands as a whole word (not inside a longer one) -> index | -1 */
  function findWord(text, w, from) {
    for (let i = text.indexOf(w, from); i >= 0; i = text.indexOf(w, i + 1)) if (!isWordAt(text, i - 1) && !isWordAt(text, i + w.length)) return i;
    return -1;
  }

  /* ---------- keyword completion ---------- */
  const WORDS_LAST = new RegExp('(' + WCH + '+)[^\\p{L}\\p{M}\\p{N}_]*$', 'u'); // the last word, and what was typed after it
  const AC_MAX = 8, HIST_MAX = 500, AC_BYTES = 1024, UNDO_MAX = 1000;
  /** UTF-8 bytes of the UTF-16 unit at i (a surrogate pair: 2 + 2) */
  const u8 = (s, i) => { const c = s.charCodeAt(i); return c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdfff ? 2 : 3; };
  /** the text within n bytes (UTF-8) before and after offset o, without a word cut at either edge */
  function around(text, o, n) {
    let a = o, b = o, k = 0;
    while (a > 0 && k + u8(text, a - 1) <= n) { k += u8(text, a - 1); a--; }
    k = 0;
    while (b < text.length && k + u8(text, b) <= n) { k += u8(text, b); b++; }
    if (a > 0 && isWordAt(text, a - 1)) while (a < b && isWordAt(text, a)) a++;
    if (b < text.length && isWordAt(text, b)) while (b > a && isWordAt(text, b - 1)) b--;
    return text.slice(a, b);
  }
  /** one diff of the undo stack: what changed between a and b as one span -> { o, del, ins } | null (no change) */
  function textDiff(a, b) {
    if (a === b) return null;
    let p = 0; const n = Math.min(a.length, b.length);
    while (p < n && a[p] === b[p]) p++;
    let s = 0;
    while (s < n - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    return { o: p, del: a.slice(p, a.length - s), ins: b.slice(p, b.length - s) };
  }
  /* ---------- workspace paths: "/" the root folder, "/a/b" a folder, "/a/b/name.ext" an entry ---------- */
  const normPath = p => '/' + String(p == null ? '' : p).split('/').map(s => s.trim()).filter(Boolean).join('/');
  /** a folder's path from the listing's folders ("/" for the root) */
  function folderPathOf(folders, fid) {
    const out = [];
    for (let f = folders.find(x => x.id === fid), n = 0; f && f.id !== 'root' && n < 1000; f = f.parent ? folders.find(x => x.id === f.parent) : null, n++) out.unshift(f.name);
    return '/' + out.join('/');
  }
  const entryPathOf = (folders, e) => normPath(folderPathOf(folders, e.folder) + '/' + e.name + (e.ext ? '.' + e.ext : ''));
  /** the folder at path p -> { id, … } | null */
  function folderByPath(folders, p) { p = normPath(p); return folders.find(f => folderPathOf(folders, f.id) === p) || (p === '/' ? { id: 'root' } : null); }
  /** the entry at path p (of one of types, when given) -> entry | null */
  function entryByPath(listing, p, types) { p = normPath(p); return listing.entries.find(e => (!types || types.includes(e.type)) && entryPathOf(listing.folders, e) === p) || null; }
  /** the session's keyword history (words typed into a window), shared by the witmed windows of the page; latest last */
  const HISTORY = [];
  /** the words of text, most frequent first (ties: first seen first), each at least two characters */
  function wordList(text) {
    const n = new Map();
    for (const m of String(text).matchAll(WORDS)) if (m[0].length > 1) n.set(m[0], (n.get(m[0]) || 0) + 1);
    return [...n.keys()].sort((a, b) => n.get(b) - n.get(a));
  }
  /** the completions of prefix: history words (latest first) then document words, longer than the prefix -> [word] */
  function suggestions(prefix, history, docWords, max) {
    const out = [], seen = new Set(), add = x => { if (x.length > prefix.length && x.startsWith(prefix) && !seen.has(x)) { seen.add(x); out.push(x); } };
    for (let i = history.length - 1; i >= 0 && out.length < (max || AC_MAX); i--) add(history[i]);
    for (const x of docWords) { if (out.length >= (max || AC_MAX)) break; add(x); }
    return out;
  }

  /* ================= the editing model ================= */
  class Model {
    /** o: { name, ext, eid, host, view: { rows, cols, gutter }, settings: { w, h, esc } }
     *  host (all optional, may return promises): snippets() -> [{ name, text, store }], saveSnippet(name, text),
     *  deleteSnippet(snippet), commit(text, message) -> { version }, saveAs(name, ext, text, folderPath) -> { name, ext, eid } | null,
     *  folders() -> [folder path], here() -> the open file's folder path, paths() -> [file path], open(path) -> { text, name, ext, eid } | null,
     *  reset() (a new scratch buffer), quit(), asked() (a prompt is up: draw it), saveSettings(settings), saveWrap(on), theme(), dark(), help();
     *  wrap: lines wrapped on the screen; history: the keyword history array (default: the page's) */
    constructor(text, o) {
      o = o || {};
      this.host = o.host || {};
      this.view = Object.assign({ rows: 24, cols: 80, gutter: 0 }, o.view);
      this.settings = Object.assign({}, DEFAULTS, o.settings);
      this.history = o.history || HISTORY; this.wrap = !!o.wrap; this.noAc = false; this.rev = 0;
      this.load(text, o);
    }
    /** a file's text (o: { name, ext, eid }) in place of what was there: the cursor at the start, navigation mode, no undo */
    load(text, o) {
      o = o || {};
      this.lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
      this.base = this.getText();
      this.name = o.name || ''; this.ext = o.ext || 'txt'; this.eid = o.eid || null;
      this.cur = { l: 0, c: 0 }; this.wantX = null;
      this.top = 0; this.left = 0;
      this.mode = 'nav'; this.win = null; this.prompt = null; this.menu = null; this.mark = null; this.chain = null;
      this.msg = ''; this.undoStack = []; this.redoStack = []; this.pending = null;
      this.ac = null; this.acOff = false; this.docW = null; this.docWKey = null;
      this.last = null;
      this.del = null; // delete mode: the marked lines (a Set of line numbers)
      this.dup = null; // duplicate mode: { marks: [{ l, c }] cursor markers, src, dst: line numbers | null }
      this.changed();
    }
    /* ---------- text ---------- */
    getText() { return this.lines.join('\n'); }
    dirty() { return this.getText() !== this.base; }
    setText(t) { this.lines = String(t).split('\n'); this.clampCur(); this.changed(); }
    changed() { this.rev++; this.sealUndo(); }
    off(l, c) { let o = 0; for (let i = 0; i < l; i++) o += this.lines[i].length + 1; return o + c; }
    pos(o) { let l = 0; while (l < this.lines.length - 1 && o > this.lines[l].length) { o -= this.lines[l].length + 1; l++; } return { l, c: clamp(o, 0, this.lines[l].length) }; }
    offset() { return this.off(this.cur.l, this.cur.c); }
    clampCur() { this.cur.l = clamp(this.cur.l, 0, this.lines.length - 1); this.cur.c = clamp(this.cur.c, 0, this.lines[this.cur.l].length); }
    /* undo / redo: a diff stack without branches. pushUndo notes the text before an edit; the edit's changed() turns it
       into one diff { o, del, ins, c0, c1 } (the cursor before / after). A new edit clears the redo side. */
    pushUndo() { if (!this.pending) this.pending = { text: this.getText(), l: this.cur.l, c: this.cur.c }; }
    sealUndo() {
      const p = this.pending; if (!p) return;
      this.pending = null;
      const d = textDiff(p.text, this.getText()); if (!d) return;
      d.c0 = { l: p.l, c: p.c }; d.c1 = { l: this.cur.l, c: this.cur.c };
      this.undoStack.push(d); if (this.undoStack.length > UNDO_MAX) this.undoStack.shift();
      this.redoStack = [];
    }
    /** a diff applied forward (redo) or backward (undo) */
    applyDiff(d, back) {
      const t = this.getText(), cut = back ? d.ins : d.del, put = back ? d.del : d.ins;
      this.lines = (t.slice(0, d.o) + put + t.slice(d.o + cut.length)).split('\n');
      this.cur = Object.assign({}, back ? d.c0 : d.c1); this.clampCur(); this.wantX = null;
      this.rev++;
    }
    undo() { this.sealUndo(); const d = this.undoStack.pop(); if (!d) { this.msg = _t('되돌릴 것이 없습니다'); return; } this.applyDiff(d, true); this.redoStack.push(d); }
    redo() { this.sealUndo(); const d = this.redoStack.pop(); if (!d) { this.msg = _t('다시 할 것이 없습니다'); return; } this.applyDiff(d, false); this.undoStack.push(d); }
    /* ---------- the screen: document rows above one status row; the gutter (line numbers) on the left ---------- */
    docRows() { return Math.max(1, this.view.rows - 1); }
    textCols() { return Math.max(1, this.view.cols - this.view.gutter); }
    curCell() { return cells(this.lines[this.cur.l].slice(0, this.cur.c)); }
    /* line wrapping (display only): a line takes as many screen rows as its cells need, broken before the character
       that would not fit; the document, the cursor and hjkl stay on whole lines */
    /** the UTF-16 index each screen row of line l starts at ([0] when not wrapping) */
    wrapStarts(l) {
      return this.wrap ? wrapAt(this.lines[l], this.textCols()) : [0];
    }
    rowsOf(l) { return this.wrapStarts(l).length; }
    /** which screen row of its line the cursor is on -> { k, start } */
    curSub() { const st = this.wrapStarts(this.cur.l); let k = st.length - 1; while (k > 0 && st[k] > this.cur.c) k--; return { k, start: st[k] }; }
    scroll() {
      const R = this.docRows(), C = this.textCols(), x = this.curCell();
      if (this.wrap) {
        this.left = 0;
        if (this.cur.l < this.top) { this.top = this.cur.l; return; }
        if (this.cur.l - this.top >= R) this.top = this.cur.l - R + 1; // each line takes a row at least
        let need = this.curSub().k + 1;
        for (let l = this.top; l < this.cur.l; l++) need += this.rowsOf(l);
        while (need > R && this.top < this.cur.l) { need -= this.rowsOf(this.top); this.top++; }
        return;
      }
      if (this.cur.l < this.top) this.top = this.cur.l; else if (this.cur.l >= this.top + R) this.top = this.cur.l - R + 1;
      if (x < this.left) this.left = Math.max(0, x - 4); else if (x >= this.left + C) this.left = x - C + 1 + Math.min(8, C >> 2);
    }
    /** the cursor's cell on the screen (after scrolling it into view) */
    cursorScreen() {
      this.scroll();
      if (!this.wrap) return { row: this.cur.l - this.top, col: this.view.gutter + this.curCell() - this.left };
      const sub = this.curSub(); let row = sub.k;
      for (let l = this.top; l < this.cur.l; l++) row += this.rowsOf(l);
      return { row, col: this.view.gutter + cells(this.lines[this.cur.l].slice(sub.start, this.cur.c)) };
    }
    /** the document rows on the screen, top to bottom -> [{ l, sub, start, end }] (UTF-16 range of line l) */
    visualRows() {
      this.scroll();
      const R = this.docRows(), out = [];
      for (let l = this.top; l < this.lines.length && out.length < R; l++) {
        const st = this.wrapStarts(l), n = this.lines[l].length;
        for (let k = 0; k < st.length && out.length < R; k++) out.push({ l, sub: k, start: st[k], end: k + 1 < st.length ? st[k + 1] : n });
      }
      return out;
    }
    /** the document position at screen row row, screen column x (the gutter included) -> { l, c } | null */
    posAt(row, x) {
      const vr = this.visualRows()[row]; if (!vr) return null;
      const s = this.lines[vr.l], cx = Math.max(0, x - this.view.gutter + (this.wrap ? 0 : this.left));
      let c = vr.start + indexAtCell(s.slice(vr.start, vr.end), cx);
      if (vr.end < s.length && c >= vr.end) c = prevIdx(s, vr.end); // past a wrapped row: its last character
      return { l: vr.l, c };
    }
    toggleWrap() {
      this.wrap = !this.wrap; this.left = 0;
      this.msg = this.wrap ? _t('줄 바꿈 켬') : _t('줄 바꿈 끔');
      if (this.host.saveWrap) this.host.saveWrap(this.wrap);
    }
    /* ---------- navigation (vi-style) ---------- */
    moveH(d) { const s = this.lines[this.cur.l]; this.cur.c = d < 0 ? prevIdx(s, this.cur.c) : nextIdx(s, this.cur.c); this.wantX = null; }
    moveV(d) {
      if (this.wantX == null) this.wantX = this.curCell();
      this.cur.l = clamp(this.cur.l + d, 0, this.lines.length - 1);
      this.cur.c = indexAtCell(this.lines[this.cur.l], this.wantX);
    }
    lineStart() { this.cur.c = 0; this.wantX = null; }
    lineEnd() { this.cur.c = this.lines[this.cur.l].length; this.wantX = null; }
    /** cursor keys shared by navigation mode and the window's standby (hjkl in navigation and while the chained search hides
     *  the window, not in standby: l is a standby key) */
    moveKey(k, vi) {
      if (k === 'ArrowLeft' || (vi && k === 'h')) this.moveH(-1);
      else if (k === 'ArrowRight' || (vi && k === 'l')) this.moveH(1);
      else if (k === 'ArrowDown' || (vi && k === 'j')) this.moveV(1);
      else if (k === 'ArrowUp' || (vi && k === 'k')) this.moveV(-1);
      else if (k === '0' || k === 'Home') this.lineStart();
      else if (k === '-' || k === 'End') this.lineEnd();
      else if (k === 'PageDown' || k === 'PageUp') this.moveV((k === 'PageUp' ? -1 : 1) * Math.max(1, this.docRows() - 1));
      else return false;
      return true;
    }
    /* ---------- the window ---------- */
    winText() { return this.win ? this.win.lines.join('\n') : ''; }
    winEmpty() { return !this.win || (this.win.lines.length === 1 && this.win.lines[0] === ''); }
    setWinText(t) { const w = this.win; w.lines = String(t).split('\n'); w.r = w.lines.length - 1; w.c = w.lines[w.r].length; }
    /** open a window at the cursor in state 'active' or 'standby', holding text */
    openWindow(state, text) {
      const p = this.cursorScreen();
      this.win = { state, lines: [''], r: 0, c: 0, scroll: 0, hs: 0, anchor: p, w: 0, h: 0, pos: null };
      if (text != null) this.setWinText(text);
      this.mode = 'window'; this.mark = null; this.chain = null; this.win.hidden = false;
      this.shape();
    }
    /** size and place the window from the settings and its anchor (the cursor cell it was opened at) */
    shape() {
      const w = this.win, s = this.settings, R = this.docRows(), C = this.view.cols;
      const Wd = Math.min(s.w + 2, C), Ht = Math.min(s.h + 2, R); // a one-cell frame around the content
      w.w = Math.max(1, Wd - 2); w.h = Math.max(1, Ht - 2); w.esc = s.esc;
      w.pos = place(w.anchor.row, w.anchor.col, Wd, Ht, R, C);
    }
    closeWindow() { this.win = null; this.mode = this.dup ? 'dup' : 'nav'; this.menu = null; this.mark = null; this.chain = null; } // a window of duplicate mode goes back to it
    /**
     * The window's screen rows -> { rows: [{ k, sub, start, end }] (UTF-16 range of window line k), cur: the cursor's row }.
     * With line wrapping on (e in navigation) the window's lines wrap as the document's do, at the same width.
     */
    winVisualRows() {
      const w = this.win, rows = [], TC = this.textCols(); let cur = 0;
      w.lines.forEach((s, k) => {
        const st = this.wrap ? wrapAt(s, TC) : [0];
        st.forEach((a, j) => {
          const end = j + 1 < st.length ? st[j + 1] : s.length;
          if (k === w.r && w.c >= a && (w.c < end || j + 1 === st.length)) cur = rows.length;
          rows.push({ k, sub: j, start: a, end });
        });
      });
      return { rows, cur };
    }
    /** keep the window's cursor in its view */
    winScroll() {
      const w = this.win; if (!w) return;
      if (w.r < w.scroll) w.scroll = w.r; else if (w.r >= w.scroll + w.h) w.scroll = w.r - w.h + 1;
      const x = cells(w.lines[w.r].slice(0, w.c));
      if (x < w.hs) w.hs = Math.max(0, x - 2); else if (x >= w.hs + w.w) w.hs = x - w.w + 1;
    }
    /* ---------- keyword completion in the active window ---------- */
    noteWord(x) {
      if (!x || x.length < 2) return;
      const h = this.history, i = h.lastIndexOf(x);
      if (i >= 0) h.splice(i, 1);
      h.push(x); if (h.length > HIST_MAX) h.splice(0, h.length - HIST_MAX);
    }
    noteWords(text) { for (const m of String(text).matchAll(WORDS)) this.noteWord(m[0]); }
    /** the word that ends at the window cursor ('' when the cursor is not right after a word) */
    acPrefix() { const w = this.win, m = WORD_END.exec(w.lines[w.r].slice(0, w.c)); return m ? m[0] : ''; }
    /** the document's words within 1 kB (UTF-8) before and after the document cursor */
    docWords() {
      const o = this.offset(), key = this.rev + ':' + o;
      if (this.docWKey !== key || !this.docW) { this.docW = wordList(around(this.getText(), o, AC_BYTES)); this.docWKey = key; }
      return this.docW;
    }
    /** the suggestion list for the active window -> { prefix, items, i (-1: none chosen) } | null; kept while the cursor stays */
    suggest() {
      const w = this.win;
      if (!w || w.state !== 'active' || this.prompt || this.menu || this.acOff || this.noAc) return (this.ac = null);
      const a = this.ac;
      if (a && a.r === w.r && a.c === w.c && a.line === w.lines[w.r]) return a;
      const prefix = this.acPrefix(), items = prefix ? suggestions(prefix, this.history, this.docWords()) : [];
      return (this.ac = items.length ? { prefix, items, i: -1, r: w.r, c: w.c, line: w.lines[w.r] } : null);
    }
    /** l in the list: the rest of the chosen word typed */
    acAccept() {
      const a = this.ac, x = a.items[a.i];
      this.winInsert(x.slice(a.prefix.length)); this.noteWord(x);
      this.acOff = true; // until the text changes again
    }
    /** a word finished by what was just typed goes into the history */
    noteTyped() { const w = this.win, s = w.lines[w.r].slice(0, w.c); if (WORD_END.test(s)) return; const m = WORDS_LAST.exec(s); if (m) this.noteWord(m[1]); }
    /* ---------- the key button bar ---------- */
    /**
     * The buttons for the state: every key that does something now, labelled "key : what it does"
     * -> [{ key, label, mods? } | { action: 'input' }]. Keys that only show a hint are left out (q / n / o in standby, Esc
     * outside the list). The text field toggle ('input') comes first wherever text is typed.
     */
    barKeys() {
      const B = (key, name, what, mods) => Object.assign({ key, label: `${name} : ${_t(what)}` }, mods ? { mods } : {});
      const moves = vi => (vi ? [B('h', 'h', '왼쪽'), B('j', 'j', '아래'), B('k', 'k', '위'), B('l', 'l', '오른쪽')] : []).concat([
        B('0', '0', '줄 처음'), B('-', '-', '줄 끝'), B('ArrowLeft', '←', '왼쪽'), B('ArrowDown', '↓', '아래'), B('ArrowUp', '↑', '위'), B('ArrowRight', '→', '오른쪽'),
        B('Home', 'Home', '줄 처음'), B('End', 'End', '줄 끝'), B('PageUp', 'PgUp', '한 화면 위'), B('PageDown', 'PgDn', '한 화면 아래')]);
      const files = [B('O', 'Shift+O', '파일 열기'), B('N', 'Shift+N', '새 파일'), B('Q', 'Shift+Q', '종료')];
      if (this.prompt) {
        const p = this.prompt;
        return [{ action: 'input' }, B('Enter', 'Enter', '확인'), B('Enter', 'Ctrl+Enter', '확인', { ctrl: true }), B('Escape', 'Esc', '취소')]
          .concat(p.complete ? [B('Tab', 'Tab', '자동 완성')] : [])
          .concat([B('Backspace', 'Backspace', '앞 글자 지우기'), B('Delete', 'Delete', '뒤 글자 지우기'), B('ArrowLeft', '←', '왼쪽'), B('ArrowRight', '→', '오른쪽'),
            B('Home', 'Home', '처음'), B('End', 'End', '끝'), B('a', 'Ctrl+A', '처음', { ctrl: true }), B('e', 'Ctrl+E', '끝', { ctrl: true })]);
      }
      if (this.menu) {
        if (this.menu.view) return [B('Escape', 'Esc', '보기 닫기')];
        const any = this.menu.items.length;
        return (any ? [B('j', 'j', '아래'), B('ArrowDown', '↓', '아래'), B('k', 'k', '위'), B('ArrowUp', '↑', '위'), B('Enter', 'Enter', '보기'), B('v', 'v', '보기'),
          B('x', 'x', '삭제'), B('Delete', 'Delete', '삭제')] : []).concat([B('q', 'q', '닫기'), B('Escape', 'Esc', '닫기')]);
      }
      if (this.mode === 'nav') {
        return [B('w', 'w', '창 열기'), B('d', 'd', '삭제 모드'), B('m', 'm', '복제 모드'), B('u', 'u', '실행 취소'), B('U', 'Shift+U', '다시 실행'), B('e', 'e', '줄바꿈 보기'),
          B('r', 'r', '이동 반복')].concat(moves(true), files,
          this.host.theme ? [B('t', 't', '테마 바꾸기')] : [], this.host.dark ? [B('T', 'Shift+T', '어두운 테마')] : [], this.host.help ? [B('?', '?', '도움말')] : []);
      }
      if (this.mode === 'del') return [B('x', 'x', '줄 표시'), B('d', 'd', '줄 표시'), B('Enter', 'Enter', '표시한 줄 삭제'), B('q', 'q', '취소'), B('Escape', 'Esc', '취소')].concat(moves(true));
      if (this.mode === 'dup') return [B('r', 'r', '커서 마커'), B('s', 's', 'src 줄'), B('d', 'd', 'dst 줄'), B('w', 'w', '창 열기'), B('q', 'q', '탐색 모드')].concat(moves(true));
      const w = this.win;
      if (w.state === 'active') {
        const ac = this.suggest();
        const newline = [B('Enter', 'Shift+Enter', '줄바꿈', { shift: true }), B('Enter', 'Ctrl+Enter', '줄바꿈', { ctrl: true })];
        const ctrl = [B('p', 'Ctrl+P', '위 줄', { ctrl: true }), B('n', 'Ctrl+N', '아래 줄', { ctrl: true }), B('b', 'Ctrl+B', '왼쪽', { ctrl: true }), B('f', 'Ctrl+F', '오른쪽', { ctrl: true }),
          B('a', 'Ctrl+A', '줄 처음', { ctrl: true }), B('e', 'Ctrl+E', '줄 끝', { ctrl: true })];
        if (ac && ac.inList) return [B('e', 'e', '이전 항목'), B('p', 'p', '이전 항목'), B('f', 'f', '다음 항목'), B('k', 'k', '다음 항목'), B('l', 'l', '고른 단어 입력'), B('Backspace', 'Backspace', '목록 나가기'), B('Enter', 'Enter', '목록 나가며 줄바꿈'),
          B('Escape', 'Esc', '목록 숨기기')].concat(newline, ctrl);
        const atEsc = w.lines[w.r] === w.esc;
        const enter = atEsc ? B('Enter', 'Enter', '대기 상태로') : ac ? B('Enter', 'Enter', '자동완성 목록') : B('Enter', 'Enter', '줄바꿈');
        return [{ action: 'input' }, enter].concat(newline, ac ? [B('Escape', 'Esc', '목록 숨기기')] : [], [B('Tab', 'Tab', '들여쓰기'), B('Backspace', 'Backspace', '앞 글자 지우기'),
          B('Delete', 'Delete', '뒤 글자 지우기'), B('ArrowLeft', '←', '왼쪽'), B('ArrowRight', '→', '오른쪽'), B('ArrowUp', '↑', '위 줄'), B('ArrowDown', '↓', '아래 줄'),
          B('Home', 'Home', '줄 처음'), B('End', 'End', '줄 끝')], ctrl);
      }
      if (w.hidden) return [B('f', 'f', '다음 찾기'), B('F', 'Shift+F', '창 다시 보기'), B('Escape', 'Esc', '창 다시 보기')].concat(moves(true));
      return [B('i', 'i', '커서에 넣기'), B('a', 'a', '줄 끝에 넣기'), B('e', 'e', '입력 상태로'), B('f', 'f', '단어 찾기'), B('r', 'r', '줄 가져오기'), B('b', 'b', '글자 K개 가져오기'),
        B('d', 'd', '창 버리기'), B('s', 's', '스니펫 저장'), B('l', 'l', '스니펫으로 바꾸기'), B('p', 'p', '스니펫 덧붙이기'), B('c', 'c', '창 설정'), B('D', 'Shift+D', '스니펫 메뉴'),
        B('S', 'Shift+S', '저장')].concat(files, moves(false));
    }
    /* ---------- the prompt on the window's top row ---------- */
    /** ask for a line of text -> Promise<string | null> (null: Esc). A prompt starts empty unless the spec gives it a
     *  default (only the file name of S: the opened file's). opts.complete: candidates for Tab */
    ask(label, value, opts) {
      if (this.prompt) this.prompt.resolve(null);
      return new Promise(resolve => {
        const v = value == null ? '' : String(value);
        this.prompt = { label, value: v, caret: v.length, complete: (opts && opts.complete) || null, tab: null, resolve: x => { this.prompt = null; resolve(x); } };
        if (this.host.asked) this.host.asked(); // a prompt asked after an await (a second question, a list from the host) is drawn at once
      });
    }
    promptKey(k, m) {
      const p = this.prompt;
      if (k === 'Enter') { p.resolve(p.value); return true; } // Mod+Enter too
      if (m.ctrl && !m.alt && /^[ae]$/i.test(k)) { p.caret = k.toLowerCase() === 'a' ? 0 : p.value.length; return true; } // Ctrl+A / Ctrl+E: start / end
      if (m.ctrl || m.alt) return false; // paste and the browser's own keys
      if (k !== 'Tab') p.tab = null;
      if (k === 'Enter') { p.resolve(p.value); return true; }
      if (k === 'Escape') { p.resolve(null); return true; }
      if (k === 'Backspace') { if (p.caret > 0) { const a = prevIdx(p.value, p.caret); p.value = p.value.slice(0, a) + p.value.slice(p.caret); p.caret = a; } return true; }
      if (k === 'Delete') { p.value = p.value.slice(0, p.caret) + p.value.slice(nextIdx(p.value, p.caret)); return true; }
      if (k === 'ArrowLeft') { p.caret = prevIdx(p.value, p.caret); return true; }
      if (k === 'ArrowRight') { p.caret = nextIdx(p.value, p.caret); return true; }
      if (k === 'Home') { p.caret = 0; return true; }
      if (k === 'End') { p.caret = p.value.length; return true; }
      if (k === 'Tab') {
        if (p.complete) {
          if (!p.tab) p.tab = { base: p.value, i: -1 };
          const list = p.complete.filter(x => x.startsWith(p.tab.base));
          if (list.length) { p.tab.i = (p.tab.i + 1) % list.length; p.value = list[p.tab.i]; p.caret = p.value.length; }
        }
        return true;
      }
      if (k.length === 1 || (k.length === 2 && /[\ud800-\udbff]/.test(k[0]))) { this.typePrompt(k); return true; }
      return true; // nothing else leaves the prompt
    }
    typePrompt(str) { const p = this.prompt; str = String(str).replace(/[\r\n]+/g, ' '); p.value = p.value.slice(0, p.caret) + str + p.value.slice(p.caret); p.caret += str.length; }
    /* ---------- input ---------- */
    /** is text typed now (letters, IME) taken as text rather than as commands? */
    wantsText() { return !!this.prompt || (!this.menu && !!this.win && this.win.state === 'active'); }
    /** text from the keyboard (IME, paste): into the prompt or the active window */
    type(str) {
      if (!str) return false;
      if (this.prompt) { this.typePrompt(str); return true; }
      if (!this.wantsText()) return false;
      const parts = String(str).replace(/\r\n?/g, '\n').split('\n');
      parts.forEach((s, i) => {
        if (i) this.winNewline();
        const w = this.win, pm = WORD_END.exec(w.lines[w.r].slice(0, w.c)), from = w.c - (pm ? pm[0].length : 0);
        this.winInsert(s);
        this.noteWords(w.lines[w.r].slice(from, w.c).replace(WORD_END, '')); // the words it finished (one still being typed waits)
      });
      return true;
    }
    winInsert(s) { const w = this.win, line = w.lines[w.r]; w.lines[w.r] = line.slice(0, w.c) + s + line.slice(w.c); w.c += s.length; this.acOff = false; }
    winNewline() { const w = this.win, line = w.lines[w.r]; this.noteWords(line.slice(0, w.c)); w.lines.splice(w.r, 1, line.slice(0, w.c), line.slice(w.c)); w.r++; w.c = 0; this.acOff = false; }
    /**
     * One key. k: KeyboardEvent.key ('a', 'Enter', 'ArrowUp' …), m: { ctrl, alt, shift }. -> true when it was taken;
     * a key that needs more input (a prompt, the server) returns a promise that settles when it is done.
     */
    key(k, m) {
      m = m || {};
      if (k !== 'f') this.chain = null;
      if (this.prompt) return this.promptKey(k, m);
      if (this.menu) return this.menuKey(k, m);
      this.msg = '';
      if (this.mode === 'nav') return this.navKey(k, m);
      if (this.mode === 'del') return this.delKey(k, m);
      if (this.mode === 'dup') return this.dupKey(k, m);
      if (this.win.state === 'active') return this.activeKey(k, m);
      return this.standbyKey(k, m);
    }
    navKey(k, m) {
      this.mark = null;
      if (m.ctrl || m.alt) return false;
      if (this.moveKey(k, true)) { this.last = k; return true; } // the last navigation, for r
      switch (k) {
        case 'w': return this.startWindow();
        case 'd': this.mode = 'del'; this.del = new Set(); return true; // delete mode
        case 'm': this.mode = 'dup'; this.dup = { marks: [], src: null, dst: null }; return true; // duplicate mode
        case 'u': this.undo(); return true;
        case 'U': this.redo(); return true;
        case 'e': this.toggleWrap(); return true;
        case 'r': return this.repeatAsk();
        case 'O': return this.openAsk();
        case 'N': return this.newAsk();
        case 'Q': return this.quitAsk();
        case 't': if (this.host.theme) this.host.theme(); return true;
        case 'T': if (this.host.dark) this.host.dark(); return true;
        case '?': if (this.host.help) this.host.help(); return true;
      }
      return false;
    }
    /* ---------- delete mode (d): x or d marks / unmarks the current line, Enter deletes the marked lines ---------- */
    delKey(k, m) {
      if (m.ctrl || m.alt) return false;
      if (this.moveKey(k, true)) return true;
      const D = this.del;
      if (k === 'x' || k === 'd') { const l = this.cur.l; if (D.has(l)) D.delete(l); else D.add(l); return true; }
      if (k === 'Enter') {
        if (!D.size) { this.msg = _t('지울 줄을 x 또는 d로 표시하세요'); return true; }
        const first = Math.min(...D), n = D.size;
        this.pushUndo();
        this.lines = this.lines.filter((_, i) => !D.has(i)); if (!this.lines.length) this.lines = [''];
        this.cur = { l: Math.min(first, this.lines.length - 1), c: 0 }; this.wantX = null; this.changed();
        this.del = null; this.mode = 'nav'; this.msg = _t('{0}줄을 지웠습니다', n);
        return true;
      }
      if (k === 'Escape' || k === 'q') { this.del = null; this.mode = 'nav'; return true; } // leaves without deleting
      this.msg = _t('삭제 모드: x · d 줄 표시 · Enter 표시한 줄 삭제 · hjkl 0 - 이동 · Esc 취소');
      return true;
    }
    /* ---------- duplicate mode (m): cursor markers (r), one src / dst pair at line starts (s, d); w opens a window whose
       edits go to every marker; q back to navigation. The range: the lines from the src line to the dst line, both in. ---------- */
    dupKey(k, m) {
      if (m.ctrl || m.alt) return false;
      if (this.moveKey(k, true)) return true;
      const D = this.dup, c = this.cur;
      switch (k) {
        case 'r': { const i = D.marks.findIndex(p => p.l === c.l && p.c === c.c); if (i >= 0) D.marks.splice(i, 1); else D.marks.push({ l: c.l, c: c.c }); return true; }
        case 's': D.src = c.l; return true;
        case 'd': D.dst = c.l; return true;
        case 'w': return this.startWindow();
        case 'q': this.dup = null; this.mode = 'nav'; return true;
      }
      this.msg = _t('복제 모드: r 커서 마커 · s src · d dst · w 창 (모든 마커에 적용) · q 탐색 모드 · hjkl 0 - 이동');
      return true;
    }
    /** the markers the src-dst range places: the start of every line in it (placed again whenever the range changes) -> [{ l, c }] */
    rangeMarks() {
      const D = this.dup; if (!D || D.src == null || D.dst == null) return [];
      const a = clamp(Math.min(D.src, D.dst), 0, this.lines.length - 1), b = clamp(Math.max(D.src, D.dst), 0, this.lines.length - 1), out = [];
      for (let l = a; l <= b; l++) out.push({ l, c: 0 });
      return out;
    }
    /** where the window's edits go in duplicate mode: the cursor markers and the range's markers (the cursor itself is not one) -> [offset], sorted */
    dupTargets() {
      const D = this.dup, ps = D.marks.concat(this.rangeMarks());
      return [...new Set(ps.map(p => { const l = clamp(p.l, 0, this.lines.length - 1); return this.off(l, clamp(p.c, 0, this.lines[l].length)); }))].sort((a, b) => a - b);
    }
    /** the src-dst range as offsets [from, to) (to: the end of the later line, its line break out) | null when not both set */
    dupRange() {
      const D = this.dup; if (D.src == null || D.dst == null) return null;
      const a = clamp(Math.min(D.src, D.dst), 0, this.lines.length - 1), b = clamp(Math.max(D.src, D.dst), 0, this.lines.length - 1);
      return [this.off(a, 0), this.off(b, this.lines[b].length)];
    }
    /**
     * edits [{ o, del, ins }] (offsets in the text as it is; apart from each other) made at once, one undo step; the cursor,
     * the cursor markers and the src / dst lines follow the text (a marker at an insertion goes after it)
     */
    applyEdits(edits) {
      edits = edits.slice().sort((a, b) => a.o - b.o);
      const map = x => { let d = 0; for (const e of edits) { if (x < e.o) break; if (x < e.o + e.del) return e.o + d; d += e.ins.length - e.del; } return x + d; };
      const D = this.dup, text = this.getText();
      const marks = D ? D.marks.map(p => map(this.off(clamp(p.l, 0, this.lines.length - 1), Math.min(p.c, this.lines[clamp(p.l, 0, this.lines.length - 1)].length)))) : [];
      const sd = D ? [D.src, D.dst].map(l => l == null ? null : map(this.off(clamp(l, 0, this.lines.length - 1), 0))) : [];
      const cur = map(this.offset());
      let out = '', at = 0;
      for (const e of edits) { out += text.slice(at, e.o) + e.ins; at = e.o + e.del; }
      out += text.slice(at);
      this.pushUndo();
      this.lines = out.split('\n');
      this.cur = this.pos(cur); this.wantX = null;
      if (D) {
        const seen = new Set();
        D.marks = marks.map(o => this.pos(o)).filter(p => { const k = p.l + ':' + p.c; if (seen.has(k)) return false; seen.add(k); return true; });
        [D.src, D.dst] = sd.map(o => o == null ? null : this.pos(o).l);
      }
      this.changed();
    }
    /** i / a in a window of duplicate mode: its text at every marker (a: at the end of each marker's line) */
    dupInsert(t, atEnd) {
      const os = [...new Set(this.dupTargets().map(o => { if (!atEnd) return o; const p = this.pos(o); return this.off(p.l, this.lines[p.l].length); }))];
      if (t) this.applyEdits(os.map(o => ({ o, del: 0, ins: t })));
    }
    /**
     * r / b in a window of duplicate mode: the selected range read into the window, one window line for each document line,
     * in line order: r each line whole (K null), b K characters from each line's start. They are taken out of the document,
     * as r / b take outside duplicate mode. With no src-dst range: from the lines of the cursor markers (b: K characters
     * after each marker) -> how many lines were read
     */
    dupRead(K) {
      const R = this.dupRange();
      const targets = R ? this.rangeMarks().map(p => this.off(p.l, 0)) : this.dupTargets();
      const iv = [];
      for (const o of [...new Set(targets)].sort((a, b) => a - b)) {
        const p = this.pos(o), s = this.lines[p.l];
        let a = K == null ? this.off(p.l, 0) : o, e = p.c;
        if (K == null) e = s.length; else for (let n = 0; n < K && e < s.length; n++) e = nextIdx(s, e);
        const b = K == null ? this.off(p.l, s.length) : this.off(p.l, e);
        if (iv.length && a <= iv[iv.length - 1][1]) { iv[iv.length - 1][1] = Math.max(iv[iv.length - 1][1], b); continue; } // one line, two markers
        iv.push([a, b]);
      }
      const text = this.getText(), parts = iv.map(([a, b]) => text.slice(a, b));
      if (!parts.some(x => x)) { this.msg = R ? _t('범위 안에 읽어 올 글자가 없습니다') : _t('읽어 올 글자가 없습니다'); return 0; }
      this.applyEdits(iv.filter(([a, b]) => b > a).map(([a, b]) => ({ o: a, del: b - a, ins: '' })));
      const read = parts.join('\n');
      if (this.winEmpty()) this.setWinText(read);
      else this.setWinText(this.winText() + '\n' + read); // after the window's text, each read line a line of its own
      this.msg = _t('{0}줄을 창으로 읽어 왔습니다', parts.length);
      return parts.length;
    }
    /** the screen cell of a document position (no scrolling) -> { row, col } | null when it is not on the screen */
    screenOf(l, c) {
      this.scroll();
      const G = this.view.gutter, s = this.lines[l]; if (s == null) return null;
      c = Math.min(c, s.length);
      if (!this.wrap) { const row = l - this.top, col = G + cells(s.slice(0, c)) - this.left; return row >= 0 && row < this.docRows() && col >= G && col < this.view.cols ? { row, col } : null; }
      const vr = this.visualRows(), i = vr.findIndex((v, j) => v.l === l && (c < v.end || !vr[j + 1] || vr[j + 1].l !== l));
      return i < 0 ? null : { row: i, col: G + cells(s.slice(vr[i].start, c)) };
    }
    /** r: the last navigation move (hjkl, arrows, 0, -, Home, End, PageUp/Down) again, n times (n asked on the status line) */
    async repeatAsk() {
      const k = this.last;
      if (!k) { this.msg = _t('반복할 이동이 없습니다'); return true; }
      const v = await this.ask(_t('반복 횟수'), '');
      if (v == null) return true;
      const n = parseInt(v, 10);
      if (!(n > 0)) { this.msg = _t('횟수는 1 이상의 정수입니다'); return true; }
      for (let i = 0, N = Math.min(n, 10000); i < N; i++) this.moveKey(k, true);
      return true;
    }
    /** w: a window opens at the cursor, active at once (its size and escape pattern: the settings, c in standby changes them).
     *  In duplicate mode only with a marker to apply it to. */
    startWindow() {
      if (this.dup && !this.dupTargets().length) { this.msg = _t('마커가 없어 창을 열 수 없습니다 (r 커서 마커 · s · d 범위)'); return true; }
      this.openWindow('active');
      return true;
    }
    /* ---------- files: Shift+O open (a path), Shift+N a new scratch buffer, Shift+Q quit ---------- */
    /** unsaved changes: ask before they go -> whether to go on */
    async dropOk(q) { if (!this.dirty()) return true; const v = await this.ask(q, ''); return v != null && /^y/i.test(v.trim()); }
    async openAsk() {
      const list = this.host.paths ? (await this.host.paths()) || [] : [];
      const v = await this.ask(_t('열 파일 경로 (Tab 완성)'), '', { complete: list });
      if (v == null || !v.trim()) return true;
      if (!await this.dropOk(_t('저장하지 않은 변경을 버릴까요? (y)'))) return true;
      try {
        const r = this.host.open ? await this.host.open(normPath(v)) : null;
        if (!r) { this.msg = _t('파일이 없습니다: {0}', normPath(v)); return true; }
        this.load(r.text, r); this.msg = _t('열었습니다: {0}', this.fullName());
      } catch (e) { this.msg = e.message; }
      return true;
    }
    async newAsk() {
      if (!await this.dropOk(_t('저장하지 않은 변경을 버릴까요? (y)'))) return true;
      if (this.host.reset) this.host.reset();
      this.load('', {}); this.msg = _t('새 파일 (스크래치 버퍼)');
      return true;
    }
    async quitAsk() {
      if (!await this.dropOk(_t('저장하지 않은 변경이 있습니다. 종료할까요? (y)'))) return true;
      this.closed = true; if (this.host.quit) this.host.quit();
      return true;
    }
    applySettings(s) { this.settings = s; if (this.host.saveSettings) this.host.saveSettings(s); if (this.win) { this.shape(); this.winScroll(); } }
    activeKey(k, m) {
      const w = this.win, line = () => w.lines[w.r];
      if (k === 'Enter' && (m.shift || m.ctrl || m.alt || m.meta)) { this.ac = null; return this.activeEnter(); } // Shift / Mod+Enter: a new line past the completion
      if (m.ctrl && !m.alt) { // Emacs / Bash-style movement
        const c = k.toLowerCase();
        if (c === 'p') { if (w.r > 0) { w.r--; w.c = Math.min(w.c, line().length); } return true; }
        if (c === 'n') { if (w.r < w.lines.length - 1) { w.r++; w.c = Math.min(w.c, line().length); } return true; }
        if (c === 'f') { w.c = nextIdx(line(), w.c); return true; }
        if (c === 'b') { w.c = prevIdx(line(), w.c); return true; }
        if (c === 'a') { w.c = 0; return true; }
        if (c === 'e') { w.c = line().length; return true; }
        return false;
      }
      if (m.alt) return false;
      const ac = this.suggest();
      if (ac && ac.inList) { // in the suggestion list: e / p previous, f / k next, l types the chosen one; Backspace leaves; Enter leaves + a new line
        const n = ac.items.length;
        if (k === 'e' || k === 'p') { ac.i = (ac.i - 1 + n) % n; return true; }
        if (k === 'f' || k === 'k') { ac.i = (ac.i + 1) % n; return true; }
        if (k === 'l') { this.acAccept(); this.ac = null; return true; }
        if (k === 'Backspace') { ac.inList = false; ac.i = -1; return true; }
        if (k === 'Enter') { this.ac = null; return this.activeEnter(); }
        if (k === 'Escape') { this.acOff = true; this.ac = null; return true; }
        ac.inList = false; ac.i = -1; // any other key: out of the list, then the key as usual
      } else if (ac && k === 'Enter' && line() !== w.esc) { ac.inList = true; ac.i = 0; return true; } // Enter goes into the list
      else if (ac && k === 'Escape') { this.acOff = true; this.ac = null; return true; }
      this.ac = null;
      switch (k) {
        case 'Enter': return this.activeEnter();
        case 'Backspace':
          if (w.c > 0) { const a = prevIdx(line(), w.c); w.lines[w.r] = line().slice(0, a) + line().slice(w.c); w.c = a; }
          else if (w.r > 0) { const p = w.lines[w.r - 1]; w.lines.splice(w.r - 1, 2, p + line()); w.r--; w.c = p.length; }
          this.acOff = false; return true;
        case 'Delete':
          if (w.c < line().length) w.lines[w.r] = line().slice(0, w.c) + line().slice(nextIdx(line(), w.c));
          else if (w.r < w.lines.length - 1) w.lines.splice(w.r, 2, line() + w.lines[w.r + 1]);
          return true;
        case 'ArrowLeft': w.c = prevIdx(line(), w.c); return true;
        case 'ArrowRight': w.c = nextIdx(line(), w.c); return true;
        case 'ArrowUp': if (w.r > 0) { w.r--; w.c = Math.min(w.c, line().length); } return true;
        case 'ArrowDown': if (w.r < w.lines.length - 1) { w.r++; w.c = Math.min(w.c, line().length); } return true;
        case 'Home': w.c = 0; return true;
        case 'End': w.c = line().length; return true;
        case 'Tab': this.winInsert('  '); return true;
        case 'Escape': this.msg = _t('대기 상태로: 빈 줄에 {0} 입력 후 Enter', w.esc); return true;
      }
      if (k.length === 1 || (k.length === 2 && /[\ud800-\udbff]/.test(k[0]))) { this.winInsert(k); this.noteTyped(); return true; }
      return false;
    }
    /** Enter in the active window: the escape pattern alone on its line -> the line goes and the window goes to standby; else a new line */
    activeEnter() {
      const w = this.win;
      if (w.lines[w.r] === w.esc) {
        w.lines.splice(w.r, 1); if (!w.lines.length) w.lines = [''];
        w.r = Math.min(w.r, w.lines.length - 1); w.c = w.lines[w.r].length; w.state = 'standby';
        this.noteWords(this.winText());
        return true;
      }
      this.winNewline(); return true;
    }
    standbyKey(k, m) {
      if (k !== 'f') this.mark = null;
      if (m.ctrl || m.alt) return false;
      if (this.moveKey(k, !!this.win.hidden)) return true; // hidden: hjkl too
      if (this.win.hidden) { // the chained search hides the window: f goes on, Esc or Shift+F shows it again
        if (k === 'f') { this.findChain(); return true; }
        if (k === 'Escape' || k === 'F') { const w = this.win; w.hidden = false; this.chain = null; w.anchor = this.cursorScreen(); this.shape(); return true; } // shown again at the cursor as it is now
        this.msg = _t('검색 중 (창 숨김): f 다음 · hjkl 0 - 이동 · Esc 또는 Shift+F 창 다시 보기');
        return true;
      }
      switch (k) {
        case 'i': this.insertWindow(false); return true;
        case 'a': this.insertWindow(true); return true;
        case 'f': this.findChain(); return true;
        case 'r': this.takeLine(); return true;
        case 'b': return this.takeChars();
        case 'd': this.discard(); return true;
        case 's': return this.saveSnippet();
        case 'l': return this.useSnippet(true);
        case 'p': return this.useSnippet(false);
        case 'e': { const w = this.win; w.state = 'active'; w.r = w.lines.length - 1; w.c = w.lines[w.r].length; this.acOff = true; return true; }
        case 'c': return this.configure();
        case 'D': return this.snippetMenu();
        case 'S': return this.save();
        case 'O': return this.openAsk();
        case 'N': return this.newAsk();
        case 'Q': return this.quitAsk();
        case 'q': case 'n': case 'o': this.msg = _t('Shift+Q 종료 · Shift+N 새 파일 · Shift+O 파일 열기'); return true;
        case 'Escape': this.msg = _t('대기 상태: i a f r b d s l p e c · Shift+D Shift+S Shift+O Shift+N Shift+Q'); return true;
      }
      return false;
    }
    /** i: the window's text at the cursor; a: at the end of the line. The window closes (navigation mode). */
    insertWindow(atEnd) {
      const t = this.winText();
      if (this.dup) { this.dupInsert(t, atEnd); this.closeWindow(); return; } // duplicate mode: at every marker, back to it
      this.putText(t, atEnd);
      this.closeWindow();
    }
    /** text at the cursor (atEnd: at the end of the line); the cursor after it */
    putText(t, atEnd) {
      this.pushUndo();
      if (atEnd) this.cur.c = this.lines[this.cur.l].length;
      const o = this.offset(), text = this.getText();
      this.lines = (text.slice(0, o) + t + text.slice(o)).split('\n');
      this.cur = this.pos(o + t.length); this.changed();
    }
    /** r: the current line added after the window's text (a line of its own); an empty line stays in its place */
    takeLine() {
      if (this.dup) { this.dupRead(null); return; } // duplicate mode: the range's lines, in line order, into the window
      const line = this.cutLine();
      if (this.winEmpty()) this.setWinText(line); else this.setWinText(this.winText() + '\n' + line);
    }
    /** the current line emptied -> what it held */
    cutLine() { const l = this.cur.l, line = this.lines[l]; this.pushUndo(); this.lines[l] = ''; this.cur.c = 0; this.changed(); return line; }
    /** K characters after the cursor removed -> them ('' when there are none) */
    cutChars(K) {
      const s = this.lines[this.cur.l]; let e = this.cur.c;
      for (let n = 0; n < K && e < s.length; n++) e = nextIdx(s, e);
      const part = s.slice(this.cur.c, e);
      if (!part) return '';
      this.pushUndo();
      this.lines[this.cur.l] = s.slice(0, this.cur.c) + s.slice(e); this.changed();
      return part;
    }
    /** an empty current line deleted (not the last line of the document) -> whether it was */
    dropEmptyLine() {
      if (this.lines[this.cur.l] !== '' || this.lines.length < 2) return false;
      this.pushUndo(); this.lines.splice(this.cur.l, 1); this.clampCur(); this.changed();
      return true;
    }
    /** b: K characters after the cursor into the window (at the end of what it holds); K is asked on the window's top row */
    async takeChars() {
      const v = await this.ask(_t('옮길 글자 수 K'), '');
      if (v == null) return true;
      const K = parseInt(v, 10);
      if (!(K > 0)) { this.msg = _t('K는 1 이상의 정수입니다'); return true; }
      if (this.dup) { this.dupRead(K); return true; } // duplicate mode: K characters of each of the range's lines
      const part = this.cutChars(K);
      if (!part) { this.msg = _t('커서 뒤에 글자가 없습니다'); return true; }
      this.setWinText(this.winText() + part);
      return true;
    }
    /** d: the window and what it holds go; on an empty line the line itself goes too */
    discard() {
      if (!this.dup) this.dropEmptyLine(); // duplicate mode: the window goes, nothing else
      this.closeWindow();
    }
    /**
     * f: chained keyword search. The window's first word is looked for from the cursor; pressed again, the word right
     * after the one just found is shown when it is the window's next word, else the first word is looked for after it.
     */
    findChain() {
      this.win.hidden = true;
      const words = this.winText().match(WORDS);
      if (!words) { this.msg = _t('창에 찾을 단어가 없습니다'); return; }
      const text = this.getText(), st = this.chain;
      let hit = null;
      if (st) {
        const nx = nextToken(text, st.to);
        if (st.k + 1 < words.length && nx && text.slice(nx.from, nx.to) === words[st.k + 1]) hit = { k: st.k + 1, from: nx.from, to: nx.to };
      }
      if (!hit) {
        const i = findWord(text, words[0], st ? st.to : this.offset());
        if (i >= 0) hit = { k: 0, from: i, to: i + words[0].length };
      }
      if (!hit) { this.msg = _t('"{0}"을(를) 더 찾지 못했습니다', words[0]); this.mark = st ? { from: st.from, to: st.to } : null; return; }
      this.chain = hit; this.mark = { from: hit.from, to: hit.to };
      this.cur = this.pos(hit.from); this.wantX = null;
    }
    /* ---------- snippets ---------- */
    async snippetList() { try { return (await (this.host.snippets ? this.host.snippets() : [])) || []; } catch (e) { this.msg = e.message; return []; } }
    async saveSnippet() {
      const name = await this.ask(_t('스니펫 이름'), '');
      if (name == null || !name.trim()) return true;
      try { if (this.host.saveSnippet) await this.host.saveSnippet(name.trim(), this.winText()); this.msg = _t('스니펫 "{0}"을(를) 저장했습니다', name.trim()); }
      catch (e) { this.msg = e.message; }
      return true;
    }
    /** l: the window's text replaced by a snippet; p: a snippet added at its end */
    async useSnippet(replace) {
      const list = await this.snippetList();
      const name = await this.ask(replace ? _t('창을 대체할 스니펫 (Tab 완성)') : _t('덧붙일 스니펫 (Tab 완성)'), '', { complete: list.map(s => s.name) });
      if (name == null || !name.trim()) return true;
      const s = list.find(x => x.name === name.trim());
      if (!s) { this.msg = _t('스니펫 "{0}"이(가) 없습니다', name.trim()); return true; }
      this.setWinText(replace ? s.text : this.winText() + s.text);
      return true;
    }
    /** D: the snippet menu (look at a snippet or delete it) inside the window */
    async snippetMenu() { this.menu = { items: await this.snippetList(), i: 0, view: null }; return true; }
    menuKey(k, m) {
      const mn = this.menu;
      if (m.ctrl || m.alt) return false;
      if (mn.view) { mn.view = null; return true; } // any key closes the view
      if (k === 'Escape' || k === 'q') { this.menu = null; return true; }
      if (!mn.items.length) return true;
      if (k === 'ArrowDown' || k === 'j') { mn.i = (mn.i + 1) % mn.items.length; return true; }
      if (k === 'ArrowUp' || k === 'k') { mn.i = (mn.i + mn.items.length - 1) % mn.items.length; return true; }
      if (k === 'Enter' || k === 'v') { mn.view = mn.items[mn.i]; return true; }
      if (k === 'x' || k === 'Delete') return this.menuDelete();
      return true;
    }
    async menuDelete() {
      const mn = this.menu, s = mn.items[mn.i];
      const v = await this.ask(_t('스니펫 "{0}"을(를) 지울까요? (y)', s.name), '');
      if (v == null || !/^y/i.test(v.trim())) return true;
      try { if (this.host.deleteSnippet) await this.host.deleteSnippet(s); mn.items = await this.snippetList(); mn.i = Math.min(mn.i, Math.max(0, mn.items.length - 1)); this.msg = _t('스니펫 "{0}"을(를) 지웠습니다', s.name); }
      catch (e) { this.msg = e.message; }
      return true;
    }
    /** c: the window's size and escape pattern again */
    async configure() {
      const v = await this.ask(_t('창 크기와 이스케이프 패턴 (가로x세로 패턴)'), '');
      if (v == null) return true;
      const s = parseSettings(v, this.settings);
      if (!s) this.msg = _t('설정 형식: 40x8 .'); else this.applySettings(s);
      return true;
    }
    /* ---------- saving ---------- */
    fullName() { return this.name ? `${this.name}.${this.ext}` : ''; }
    /**
     * S: the file name (no path) is asked, filled in with the opened file's. The same name saves the file (a commit of
     * the wspc entry); another name asks for the path (a folder, no name; Tab completes) and saves a new file there.
     */
    async save() {
      const v = await this.ask(_t('파일 이름'), this.fullName()) // the spec's one default: the opened file's name;
      if (v == null) return true;
      const nm = v.trim(); if (!nm) { this.msg = _t('파일 이름을 입력하세요'); return true; }
      const text = this.getText();
      if (this.eid && (nm === this.fullName() || nm === this.name)) {
        if (text === this.base) { this.msg = _t('바뀐 내용이 없습니다'); return true; }
        try { const r = await this.host.commit(text, 'witmed: ' + this.fullName()); this.base = text; this.msg = _t('저장했습니다: {0} (version {1})', this.fullName(), r && r.version != null ? r.version : '?'); }
        catch (e) { this.msg = (_t('저장 실패') + ': ') + e.message; }
        return true;
      }
      const dot = nm.lastIndexOf('.'), name = dot > 0 ? nm.slice(0, dot) : nm, ext = dot > 0 ? nm.slice(dot + 1).toLowerCase() : this.ext;
      const dirs = this.host.folders ? (await this.host.folders()) || [] : [];
      const dir = await this.ask(_t('저장할 경로 (Tab 완성)'), '', { complete: dirs });
      if (dir == null) return true;
      try {
        const r = this.host.saveAs ? await this.host.saveAs(name, ext, text, normPath(dir)) : null;
        if (!r) return true;
        this.name = r.name; this.ext = r.ext; this.eid = r.eid; this.base = text;
        this.msg = _t('저장했습니다: {0}', this.fullName());
      } catch (e) { this.msg = (_t('저장 실패') + ': ') + e.message; }
      return true;
    }
  }

  /** which entry type a new entry of extension ext is (as the editor's "save as entry") */
  const typeForExt = ext => ext === 'md' || ext === 'markdown' ? 'markdown' : ['xml', 'html', 'htm', 'svg'].includes(ext) ? 'xml' : ['skbd', 'sbml'].includes(ext) ? 'data' : 'text';

  /** witmed's own themes (apart from sboard's colour themes), t in navigation mode steps through them. default: no theme of
   *  witmed's own, the plain look (and sboard's theme, where the pad's setting applies it) */
  const THEMES = ['default', 'retro0', 'retro10', 'elegant'];
  const THEME_LABELS = { default: '기본', retro0: '레트로-0', retro10: '레트로-10', elegant: 'elegant' };
  const nextTheme = t => THEMES[(THEMES.indexOf(t) + 1) % THEMES.length]; // an unknown theme: default's next
  /** where the key button bar goes: the position buttons at its two ends step through this circular list */
  const BAR_POS = ['top', 'bottom', 'right', 'left'];
  const nextBarPos = pos => BAR_POS[(BAR_POS.indexOf(pos) + 1) % BAR_POS.length]; // an unknown position: top

  const Witmed = { Model, place, parseSettings, fmtSettings, cells, indexAtCell, nextToken, findWord, isWordAt, typeForExt, wordList, suggestions, around, textDiff, normPath, folderPathOf, entryPathOf, folderByPath, entryByPath, BAR_POS, nextBarPos, THEMES, THEME_LABELS, nextTheme, DEFAULTS, TEXTUAL };

  root.SBWitmed = Witmed;
  if (typeof module === 'object' && module.exports) module.exports = Witmed;
})(typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : this);
