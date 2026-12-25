// Plays a song live: types every change where it can be watched, narrates it, and brings it in on a phrase line.
import { editSteps, endingCode, sectionCode, splitDiff, typingChunk, typingSeconds } from '../shared/song.mjs';

const EARLY = 0.25; // seconds before the bar line: the scheduler looks ahead, so on the line is already too late
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Stopped extends Error { constructor() { super('stopped'); } }

export class Performer extends EventTarget {
  constructor(engine) { super(); this.engine = engine; this.run = null; }
  get active() { return !!this.run; }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  stop() { if (this.run) this.run.stopped = true; this.engine.stop(); }
  // Mixer moves and "play this section next" while the show runs.
  refresh() { if (this.run) this.run.dirty = true; }
  jump(section) { if (this.run && section < this.song.sections.length) { this.run.jump = section; } }

  async perform(song, { voice = null, visible = true, from = 0, to = song.sections.length } = {}) {
    if (this.run) throw new Error('a show is already running');
    const run = (this.run = { stopped: false, dirty: false, jump: null });
    const { engine } = this;
    this.song = song;
    const barSec = 240 / song.bpm;
    const report = { entries: [], slipped: [], ending: null };
    const check = () => { if (run.stopped || (run.started && !engine.playing)) throw new Stopped(); };
    const waitUntil = async (bar, wake = () => false) => {
      for (;;) {
        check();
        if (wake()) return false;
        const left = (bar - engine.bar) * barSec * 1000;
        if (left <= 0) return true;
        await sleep(Math.min(Math.max(left, 1), 40));
      }
    };
    const line = async (every, atLeast) => {
      let l = Math.ceil(Math.max(engine.bar, atLeast) / every - 1e-6) * every;
      if ((l - engine.bar) * barSec < EARLY + 0.05) l += every;
      await waitUntil(l - EARLY / barSec);
      return l;
    };
    const type = async (want, chunk) => {
      const { at, remove, insert } = splitDiff(engine.code, want);
      if (!visible) { engine.change(at, at + remove, insert); return; }
      for (let to = at + remove; to > at; ) { check(); const f = Math.max(at, to - 3 * chunk); engine.change(f, to, ''); to = f; await sleep(8); }
      for (let i = 0; i < insert.length; i += chunk) { check(); engine.change(at + i, at + i, insert.slice(i, i + chunk)); await sleep(10); }
      if (engine.code !== want) engine.setCode(want); // someone typed in the middle of the show
    };
    const say = (text) => { if (text) { this.emit('say', text); voice?.say(text); } };
    // Quiet time inside a section: this is where mixer moves are applied.
    const idle = async (bar, names) => {
      while (!(await waitUntil(bar, () => run.dirty || run.jump !== null))) {
        if (run.jump !== null) return;
        run.dirty = false;
        engine.setCode(sectionCode(song, names));
        await engine.evaluate();
        await sleep(150);
      }
    };

    try {
      let prev = null, entered = 0, i = from, planned, code, chunk;
      for (;;) { // until the ending is reached
        while (i < to) {
          const s = song.sections[i];
          if (!prev) {
            say(s.say);
            engine.setCode('');
            const code = sectionCode(song, s.layers);
            await type(code, typingChunk('', [code], 6));
            await engine.start();
            run.started = true;
            run.good = code;
          } else {
            const planned = entered + prev.bars;
            const docs = editSteps(song, prev.layers, s.layers), now = sectionCode(song, prev.layers);
            const chunk = typingChunk(now, docs, (planned - entered - 1.5) * barSec);
            await idle(run.jump !== null ? 0 : planned - typingSeconds(now, docs, chunk) / barSec - 1, prev.layers);
            if (run.jump !== null) { i = run.jump; run.jump = null; run.skipped = true; prev = { ...prev, bars: 0 }; if (song.sections[i] !== s) continue; }
            say(s.say);
            for (const d of docs) await type(d, run.skipped ? Math.max(chunk, 6) : chunk);
            entered = await line(song.phrase, run.skipped ? 0 : planned);
            run.dirty = false;
            const want = sectionCode(song, s.layers);
            if (engine.code !== want) engine.setCode(want);
            await engine.evaluate();
            run.good = want;
            if (entered > planned && !run.skipped) report.slipped.push({ section: i, planned, bar: entered });
            run.skipped = false;
          }
          report.entries.push({ section: i, bar: entered, at: +engine.bar.toFixed(2) });
          this.emit('section', { index: i, bar: entered, bars: s.bars });
          prev = s;
          i++;
        }
        if (to < song.sections.length) { await waitUntil(entered + prev.bars); return report; }
        planned = entered + prev.bars; code = endingCode(song);
        const now = sectionCode(song, prev.layers);
        chunk = typingChunk(now, [code], (planned - entered - 1.5) * barSec);
        await idle(planned - typingSeconds(now, [code], chunk) / barSec - 1, prev.layers);
        if (run.jump !== null) { i = run.jump; run.jump = null; run.skipped = true; prev = { ...prev, bars: 0 }; continue; } // back into the song
        break;
      }
      say(song.ending.say);
      await type(code, chunk);
      // A .slow(N) chord starts only on bars divisible by N.
      const bar = await line(Math.max(song.ending.loop, 1), planned);
      await engine.evaluate();
      report.ending = { bar, at: +engine.bar.toFixed(2) };
      this.emit('ending', report.ending);
      await waitUntil(bar + song.ending.ring + song.ending.tail - 0.1);
      engine.stop();
      await sleep(1200); // let the echo fade before a recording ends
      return report;
    } finally {
      this.run = null;
      if (run.stopped && run.good) engine.setCode(run.good); // not the half-typed next change
      if (run.stopped || !engine.playing) engine.stop();
      this.emit('done', report);
    }
  }
}
