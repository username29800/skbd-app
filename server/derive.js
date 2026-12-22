'use strict';
/*
 * The segment transforms (merge / subtract / resize / capture: MRG, SUB, RSZ, CAP) make a new segment source: the output
 * end stores each result's pixels as a source of its own.
 *
 * A result is first known as a recipe ("d" id = hash of the recipe, the same id the pads compute), which keeps its input
 * sources alive. The Deriver then computes its pixels off the request path, in a worker thread (a big transform does
 * not stall the server), writes them to data/sources/<id> and drops the recipe. From then on the result needs none of
 * its inputs: they stay only while a history entry still reaches them, and once compaction drops those entries
 * (outside the latest 32 changes) the source GC that runs after the compaction removes them.
 *
 * At start every recipe still on disk (data from before this change) is stored the same way, once.
 * The history line format and the pads are unchanged.
 */
const fs = require('fs');
const path = require('path');

/** computes one derived source's text from the texts of stored sources and the recipes of pending ones */
function derive(job) {
  const C = require('../shared/codec.js'), H = require('../shared/history.js');
  const src = new H.Sources({ loader: id => job.recipes[id] ? { recipe: job.recipes[id] } : undefined });
  for (const [id, text] of Object.entries(job.texts)) src.putText(id, text);
  const out = src.get(job.id);
  if (!out) throw new Error('missing input');
  return C.encodeSource(out);
}

let Worker = null;
try { ({ Worker } = require('worker_threads')); } catch (e) { /* no threads: compute in process */ }

class Deriver {
  /** store: the Store (sources + source dir); o.sync: compute in this thread (tests, no worker_threads) */
  constructor(store, o) {
    o = o || {};
    this.store = store; this.sync = !!o.sync || !Worker;
    this.queue = []; this.queued = new Set(); this.busy = false; this.worker = null; this.waiters = [];
    this.failed = new Map(); // id -> reason (inputs gone: data damaged before this change)
  }
  dir() { return this.store.p('sources'); }
  isStored(id) { return fs.existsSync(path.join(this.dir(), id)); }
  enqueue(id) {
    if (this.queued.has(id) || this.isStored(id)) return;
    this.queued.add(id); this.queue.push(id);
    if (!this.busy) setImmediate(() => this.next());
  }
  /** every recipe on disk (from before: transform results were only recipes) is stored as pixels once */
  startup() {
    let n = 0;
    for (const f of fs.readdirSync(this.dir())) {
      if (!f.endsWith('.recipe')) continue;
      const id = f.slice(0, -7), r = this.store.sources.recipeOf(id);
      if (r) { this.enqueue(id); n++; }
    }
    return n;
  }
  /** the job for id: the texts of the stored sources it needs, the recipes of the pending ones */
  job(id) {
    const S = this.store.sources, H = require('../shared/history.js'), texts = {}, recipes = {};
    const walk = sid => {
      if (texts[sid] || recipes[sid]) return;
      const r = S.recipeOf(sid);
      if (r) { recipes[sid] = r; for (const x of H.recipeInputs(r)) walk(x); return; }
      const t = S.textOf(sid); if (!t) throw new Error('missing source ' + sid);
      texts[sid] = t;
    };
    walk(id);
    return { id, texts, recipes };
  }
  next() {
    if (this.busy) return;
    const id = this.queue.shift();
    if (id == null) { this.stopWorker(); const w = this.waiters; this.waiters = []; w.forEach(f => f()); return; }
    this.busy = true;
    const finish = (text, e) => {
      this.queued.delete(id); this.busy = false;
      if (text) this.store_(id, text); else this.failed.set(id, e ? e.message : 'failed');
      setImmediate(() => this.next());
    };
    let job;
    if (this.isStored(id) || !this.store.sources.recipeOf(id)) { this.queued.delete(id); this.busy = false; setImmediate(() => this.next()); return; } // done already, or collected
    try { job = this.job(id); } catch (e) { return finish(null, e); }
    if (this.sync) { let t = null, er = null; try { t = derive(job); } catch (e) { er = e; } return finish(t, er); }
    const w = this.ensureWorker();
    const done = m => { w.off('message', done); w.off('error', fail); finish(m.text || null, m.error ? new Error(m.error) : null); };
    const fail = e => { w.off('message', done); w.off('error', fail); this.worker = null; finish(null, e); };
    w.on('message', done); w.on('error', fail);
    w.postMessage(job);
  }
  ensureWorker() {
    if (!this.worker) this.worker = new Worker(__filename);
    return this.worker;
  }
  stopWorker() { if (this.worker) { this.worker.terminate(); this.worker = null; } }
  /** the pixels are the source from now on: written, the recipe dropped */
  store_(id, text) {
    const { atomicWrite } = require('./store.js');
    atomicWrite(path.join(this.dir(), id), text);
    fs.rmSync(path.join(this.dir(), id + '.recipe'), { force: true });
    this.store.sources.materialized(id, text);
    this.failed.delete(id);
  }
  /** resolves once nothing is queued or running */
  idle() { return !this.busy && !this.queue.length ? Promise.resolve() : new Promise(r => this.waiters.push(r)); }
  close() { this.queue = []; this.queued.clear(); this.stopWorker(); }
}

// the worker thread: one job per message
if (Worker) {
  const { isMainThread, parentPort } = require('worker_threads');
  if (!isMainThread && parentPort) parentPort.on('message', job => { try { parentPort.postMessage({ id: job.id, text: derive(job) }); } catch (e) { parentPort.postMessage({ id: job.id, error: e.message }); } });
}

module.exports = { Deriver, derive };
