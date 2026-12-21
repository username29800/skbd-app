'use strict';
/*
 * The output end's storage (data/ under the server directory, or SB_DATA):
 *
 *   data/canvases/<canvas>/ref.json            the reference: { gen, meta, compressCount, cursor, rev } (moved atomically)
 *   data/canvases/<canvas>/g<gen>/base.json      base snapshot
 *   data/canvases/<canvas>/g<gen>/backup.jsonl   backup buffer (one history line per line)
 *   data/canvases/<canvas>/g<gen>/history.jsonl  history buffer
 *   data/canvases/<canvas>/temp.json           the temp buffer: snapshot metadata of the committed state (segments, last
 *                                              op, status code) — written at every commit, before the final apply
 *   data/sources/<id>                          segment source buffer: source text (codec.js), or <id>.recipe (derived; a
 *                                              merge's recipe until its pixels are stored as <id>: server/derive.js)
 *   data/cred/ ...                             passwords and roles (instances.js)
 *   data/snippets/<store>/<name>.json          snippets ("_public": the public store, also the normal mode's store)
 *   data/vobj/<canvas>/<id>                    virtual segObj files (no versioning)
 *   data/settings.json, data/instances.json, data/themes.json
 *
 * Every file is written to a temporary name and renamed into place.
 */
const fs = require('fs');
const path = require('path');
const H = require('../shared/history.js');
const { Deriver } = require('./derive.js');

function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8);
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
const readJSON = (file, dflt) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return dflt; } };
const writeJSON = (file, v) => atomicWrite(file, JSON.stringify(v, null, 1));
const SAFE_ID = /^[A-Za-z0-9_.-]{1,80}$/;

class Store {
  /** o.deriveSync: compute merges in this thread (tests) */
  constructor(dir, o) {
    this.dir = dir;
    this.deriver = new Deriver(this, { sync: o && o.deriveSync });
    for (const d of ['canvases', 'sources', 'cred', 'cred/role', 'cred/role/presets', 'snippets/_public', 'vobj']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    const srcDir = path.join(dir, 'sources');
    this.sources = new H.Sources({
      loader: id => {
        if (!SAFE_ID.test(id)) return undefined;
        const f = path.join(srcDir, id);
        if (fs.existsSync(f)) return { text: fs.readFileSync(f, 'utf8') };
        const r = readJSON(f + '.recipe', null);
        return r ? { recipe: r } : undefined;
      },
      onAdd: (id, text) => { const f = path.join(srcDir, id); if (!fs.existsSync(f)) atomicWrite(f, text); },
      onRecipe: (id, r) => { const f = path.join(srcDir, id + '.recipe'); if (!fs.existsSync(f)) writeJSON(f, r); if (r.k === 'MRG') this.deriver.enqueue(id); },
      stored: id => SAFE_ID.test(id) && fs.existsSync(path.join(srcDir, id)),
    });
    this.canvases = new Map();
    for (const id of fs.readdirSync(path.join(dir, 'canvases'))) {
      try { const c = this.loadCanvas(id); if (c) this.canvases.set(id, c); } catch (e) { console.error('canvas ' + id + ' not loaded:', e.message); }
    }
    this.deriver.startup(); // merges from before were only recipes: store their pixels once
  }
  p(...parts) { return path.join(this.dir, ...parts); }
  loadCanvas(id) {
    const ref = readJSON(this.p('canvases', id, 'ref.json'), null);
    if (!ref) return null;
    const g = this.p('canvases', id, 'g' + ref.gen);
    const lines = f => { try { return fs.readFileSync(path.join(g, f), 'utf8').split('\n').filter(Boolean); } catch (e) { return []; } };
    const c = H.Canvas.fromJSON(Object.assign({}, ref.meta, { compressCount: ref.compressCount, base: readJSON(path.join(g, 'base.json'), null), backup: lines('backup.jsonl'), history: lines('history.jsonl'), cursor: ref.cursor, rev: ref.rev }), this.sources);
    c.gen = ref.gen;
    if (c.cursor > c.length) c.cursor = c.length;
    return c;
  }
  /** writes a canvas's buffers and moves the reference (the final apply) */
  saveCanvas(c) {
    if (c.gen == null) c.gen = 1;
    const g = this.p('canvases', c.id, 'g' + c.gen);
    fs.mkdirSync(g, { recursive: true });
    if (!fs.existsSync(path.join(g, 'base.json'))) writeJSON(path.join(g, 'base.json'), c.base);
    atomicWrite(path.join(g, 'backup.jsonl'), c.backup.join('\n') + (c.backup.length ? '\n' : ''));
    atomicWrite(path.join(g, 'history.jsonl'), c.history.join('\n') + (c.history.length ? '\n' : ''));
    this.writeRef(c);
  }
  writeRef(c) { writeJSON(this.p('canvases', c.id, 'ref.json'), { gen: c.gen, meta: c.meta(), compressCount: c.compressCount, cursor: c.cursor, rev: c.rev }); }
  /** compaction persistence, one step at a time (history.js calls it) */
  compactStep(n, c, parts) {
    const ng = (c.gen || 1) + 1, g = this.p('canvases', c.id, 'g' + ng);
    if (n === 1) { fs.mkdirSync(g, { recursive: true }); atomicWrite(path.join(g, 'backup.jsonl'), ''); }
    if (n === 2) atomicWrite(path.join(g, 'backup.jsonl'), parts.backup.join('\n') + '\n');
    if (n === 3) writeJSON(path.join(g, 'base.json'), parts.base);
    if (n === 4) atomicWrite(path.join(g, 'history.jsonl'), '');
    if (n === 5) { c.gen = ng; this.writeRef(c); }
    if (n === 6) fs.rmSync(this.p('canvases', c.id, 'g' + (ng - 1)), { recursive: true, force: true });
  }
  writeTemp(c, snap) { writeJSON(this.p('canvases', c.id, 'temp.json'), snap); }
  deleteCanvas(id) { this.canvases.delete(id); fs.rmSync(this.p('canvases', id), { recursive: true, force: true }); fs.rmSync(this.p('vobj', id), { recursive: true, force: true }); }
  /** segment source GC: removes sources no canvas reaches (snippets keep their own copies) */
  gc() {
    const live = new Set();
    for (const c of this.canvases.values()) for (const id of c.liveSources()) live.add(id);
    let removed = 0;
    for (const f of fs.readdirSync(this.p('sources'))) {
      const id = f.replace(/\.recipe$/, '');
      if (f.includes('.tmp-') || live.has(id)) continue;
      fs.rmSync(this.p('sources', f), { force: true }); this.sources.map.delete(id); this.sources.texts.delete(id); this.sources.recipes.delete(id); removed++;
    }
    return removed;
  }
}

module.exports = { Store, atomicWrite, readJSON, writeJSON, SAFE_ID };
