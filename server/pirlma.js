'use strict';
/* pirlma on the server: one continuous machine (U0), stepping on its own whether anyone watches or not, as long as the
   root instance keeps the extension on. Its state is kept in data/pirlma/state.json (written every minute, when it is
   turned off and when the server stops), so it goes on where it stopped. */
const fs = require('fs'), path = require('path');
const { Pirlma, load } = require('../shared/pirlma.js');

const BASE_MS = 200; // one step every 200 ms at tempo 1 (its tempo, which it changes itself, sets the real pace)
const SAVE_MS = 60e3;

class PirlmaHost {
  constructor(dir, enabled) {
    this.dir = dir; this.file = path.join(dir, 'state.json');
    this.p = null; this.timer = null; this.saveTimer = null; this.enabled = false;
    this.setEnabled(enabled);
  }
  load() {
    if (this.p) return this.p;
    try { this.p = Pirlma.from(JSON.parse(fs.readFileSync(this.file, 'utf8'))); }
    catch (e) { this.p = new Pirlma((Date.now() ^ (Math.random() * 2 ** 31)) >>> 0); }
    return this.p;
  }
  save() {
    if (!this.p) return;
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.p)); fs.renameSync(tmp, this.file);
  }
  setEnabled(on) {
    on = !!on;
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) {
      this.load();
      const loop = () => {
        if (!this.enabled) return;
        try { this.p.step(); } catch (e) { console.error('pirlma:', e.message); }
        this.timer = setTimeout(loop, Math.round(BASE_MS / this.p.interp.params.tempo)); this.timer.unref();
      };
      this.timer = setTimeout(loop, BASE_MS); this.timer.unref();
      this.saveTimer = setInterval(() => { try { this.save(); } catch (e) { /* the next save tries again */ } }, SAVE_MS); this.saveTimer.unref();
    } else {
      clearTimeout(this.timer); clearInterval(this.saveTimer); this.timer = this.saveTimer = null;
      try { this.save(); } catch (e) { /* nothing more to do */ }
    }
  }
  /** T2: something typed to it (it enters as its environment, a character a step; no answer is waited for) */
  input(text) { if (this.enabled) this.p.input(text); }
  /** learning (2): a like (+1) or a dislike (-1) for what it put out lately */
  feedback(v) { return this.p.reward(v); }
  setUnit(u) { this.p.setUnit(u); }
  setInputSize(g) { this.p.setInputSize(g); }
  /** the experimental learning options (deep learning, learnt word vectors, word order) */
  setOptions(b) { if (b.deep != null) this.p.setDeep(!!b.deep); if (b.wordDim != null) this.p.setWordDim(b.wordDim); if (b.order != null) this.p.setOrder(!!b.order); }
  /** wipe everything it has become: a new machine from a new seed (saved at once) */
  reset() {
    this.p = new Pirlma((Date.now() ^ (Math.random() * 2 ** 31)) >>> 0);
    this.save();
  }
  /** the whole state, as it is saved */
  exportState() { return JSON.parse(JSON.stringify(this.p)); }
  /** replace the whole state with one from a file (checked first; throws when it is not a usable state) */
  importState(o) { this.p = load(o); this.save(); }
  /** T2: the server's own events */
  sense(name, amount) { if (this.enabled) this.p.sense(name, amount); }
  status(since) { return this.enabled ? Object.assign({ enabled: true }, this.p.status(since)) : { enabled: false }; }
  close() { if (this.enabled) { clearTimeout(this.timer); clearInterval(this.saveTimer); try { this.save(); } catch (e) { /* stopping anyway */ } } }
}
module.exports = { PirlmaHost };
