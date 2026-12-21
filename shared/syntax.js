/* witmed's syntax highlighting (shared by the browser and node; moved out of wspc-web) from rule files (JSON, or XML: see fromXml), the built-in rule files, and colour themes.
 *
 * Rule file (JSON):
 * {
 *   "name": "JavaScript",                       display name (unique)
 *   "extensions": ["js", "mjs"],                file extensions it applies to
 *   "ignoreCase": false,                        keywords match case-insensitively (e.g. SQL)
 *   "multiline": [{ "token": "comment", "begin": "/\\*", "end": "\\*\/" }],   spans that may cross lines
 *   "rules": [{ "token": "string", "pattern": "\"(?:[^\"\\\\]|\\\\.)*\"" }],     tried in order at each position
 *   "keywords": { "keyword": ["if", "else"], "constant": ["true"] }           whole words -> token
 * }
 * Patterns are JavaScript regular expressions (as strings), matched at the current position; "^" means the start of
 * the line. Order at each position: open multi-line spans, keywords (whole words), rules in order, plain text. Tokens: keyword, type, constant, builtin, string, number, comment, operator, punctuation, function, tag,
 * attr, heading, emphasis, link, meta, variable — each a colour of the theme.
 */
(function (root) {
  'use strict';
  const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const TOKENS = ['keyword', 'type', 'constant', 'builtin', 'string', 'number', 'comment', 'operator', 'punctuation', 'function', 'tag', 'attr', 'heading', 'emphasis', 'link', 'meta', 'variable'];

  const NUM = { token: 'number', pattern: '\\b(?:0x[0-9a-fA-F_]+|0b[01_]+|\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b' };
  const DQ = { token: 'string', pattern: '"(?:[^"\\\\]|\\\\.)*"?' }, SQ = { token: 'string', pattern: "'(?:[^'\\\\]|\\\\.)*'?" };
  const BUILTIN = [
    { name: 'JavaScript / TypeScript', extensions: ['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx'],
      multiline: [{ token: 'comment', begin: '/\\*', end: '\\*/' }, { token: 'string', begin: '`', end: '(?<!\\\\)`' }],
      rules: [{ token: 'comment', pattern: '//.*$' }, DQ, SQ, NUM, { token: 'function', pattern: '[A-Za-z_$][\\w$]*(?=\\s*\\()' }, { token: 'operator', pattern: '=>|[=!<>]=?=?|&&|\\|\\||[-+*/%?:]' }],
      keywords: { keyword: ['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'new', 'class', 'extends', 'import', 'export', 'from', 'default', 'async', 'await', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'in', 'of', 'yield', 'delete', 'interface', 'type', 'enum', 'implements', 'public', 'private', 'readonly'],
        constant: ['true', 'false', 'null', 'undefined', 'NaN', 'Infinity', 'this', 'super'], type: ['string', 'number', 'boolean', 'any', 'void', 'never', 'unknown'],
        builtin: ['console', 'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Promise', 'Map', 'Set', 'document', 'window', 'require', 'module'] } },
    { name: 'JSON', extensions: ['json', 'skbd'],
      rules: [{ token: 'attr', pattern: '"(?:[^"\\\\]|\\\\.)*"(?=\\s*:)' }, DQ, NUM, { token: 'punctuation', pattern: '[{}\\[\\],:]' }],
      keywords: { constant: ['true', 'false', 'null'] } },
    { name: 'XML / HTML', extensions: ['xml', 'html', 'htm', 'svg', 'sbml'],
      multiline: [{ token: 'comment', begin: '<!--', end: '-->' }, { token: 'meta', begin: '<!\\[CDATA\\[', end: '\\]\\]>' }],
      rules: [{ token: 'meta', pattern: '<\\?[^>]*\\?>|<![A-Za-z][^>]*>' }, { token: 'tag', pattern: '</?[A-Za-z][\\w:.-]*|/?>' }, { token: 'attr', pattern: '[A-Za-z_:][\\w:.-]*(?==)' }, DQ, SQ, { token: 'constant', pattern: '&[#\\w]+;' }] },
    { name: 'CSS', extensions: ['css'],
      multiline: [{ token: 'comment', begin: '/\\*', end: '\\*/' }],
      rules: [DQ, SQ, { token: 'attr', pattern: '[a-z-]+(?=\\s*:)' }, { token: 'number', pattern: '#[0-9a-fA-F]{3,8}\\b|-?\\d*\\.?\\d+(?:px|em|rem|%|vh|vw|s|ms|deg)?\\b' }, { token: 'tag', pattern: '[.#][A-Za-z_-][\\w-]*' }, { token: 'keyword', pattern: '@[a-z-]+' }, { token: 'punctuation', pattern: '[{};:,]' }],
      keywords: { constant: ['important', 'inherit', 'initial', 'none', 'auto'] } },
    { name: 'Markdown', extensions: ['md', 'markdown'],
      multiline: [{ token: 'string', begin: '^```', end: '^```' }],
      rules: [{ token: 'heading', pattern: '^#{1,6}\\s.*$' }, { token: 'comment', pattern: '^>.*$' }, { token: 'keyword', pattern: '^\\s*(?:[-*+]|\\d+\\.)\\s(?:\\[[ xX]\\]\\s)?' }, { token: 'string', pattern: '`[^`]+`' }, { token: 'emphasis', pattern: '\\*\\*[^*]+\\*\\*|\\*[^*\\s][^*]*\\*|__[^_]+__|_[^_\\s][^_]*_' }, { token: 'link', pattern: '!?\\[[^\\]]*\\]\\([^)]*\\)' }] },
    { name: 'Python', extensions: ['py', 'pyw'],
      multiline: [{ token: 'string', begin: '"""', end: '"""' }, { token: 'string', begin: "'''", end: "'''" }],
      rules: [{ token: 'comment', pattern: '#.*$' }, { token: 'meta', pattern: '@[\\w.]+' }, DQ, SQ, NUM, { token: 'function', pattern: '[A-Za-z_]\\w*(?=\\s*\\()' }],
      keywords: { keyword: ['def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'in', 'not', 'and', 'or', 'is', 'import', 'from', 'as', 'with', 'try', 'except', 'finally', 'raise', 'lambda', 'yield', 'pass', 'break', 'continue', 'global', 'nonlocal', 'async', 'await', 'del', 'assert'],
        constant: ['True', 'False', 'None', 'self'], builtin: ['print', 'len', 'range', 'str', 'int', 'float', 'list', 'dict', 'set', 'tuple', 'open', 'enumerate', 'zip', 'map', 'filter', 'sorted', 'sum', 'min', 'max', 'isinstance'] } },
    { name: 'C family', extensions: ['c', 'h', 'cpp', 'hpp', 'cc', 'cxx', 'hh', 'cs', 'm', 'mm', 'java', 'go', 'rs', 'kt', 'kts', 'swift'], // C, C++, C#, Obj-C, Java, Kotlin, Go, Rust
      multiline: [{ token: 'comment', begin: '/\\*', end: '\\*/' }],
      rules: [{ token: 'comment', pattern: '//.*$' }, { token: 'meta', pattern: '^\\s*#\\s*\\w+.*$' }, { token: 'meta', pattern: '@[A-Za-z_]\\w*' }, DQ, { token: 'string', pattern: "'(?:[^'\\\\]|\\\\.)'" }, NUM, { token: 'function', pattern: '[A-Za-z_]\\w*(?=\\s*\\()' }],
      keywords: { keyword: ['if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'return', 'goto', 'struct', 'union', 'enum', 'typedef', 'class', 'public', 'private', 'protected', 'static', 'const', 'new', 'delete', 'namespace', 'using', 'template', 'virtual', 'override', 'import', 'package', 'func', 'fn', 'let', 'mut', 'impl', 'trait', 'pub', 'use', 'mod', 'match', 'var', 'val', 'interface', 'extends', 'implements', 'throws', 'try', 'catch', 'finally', 'throw', 'defer', 'go', 'chan', 'select'],
        type: ['int', 'long', 'short', 'char', 'float', 'double', 'void', 'bool', 'boolean', 'byte', 'unsigned', 'signed', 'auto', 'string', 'String', 'size_t', 'u8', 'u16', 'u32', 'u64', 'i32', 'i64', 'f32', 'f64', 'usize', 'Self'],
        constant: ['true', 'false', 'null', 'nullptr', 'NULL', 'nil', 'this', 'self', 'None', 'Some'] } },
    { name: 'Zig', extensions: ['zig', 'zon'],
      rules: [{ token: 'comment', pattern: '//.*$' }, { token: 'string', pattern: '\\\\\\\\.*$' }, DQ, { token: 'string', pattern: "'(?:[^'\\\\]|\\\\.)*'" }, { token: 'builtin', pattern: '@[A-Za-z_]\\w*' }, NUM, { token: 'function', pattern: '[A-Za-z_]\\w*(?=\\s*\\()' }],
      keywords: { keyword: ['fn', 'pub', 'const', 'var', 'if', 'else', 'while', 'for', 'switch', 'return', 'try', 'catch', 'defer', 'errdefer', 'comptime', 'struct', 'enum', 'union', 'error', 'orelse', 'unreachable', 'break', 'continue', 'test', 'inline', 'export', 'extern', 'packed', 'opaque', 'usingnamespace', 'async', 'await', 'suspend', 'resume', 'and', 'or', 'threadlocal', 'noreturn'],
        type: ['u8', 'u16', 'u32', 'u64', 'u128', 'usize', 'i8', 'i16', 'i32', 'i64', 'i128', 'isize', 'f16', 'f32', 'f64', 'f128', 'bool', 'void', 'type', 'anytype', 'anyerror', 'comptime_int', 'comptime_float'],
        constant: ['true', 'false', 'null', 'undefined'] } },
    { name: 'Perl', extensions: ['pl', 'pm', 't'],
      multiline: [{ token: 'comment', begin: '^=[A-Za-z]', end: '^=cut\\b.*$' }],
      rules: [{ token: 'comment', pattern: '#.*$' }, DQ, SQ, { token: 'variable', pattern: '[$@%][\\w:]+|\\$[^\\w\\s]' }, NUM, { token: 'operator', pattern: '=~|!~|=>|->|&&|\\|\\||[=!<>]=?' }],
      keywords: { keyword: ['my', 'our', 'local', 'sub', 'if', 'elsif', 'else', 'unless', 'while', 'until', 'for', 'foreach', 'do', 'last', 'next', 'redo', 'return', 'use', 'package', 'require', 'no', 'and', 'or', 'not', 'eq', 'ne', 'lt', 'gt', 'le', 'ge', 'cmp', 'qw', 'BEGIN', 'END'],
        builtin: ['print', 'printf', 'say', 'open', 'close', 'push', 'pop', 'shift', 'unshift', 'split', 'join', 'keys', 'values', 'each', 'defined', 'ref', 'scalar', 'die', 'warn', 'chomp', 'sprintf', 'length', 'substr', 'exists', 'delete', 'map', 'grep', 'sort', 'reverse', 'bless'],
        constant: ['undef', '__FILE__', '__LINE__', '__PACKAGE__'] } },
    { name: 'Shell', extensions: ['sh', 'bash', 'zsh', 'ps1'],
      rules: [{ token: 'comment', pattern: '#.*$' }, DQ, SQ, { token: 'variable', pattern: '\\$\\{[^}]*\\}|\\$[\\w@#?*!-]+' }, NUM, { token: 'operator', pattern: '\\|\\||&&|[|;&<>]' }],
      keywords: { keyword: ['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'in', 'function', 'return', 'export', 'local', 'readonly', 'set', 'unset'], builtin: ['echo', 'cd', 'ls', 'cat', 'grep', 'sed', 'awk', 'npm', 'node', 'git', 'mkdir', 'rm', 'cp', 'mv'] } },
    { name: 'SQL', extensions: ['sql'], ignoreCase: true,
      multiline: [{ token: 'comment', begin: '/\\*', end: '\\*/' }],
      rules: [{ token: 'comment', pattern: '--.*$' }, SQ, DQ, NUM],
      keywords: { keyword: ['select', 'from', 'where', 'and', 'or', 'not', 'insert', 'into', 'values', 'update', 'set', 'delete', 'create', 'table', 'drop', 'alter', 'index', 'join', 'left', 'right', 'inner', 'outer', 'on', 'group', 'by', 'order', 'having', 'limit', 'offset', 'as', 'distinct', 'union', 'all', 'case', 'when', 'then', 'else', 'end', 'primary', 'key', 'foreign', 'references', 'is', 'in', 'like', 'between', 'exists'],
        type: ['int', 'integer', 'text', 'varchar', 'char', 'real', 'float', 'date', 'timestamp', 'boolean', 'blob'], constant: ['null', 'true', 'false'], builtin: ['count', 'sum', 'avg', 'min', 'max', 'coalesce', 'now'] } },
    { name: 'INI / TOML / YAML', extensions: ['ini', 'cfg', 'conf', 'toml', 'yaml', 'yml', 'env', 'properties'],
      rules: [{ token: 'comment', pattern: '^\\s*[#;].*$' }, { token: 'heading', pattern: '^\\s*\\[[^\\]]*\\]' }, { token: 'attr', pattern: '^\\s*-?\\s*[\\w.-]+(?=\\s*[=:])' }, DQ, SQ, NUM, { token: 'punctuation', pattern: '[=:]' }],
      keywords: { constant: ['true', 'false', 'yes', 'no', 'on', 'off', 'null'] } },
  ];

  /** a rule file -> compiled language (throws a readable error) */
  function compile(spec) {
    if (!spec || typeof spec !== 'object' || typeof spec.name !== 'string' || !spec.name.trim()) throw new Error('a rule file needs "name"');
    const re = (src, where, flags) => { try { return new RegExp(src, flags); } catch (e) { throw new Error(`${where}: ${e.message}`); } };
    const tok = (t, where) => { if (TOKENS.indexOf(t) < 0) throw new Error(`${where}: token must be one of ${TOKENS.join(', ')}`); return t; };
    const kw = new Map();
    for (const t of Object.keys(spec.keywords || {})) { tok(t, 'keywords'); for (const w of spec.keywords[t] || []) kw.set(spec.ignoreCase ? String(w).toLowerCase() : String(w), t); }
    return {
      name: spec.name.trim(), exts: (spec.extensions || []).map(e => String(e).toLowerCase().replace(/^\./, '')), ignoreCase: !!spec.ignoreCase, spec,
      rules: (spec.rules || []).map((r, i) => ({ token: tok(r.token, `rules[${i}]`), re: re(r.pattern, `rules[${i}].pattern`, 'y' + (r.flags || '').replace(/[gy]/g, '')) })),
      multi: (spec.multiline || []).map((r, i) => ({ token: tok(r.token, `multiline[${i}]`), begin: re(r.begin, `multiline[${i}].begin`, 'y'), end: re(r.end, `multiline[${i}].end`, 'g') })),
      keywords: kw, words: [...kw.keys()],
    };
  }
  /* ---------------- rule files in XML ----------------
   * <syntax name="Zig" extensions="zig zon" ignoreCase="false">
   *   <multiline token="comment" begin="/\*" end="\*\/"/>
   *   <rule token="comment" pattern="//.*$"/>            (or the pattern as the element's text: <rule token="string"><![CDATA["[^"]*"]]></rule>)
   *   <rule token="number" pattern="\d+" flags="i"/>
   *   <keywords token="keyword">fn pub const var</keywords>  (white space between the words)
   * </syntax>
   * A tiny reader (no DTDs, namespaces ignored) so the rule files work in node as in the browser. */
  const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  const unent = s => s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] != null ? ENT[e] : m);
  /** XML text -> the root element { name, attrs, kids: [element], text } (throws a readable error) */
  function parseXml(src) {
    src = String(src); let i = 0;
    const fail = msg => { const line = src.slice(0, i).split('\n').length; throw new Error(`XML line ${line}: ${msg}`); };
    const skipMisc = () => { for (;;) { const m = /^\s*(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)?/.exec(src.slice(i)); if (!m[0]) return; i += m[0].length; } };
    function element() {
      const m = /^<([A-Za-z_][\w:.-]*)/.exec(src.slice(i)); if (!m) fail('an element was expected');
      i += m[0].length;
      const el = { name: m[1].replace(/^.*:/, ''), attrs: {}, kids: [], text: '' };
      for (;;) {
        const a = /^\s+([A-Za-z_][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/.exec(src.slice(i));
        if (a) { el.attrs[a[1].replace(/^.*:/, '')] = unent(a[3] != null ? a[3] : a[4]); i += a[0].length; continue; }
        const e = /^\s*(\/?)>/.exec(src.slice(i)); if (!e) fail(`<${el.name}>: an attribute or the end of the tag was expected`);
        i += e[0].length;
        if (e[1]) return el;
        break;
      }
      for (;;) {
        if (i >= src.length) fail(`<${el.name}> is not closed`);
        if (src.startsWith('<![CDATA[', i)) { const j = src.indexOf(']]>', i); if (j < 0) fail('CDATA is not closed'); el.text += src.slice(i + 9, j); i = j + 3; continue; }
        if (src.startsWith('<!--', i)) { const j = src.indexOf('-->', i); if (j < 0) fail('a comment is not closed'); i = j + 3; continue; }
        if (src.startsWith('</', i)) {
          const c = /^<\/([A-Za-z_][\w:.-]*)\s*>/.exec(src.slice(i)); if (!c || c[1].replace(/^.*:/, '') !== el.name) fail(`</${el.name}> was expected`);
          i += c[0].length; return el;
        }
        if (src[i] === '<') { el.kids.push(element()); continue; }
        const j = src.indexOf('<', i); el.text += unent(src.slice(i, j < 0 ? src.length : j)); i = j < 0 ? src.length : j;
      }
    }
    skipMisc(); const root = element(); skipMisc();
    if (i < src.length) fail('text after the root element');
    return root;
  }
  const words = s => String(s || '').split(/[\s,]+/).filter(Boolean);
  const truthy = v => /^(true|1|yes)$/i.test(String(v || ''));
  /** an XML rule file -> the rule file object compile() takes */
  function fromXml(src) {
    const r = parseXml(src);
    if (r.name !== 'syntax') throw new Error('the root element of an XML rule file is <syntax>');
    const spec = { name: r.attrs.name || '', extensions: words(r.attrs.extensions), ignoreCase: truthy(r.attrs.ignoreCase), multiline: [], rules: [], keywords: {} };
    for (const k of r.kids) {
      const pat = k.attrs.pattern != null ? k.attrs.pattern : k.text.trim();
      if (k.name === 'rule') spec.rules.push(Object.assign({ token: k.attrs.token, pattern: pat }, k.attrs.flags ? { flags: k.attrs.flags } : {}));
      else if (k.name === 'multiline') spec.multiline.push({ token: k.attrs.token, begin: k.attrs.begin, end: k.attrs.end });
      else if (k.name === 'keywords') spec.keywords[k.attrs.token] = (spec.keywords[k.attrs.token] || []).concat(words(k.attrs.words != null ? k.attrs.words : k.text));
      else if (k.name === 'extension') spec.extensions.push(k.attrs.name || k.text.trim());
      else throw new Error(`<${k.name}>: a rule file has <rule>, <multiline>, <keywords> and <extension>`);
    }
    return spec;
  }
  /** a rule file object -> its XML */
  function toXml(spec) {
    const q = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const out = [`<syntax name="${q(spec.name)}" extensions="${q((spec.extensions || []).join(' '))}"${spec.ignoreCase ? ' ignoreCase="true"' : ''}>`];
    for (const m of spec.multiline || []) out.push(`  <multiline token="${q(m.token)}" begin="${q(m.begin)}" end="${q(m.end)}"/>`);
    for (const r of spec.rules || []) out.push(`  <rule token="${q(r.token)}" pattern="${q(r.pattern)}"${r.flags ? ` flags="${q(r.flags)}"` : ''}/>`);
    for (const t of Object.keys(spec.keywords || {})) out.push(`  <keywords token="${q(t)}">${q(spec.keywords[t].join(' '))}</keywords>`);
    out.push('</syntax>');
    return out.join('\n') + '\n';
  }
  /** a rule file as text: XML (it starts with "<") or JSON -> the rule file object */
  const parseRuleFile = txt => /^\s*</.test(txt) ? fromXml(txt) : JSON.parse(txt);

  /** one line -> { html, state } ; state = index of the open multiline span (or null) carried to the next line */
  function highlight(lang, text, state) {
    if (!lang) return { html: esc(text), state: null };
    let out = '', pos = 0, plain = '';
    const flush = () => { if (plain) { out += esc(plain); plain = ''; } };
    const emit = (t, s) => { flush(); if (s) out += `<span class="tk-${t}">${esc(s)}</span>`; };
    if (state != null) {
      const m = lang.multi[state]; m.end.lastIndex = 0; const r = m.end.exec(text);
      if (!r) { emit(m.token, text); return { html: out || '', state }; }
      emit(m.token, text.slice(0, r.index + r[0].length)); pos = r.index + r[0].length; state = null;
    }
    const WORD = /[\p{L}_$][\p{L}\p{N}_$-]*/uy;
    outer: while (pos < text.length) {
      for (let k = 0; k < lang.multi.length; k++) {
        const m = lang.multi[k]; m.begin.lastIndex = pos; const b = m.begin.exec(text);
        if (!b) continue;
        m.end.lastIndex = pos + b[0].length; const e = m.end.exec(text);
        if (e) { emit(m.token, text.slice(pos, e.index + e[0].length)); pos = e.index + e[0].length; continue outer; }
        emit(m.token, text.slice(pos)); return { html: out, state: k };
      }
      WORD.lastIndex = pos; const kw = WORD.exec(text); // a keyword wins over rules such as "name(" = function
      if (kw && lang.keywords.has(lang.ignoreCase ? kw[0].toLowerCase() : kw[0])) { emit(lang.keywords.get(lang.ignoreCase ? kw[0].toLowerCase() : kw[0]), kw[0]); pos += kw[0].length; continue; }
      for (const r of lang.rules) {
        r.re.lastIndex = pos; const mm = r.re.exec(text);
        if (mm && mm[0].length) { emit(r.token, mm[0]); pos += mm[0].length; continue outer; }
      }
      WORD.lastIndex = pos; const w = WORD.exec(text);
      if (w) { const t = lang.keywords.get(lang.ignoreCase ? w[0].toLowerCase() : w[0]); if (t) emit(t, w[0]); else plain += w[0]; pos += w[0].length; continue; }
      plain += text[pos++];
    }
    flush();
    return { html: out, state: null };
  }

  /* ---------------- colour themes: each with a light and a dark variant ---------------- */
  const THEMES = {
    paper: { label: 'Paper', light: { bg: '#ffffff', fg: '#1f2430', gutBg: '#f5f6f9', gutFg: '#9aa1ad', sel: 'rgba(80,130,240,.28)', caret: '#1f2d3d', cur: 'rgba(60,90,160,.05)', keyword: '#7c3aed', type: '#0e7490', constant: '#b45309', builtin: '#0369a1', string: '#15803d', number: '#c2410c', comment: '#8a93a3', operator: '#475569', punctuation: '#64748b', function: '#1d4ed8', tag: '#be185d', attr: '#a16207', heading: '#1d4ed8', emphasis: '#9333ea', link: '#0e7490', meta: '#6b7280', variable: '#b91c1c' },
      dark: { bg: '#1b1e26', fg: '#d7dce5', gutBg: '#16181f', gutFg: '#5d6675', sel: 'rgba(120,160,255,.30)', caret: '#e6ebf5', cur: 'rgba(255,255,255,.04)', keyword: '#c4a7ff', type: '#5eead4', constant: '#fbbf6a', builtin: '#7dd3fc', string: '#86efac', number: '#fda47a', comment: '#6b7686', operator: '#aab4c4', punctuation: '#8b95a5', function: '#93c5fd', tag: '#f9a8d4', attr: '#fcd38a', heading: '#93c5fd', emphasis: '#d8b4fe', link: '#67e8f9', meta: '#9aa3b2', variable: '#fca5a5' } },
    ocean: { label: 'Ocean', light: { bg: '#f4f9fc', fg: '#14324a', gutBg: '#e6f0f6', gutFg: '#7d97ab', sel: 'rgba(40,140,200,.25)', caret: '#0b3a5c', cur: 'rgba(20,100,160,.06)', keyword: '#0b6bcb', type: '#0f8b8d', constant: '#a64b2a', builtin: '#3d5a98', string: '#2e8540', number: '#b5651d', comment: '#7f97a8', operator: '#3c5a73', punctuation: '#5b7a91', function: '#1663a6', tag: '#0f6f8f', attr: '#8a6a00', heading: '#0b6bcb', emphasis: '#6a42c2', link: '#0f8b8d', meta: '#6c8293', variable: '#b33a3a' },
      dark: { bg: '#0f2233', fg: '#cfe3f2', gutBg: '#0b1b29', gutFg: '#4f6d85', sel: 'rgba(80,180,240,.28)', caret: '#e3f2ff', cur: 'rgba(120,200,255,.05)', keyword: '#5fb7ff', type: '#5fe0d6', constant: '#ffb380', builtin: '#9ab7ff', string: '#8ee59a', number: '#ffc27a', comment: '#58768c', operator: '#a9c4d8', punctuation: '#7d9ab0', function: '#7cc4ff', tag: '#62d0f0', attr: '#ffd98a', heading: '#5fb7ff', emphasis: '#c3a6ff', link: '#5fe0d6', meta: '#8aa3b6', variable: '#ff9b9b' } },
    forest: { label: 'Forest', light: { bg: '#f7faf4', fg: '#25331e', gutBg: '#ecf2e6', gutFg: '#8a9a7d', sel: 'rgba(90,150,60,.25)', caret: '#20301a', cur: 'rgba(80,120,40,.06)', keyword: '#4d7c0f', type: '#0f766e', constant: '#a16207', builtin: '#3f6212', string: '#9a3412', number: '#b45309', comment: '#8d9a80', operator: '#4b5a40', punctuation: '#6b7a5e', function: '#166534', tag: '#065f46', attr: '#854d0e', heading: '#166534', emphasis: '#7c2d12', link: '#0f766e', meta: '#6b7a5e', variable: '#9f1239' },
      dark: { bg: '#1a2116', fg: '#dbe6cf', gutBg: '#151b12', gutFg: '#5f6e54', sel: 'rgba(140,200,90,.25)', caret: '#eef6e4', cur: 'rgba(200,255,150,.04)', keyword: '#a3d65c', type: '#5eead4', constant: '#f6c26b', builtin: '#bef264', string: '#fca37a', number: '#fdba74', comment: '#6d7c60', operator: '#b5c3a6', punctuation: '#8e9c80', function: '#86efac', tag: '#6ee7b7', attr: '#fcd38a', heading: '#86efac', emphasis: '#fdba74', link: '#5eead4', meta: '#9caf8c', variable: '#fda4af' } },
    ember: { label: 'Ember', light: { bg: '#fffaf5', fg: '#3a2418', gutBg: '#f8efe6', gutFg: '#a8917f', sel: 'rgba(230,120,40,.22)', caret: '#3a2418', cur: 'rgba(200,100,30,.05)', keyword: '#c2410c', type: '#9a3412', constant: '#7c2d12', builtin: '#b45309', string: '#4d7c0f', number: '#be123c', comment: '#ab9888', operator: '#78533a', punctuation: '#94735c', function: '#9f1239', tag: '#b91c1c', attr: '#a16207', heading: '#c2410c', emphasis: '#86198f', link: '#0e7490', meta: '#8b7362', variable: '#be123c' },
      dark: { bg: '#231a15', fg: '#f1e2d6', gutBg: '#1c1410', gutFg: '#7a6253', sel: 'rgba(255,150,70,.25)', caret: '#fff1e6', cur: 'rgba(255,170,100,.05)', keyword: '#ff9152', type: '#fdba74', constant: '#fca5a5', builtin: '#fcd34d', string: '#bef264', number: '#fb7185', comment: '#7f6858', operator: '#d6bba7', punctuation: '#b0957f', function: '#fda4af', tag: '#f87171', attr: '#fcd34d', heading: '#ff9152', emphasis: '#f0abfc', link: '#67e8f9', meta: '#b39b89', variable: '#fb7185' } },
    mono: { label: 'Mono', light: { bg: '#ffffff', fg: '#1a1a1a', gutBg: '#f4f4f4', gutFg: '#a0a0a0', sel: 'rgba(0,0,0,.14)', caret: '#000000', cur: 'rgba(0,0,0,.04)', keyword: '#000000', type: '#333333', constant: '#444444', builtin: '#333333', string: '#666666', number: '#444444', comment: '#a3a3a3', operator: '#555555', punctuation: '#777777', function: '#222222', tag: '#000000', attr: '#555555', heading: '#000000', emphasis: '#333333', link: '#444444', meta: '#888888', variable: '#333333' },
      dark: { bg: '#141414', fg: '#e5e5e5', gutBg: '#101010', gutFg: '#5a5a5a', sel: 'rgba(255,255,255,.18)', caret: '#ffffff', cur: 'rgba(255,255,255,.04)', keyword: '#ffffff', type: '#d4d4d4', constant: '#cfcfcf', builtin: '#d4d4d4', string: '#a8a8a8', number: '#cfcfcf', comment: '#6b6b6b', operator: '#bdbdbd', punctuation: '#9a9a9a', function: '#f0f0f0', tag: '#ffffff', attr: '#bdbdbd', heading: '#ffffff', emphasis: '#d4d4d4', link: '#cfcfcf', meta: '#8a8a8a', variable: '#d4d4d4' } },
  };
  /* code-editor / IDE colour schemes (each a dark and a light variant; schemes with only one official variant get a matching
     counterpart). v(): editor surface + token colours; tokens left out fall back to a related one. */
  const v = (bg, fg, gutBg, gutFg, sel, caret, cur, t) => {
    const o = Object.assign({ bg, fg, gutBg, gutFg, sel, caret, cur }, t);
    const fb = { builtin: 'type', punctuation: 'operator', function: 'keyword', tag: 'keyword', attr: 'constant', heading: 'function',
      emphasis: 'keyword', link: 'string', meta: 'comment', variable: 'fg' };
    for (const k of Object.keys(fb)) if (!o[k]) o[k] = o[fb[k]];
    return o;
  };
  Object.assign(THEMES, {
    solarized: { label: 'Solarized',
      light: v('#fdf6e3', '#586e75', '#eee8d5', '#93a1a1', 'rgba(147,161,161,.28)', '#586e75', 'rgba(238,232,213,.6)',
        { keyword: '#7a8c00', type: '#a67d00', constant: '#238f88', builtin: '#cb4b16', string: '#238f88', number: '#d33682', comment: '#93a1a1', operator: '#586e75', punctuation: '#93a1a1', function: '#268bd2', tag: '#268bd2', attr: '#a67d00', heading: '#cb4b16', emphasis: '#6c71c4', link: '#6c71c4', meta: '#cb4b16', variable: '#dc322f' }),
      dark: v('#002b36', '#839496', '#073642', '#586e75', 'rgba(147,161,161,.20)', '#93a1a1', 'rgba(7,54,66,.7)',
        { keyword: '#859900', type: '#b58900', constant: '#2aa198', builtin: '#cb4b16', string: '#2aa198', number: '#d33682', comment: '#586e75', operator: '#839496', punctuation: '#657b83', function: '#268bd2', tag: '#268bd2', attr: '#b58900', heading: '#cb4b16', emphasis: '#6c71c4', link: '#6c71c4', meta: '#cb4b16', variable: '#dc322f' }) },
    monokai: { label: 'Monokai',
      light: v('#fafafa', '#272822', '#f0f0ec', '#a0a097', 'rgba(180,180,160,.35)', '#272822', 'rgba(0,0,0,.04)',
        { keyword: '#d01b5c', type: '#0089b3', constant: '#7c4dff', builtin: '#0089b3', string: '#8a7f00', number: '#7c4dff', comment: '#9a9784', operator: '#d01b5c', punctuation: '#4a4a40', function: '#4f8a00', tag: '#d01b5c', attr: '#4f8a00', heading: '#0089b3', emphasis: '#d4700c', link: '#0089b3', variable: '#d4700c' }),
      dark: v('#272822', '#f8f8f2', '#2f302a', '#90908a', 'rgba(73,72,62,.9)', '#f8f8f0', 'rgba(62,61,50,.6)',
        { keyword: '#f92672', type: '#66d9ef', constant: '#ae81ff', builtin: '#66d9ef', string: '#e6db74', number: '#ae81ff', comment: '#75715e', operator: '#f92672', punctuation: '#f8f8f2', function: '#a6e22e', tag: '#f92672', attr: '#a6e22e', heading: '#66d9ef', emphasis: '#fd971f', link: '#66d9ef', variable: '#fd971f' }) },
    dracula: { label: 'Dracula',
      light: v('#fffbeb', '#1f1f1f', '#f5f0dc', '#8f8a7a', 'rgba(207,207,222,.8)', '#1f1f1f', 'rgba(207,207,222,.25)',
        { keyword: '#a3144d', type: '#036a96', constant: '#644ac9', builtin: '#036a96', string: '#846e15', number: '#644ac9', comment: '#635d97', operator: '#a3144d', punctuation: '#3a3a3a', function: '#14710a', tag: '#a3144d', attr: '#14710a', heading: '#644ac9', emphasis: '#a34d14', link: '#036a96', variable: '#a34d14' }),
      dark: v('#282a36', '#f8f8f2', '#21222c', '#6272a4', 'rgba(68,71,90,.9)', '#f8f8f2', 'rgba(68,71,90,.4)',
        { keyword: '#ff79c6', type: '#8be9fd', constant: '#bd93f9', builtin: '#8be9fd', string: '#f1fa8c', number: '#bd93f9', comment: '#6272a4', operator: '#ff79c6', punctuation: '#f8f8f2', function: '#50fa7b', tag: '#ff79c6', attr: '#50fa7b', heading: '#bd93f9', emphasis: '#ffb86c', link: '#8be9fd', variable: '#ffb86c' }) },
    nord: { label: 'Nord',
      light: v('#eceff4', '#2e3440', '#e5e9f0', '#9aa3b5', 'rgba(94,129,172,.22)', '#2e3440', 'rgba(46,52,64,.04)',
        { keyword: '#5e81ac', type: '#4c8f8c', constant: '#9a6f93', builtin: '#3f7f97', string: '#6c8f4e', number: '#9a6f93', comment: '#8a93a6', operator: '#5e81ac', punctuation: '#4c566a', function: '#3f7f97', tag: '#5e81ac', attr: '#4c8f8c', heading: '#3f7f97', emphasis: '#b07a1f', link: '#4c8f8c', meta: '#7b88a1', variable: '#b4593f' }),
      dark: v('#2e3440', '#d8dee9', '#2b303b', '#616e88', 'rgba(67,76,94,.85)', '#d8dee9', 'rgba(59,66,82,.6)',
        { keyword: '#81a1c1', type: '#8fbcbb', constant: '#b48ead', builtin: '#88c0d0', string: '#a3be8c', number: '#b48ead', comment: '#616e88', operator: '#81a1c1', punctuation: '#eceff4', function: '#88c0d0', tag: '#81a1c1', attr: '#8fbcbb', heading: '#88c0d0', emphasis: '#ebcb8b', link: '#8fbcbb', meta: '#5e81ac', variable: '#d08770' }) },
    gruvbox: { label: 'Gruvbox',
      light: v('#fbf1c7', '#3c3836', '#f2e5bc', '#a89984', 'rgba(213,196,161,.7)', '#3c3836', 'rgba(235,219,178,.5)',
        { keyword: '#9d0006', type: '#b57614', constant: '#8f3f71', builtin: '#af3a03', string: '#79740e', number: '#8f3f71', comment: '#928374', operator: '#3c3836', punctuation: '#7c6f64', function: '#427b58', tag: '#9d0006', attr: '#b57614', heading: '#af3a03', emphasis: '#8f3f71', link: '#076678', variable: '#076678' }),
      dark: v('#282828', '#ebdbb2', '#32302f', '#7c6f64', 'rgba(102,92,84,.6)', '#ebdbb2', 'rgba(60,56,54,.6)',
        { keyword: '#fb4934', type: '#fabd2f', constant: '#d3869b', builtin: '#fe8019', string: '#b8bb26', number: '#d3869b', comment: '#928374', operator: '#ebdbb2', punctuation: '#a89984', function: '#8ec07c', tag: '#fb4934', attr: '#fabd2f', heading: '#fe8019', emphasis: '#d3869b', link: '#83a598', variable: '#83a598' }) },
    one: { label: 'One',
      light: v('#fafafa', '#383a42', '#f0f0f1', '#9d9d9f', 'rgba(210,210,215,.7)', '#526fff', 'rgba(56,58,66,.05)',
        { keyword: '#a626a4', type: '#c18401', constant: '#986801', builtin: '#0184bc', string: '#50a14f', number: '#986801', comment: '#a0a1a7', operator: '#0184bc', punctuation: '#383a42', function: '#4078f2', tag: '#e45649', attr: '#986801', heading: '#e45649', emphasis: '#a626a4', link: '#4078f2', variable: '#e45649' }),
      dark: v('#282c34', '#abb2bf', '#21252b', '#636d83', 'rgba(62,68,81,.9)', '#528bff', 'rgba(44,49,60,.8)',
        { keyword: '#c678dd', type: '#e5c07b', constant: '#d19a66', builtin: '#56b6c2', string: '#98c379', number: '#d19a66', comment: '#5c6370', operator: '#56b6c2', punctuation: '#abb2bf', function: '#61afef', tag: '#e06c75', attr: '#d19a66', heading: '#e06c75', emphasis: '#c678dd', link: '#61afef', meta: '#7f848e', variable: '#e06c75' }) },
    github: { label: 'GitHub',
      light: v('#ffffff', '#1f2328', '#f6f8fa', '#8c959f', 'rgba(84,174,255,.3)', '#1f2328', 'rgba(234,238,242,.5)',
        { keyword: '#cf222e', type: '#953800', constant: '#0550ae', builtin: '#8250df', string: '#0a3069', number: '#0550ae', comment: '#6e7781', operator: '#cf222e', punctuation: '#1f2328', function: '#8250df', tag: '#116329', attr: '#0550ae', heading: '#0550ae', emphasis: '#8250df', link: '#0a3069', variable: '#953800' }),
      dark: v('#0d1117', '#e6edf3', '#010409', '#6e7681', 'rgba(56,139,253,.3)', '#e6edf3', 'rgba(110,118,129,.1)',
        { keyword: '#ff7b72', type: '#ffa657', constant: '#79c0ff', builtin: '#d2a8ff', string: '#a5d6ff', number: '#79c0ff', comment: '#8b949e', operator: '#ff7b72', punctuation: '#e6edf3', function: '#d2a8ff', tag: '#7ee787', attr: '#79c0ff', heading: '#79c0ff', emphasis: '#d2a8ff', link: '#a5d6ff', variable: '#ffa657' }) },
    tokyonight: { label: 'Tokyo Night',
      light: v('#e1e2e7', '#3760bf', '#d5d6db', '#a8aecb', 'rgba(153,167,223,.35)', '#3760bf', 'rgba(196,200,218,.5)',
        { keyword: '#9854f1', type: '#007197', constant: '#b15c00', builtin: '#007197', string: '#587539', number: '#b15c00', comment: '#848cb5', operator: '#006a83', punctuation: '#6172b0', function: '#2e7de9', tag: '#f52a65', attr: '#9854f1', heading: '#2e7de9', emphasis: '#8c6c3e', link: '#387068', variable: '#8c6c3e' }),
      dark: v('#1a1b26', '#c0caf5', '#16161e', '#545c7e', 'rgba(40,52,87,.9)', '#c0caf5', 'rgba(41,46,66,.6)',
        { keyword: '#bb9af7', type: '#2ac3de', constant: '#ff9e64', builtin: '#7dcfff', string: '#9ece6a', number: '#ff9e64', comment: '#565f89', operator: '#89ddff', punctuation: '#9aa5ce', function: '#7aa2f7', tag: '#f7768e', attr: '#bb9af7', heading: '#7aa2f7', emphasis: '#e0af68', link: '#73daca', variable: '#e0af68' }) },
    catppuccin: { label: 'Catppuccin',
      light: v('#eff1f5', '#4c4f69', '#e6e9ef', '#9ca0b0', 'rgba(124,127,147,.25)', '#dc8a78', 'rgba(204,208,218,.4)',
        { keyword: '#8839ef', type: '#b87510', constant: '#d14f06', builtin: '#d20f39', string: '#348a22', number: '#d14f06', comment: '#8c8fa1', operator: '#0284bd', punctuation: '#7c7f93', function: '#1e66f5', tag: '#8839ef', attr: '#b87510', heading: '#d20f39', emphasis: '#e64553', link: '#5468e8', meta: '#ea76cb', variable: '#c25b5b' }),
      dark: v('#1e1e2e', '#cdd6f4', '#181825', '#6c7086', 'rgba(88,91,112,.5)', '#f5e0dc', 'rgba(49,50,68,.6)',
        { keyword: '#cba6f7', type: '#f9e2af', constant: '#fab387', builtin: '#f38ba8', string: '#a6e3a1', number: '#fab387', comment: '#7f849c', operator: '#89dceb', punctuation: '#9399b2', function: '#89b4fa', tag: '#cba6f7', attr: '#f9e2af', heading: '#f38ba8', emphasis: '#eba0ac', link: '#b4befe', meta: '#f5c2e7', variable: '#f2cdcd' }) },
  });
  for (const k of ['solarized', 'monokai', 'dracula', 'nord', 'gruvbox', 'one', 'github', 'tokyonight', 'catppuccin']) THEMES[k].ide = true;
  /* sboard colour themes, opt-in: a theme name "sb:<preset>" takes its colours from an sboard preset (shared/ui.js
     SBUI.editorScheme: secondary = background, accent = structure tokens, point = literals); a missing one falls back to Paper */
  const SB_PREFIX = 'sb:';
  const sbui = () => root.SBUI || null;
  const sboardKey = name => typeof name === 'string' && name.startsWith(SB_PREFIX) && sbui() && sbui().THEMES[name.slice(SB_PREFIX.length)] ? name.slice(SB_PREFIX.length) : null;
  /** the editor colours of a theme name (an editor scheme or "sb:<preset>") in a mode */
  function scheme(name, dark) {
    const k = sboardKey(name);
    return k ? sbui().editorScheme(k, dark) : (THEMES[name] || THEMES.paper)[dark ? 'dark' : 'light'];
  }
  /** display name: "Monokai", "sboard · neon" */
  function themeLabel(name) {
    const k = sboardKey(name);
    return k ? 'sboard · ' + sbui().THEMES[k].label : (THEMES[name] || THEMES.paper).label;
  }
  /** CSS custom properties for a theme + mode (set on the editor window) */
  function themeVars(name, dark) {
    const t = scheme(name, dark);
    const v = { '--ed-bg': t.bg, '--ed-fg': t.fg, '--ed-gut-bg': t.gutBg, '--ed-gut-fg': t.gutFg, '--ed-sel': t.sel, '--ed-caret': t.caret, '--ed-cur': t.cur };
    for (const k of TOKENS) v['--tk-' + k] = t[k];
    return v;
  }

  /* ---------------- languages: built-in + the instance's own rule files ---------------- */
  const Syntax = {
    TOKENS, THEMES, BUILTIN, compile, highlight, parseXml, fromXml, toXml, parseRuleFile, themeVars, scheme, themeLabel, sboardKey, SB_PREFIX,
    langs: [], user: [],
    /** the host's own rule files (an array of specs); onSave(list), when set, keeps them after add / remove */
    load(user) {
      this.user = Array.isArray(user) ? user : [];
      this.rebuild();
    },
    onSave: null,
    rebuild() {
      const out = [];
      for (const spec of this.user) try { out.push(Object.assign(compile(spec), { user: true })); } catch (e) { console.warn('syntax rule file', spec && spec.name, e.message); }
      for (const spec of BUILTIN) if (!out.some(l => l.name === spec.name)) out.push(compile(spec)); // a user file of the same name replaces a built-in one
      this.langs = out;
    },
    forExt(ext) { ext = String(ext || '').toLowerCase(); return this.langs.find(l => l.user && l.exts.includes(ext)) || this.langs.find(l => l.exts.includes(ext)) || null; },
    byName(n) { return this.langs.find(l => l.name === n) || null; },
    /** add or replace a user rule file (validated); persisted in the instance store */
    add(spec) { compile(spec); this.user = this.user.filter(s => s.name !== spec.name).concat([spec]); if (this.onSave) this.onSave(this.user); this.rebuild(); },
    remove(name) { this.user = this.user.filter(s => s.name !== name); if (this.onSave) this.onSave(this.user); this.rebuild(); },
  };
  Syntax.rebuild();
  root.SBSyntax = Syntax;
  if (typeof module === 'object' && module.exports) module.exports = Syntax;
})(typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : this);
