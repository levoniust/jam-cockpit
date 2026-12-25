import { moodOf, words } from '../shared/moods.mjs';

// The voice in the mix. All lines are made before the music starts, so nothing lags; the music steps back while it speaks.
const SPEECH_RMS = 0.085; // loudness of speech at volume 100, measured on the loud parts

export class Narrator {
  constructor(bus, jam) { this.bus = bus; this.jam = jam; this.lines = new Map(); this.made = new Map(); this.turn = 0; this.rehearsal = null; this.playing = new Set(); this.until = 0; this.volume = 55; this.ducking = true; }
  // One finished line. Asking twice makes it once. feeling: { emotion, tone } from the options
  line(text, config, feeling) {
    const ask = { engine: config.engine, url: config.url, model: config.model, voice: config.voice, text: words(text), mood: moodOf(text, feeling) }, id = JSON.stringify(ask);
    if (!this.made.has(id)) {
      const job = this.make(ask);
      if (this.made.size > 80) this.made.delete(this.made.keys().next().value);
      this.made.set(id, job);
      job.then(() => { job.done = true; }, () => { if (this.made.get(id) === job) this.made.delete(id); });
    }
    return this.made.get(id);
  }
  async make(ask) {
    const buffer = await this.bus.ctx.decodeAudioData(new Uint8Array(await this.jam.speak(ask)).buffer);
    let sum = 0, count = 0, peak = 0;
    for (const x of buffer.getChannelData(0)) { const v = Math.abs(x); if (v > peak) peak = v; if (v > 0.01) { sum += v * v; count++; } }
    if (!count) throw new Error('the voice returned silence');
    return { buffer, level: SPEECH_RMS / Math.sqrt(sum / count), peak };
  }
  // Makes lines before anyone asks for them. A new call, or job.off = true, ends it after the current line.
  async rehearse(texts, config, feeling, onLine = () => {}, job = {}) {
    if (this.rehearsal) this.rehearsal.off = true;
    this.rehearsal = job;
    let n = 0;
    for (const text of texts) { if (job.off) return false; await this.line(text, config, feeling); onLine(++n, texts.length); }
    return true;
  }
  // Resolves when the show can start: everything is made, or, with `starts` (seconds until each line is needed), when the rest will surely be ready in time.
  prepare(texts, config, onLine = () => {}, feeling = {}, starts = null, onLate = () => {}) {
    if (this.rehearsal) this.rehearsal.off = true;
    const lines = (this.lines = new Map()), turn = ++this.turn;
    return new Promise((resolve, reject) => {
      (async () => {
        let slowest = 0, started = false;
        for (const [i, text] of texts.entries()) {
          if (turn !== this.turn) throw new Error('stopped');
          const since = performance.now();
          try { lines.set(text, await this.line(text, config, feeling)); } catch (e) { if (!started) throw e; onLate(e); return; }
          if (turn !== this.turn) throw new Error('stopped');
          onLine(i + 1, texts.length);
          slowest = Math.max(slowest, (performance.now() - since) / 1000);
          if (!started && starts && i > 0 && starts.slice(i + 1).every((at, k) => at > (k + 1) * slowest * 1.5 + 2)) { started = true; resolve(); }
        }
        resolve();
      })().catch(reject);
    });
  }
  say(text) {
    const line = this.lines.get(text);
    if (!line) return false;
    const { ctx, voice, duck } = this.bus, at = Math.max(ctx.currentTime + 0.05, this.until + 0.15);
    const gain = new GainNode(ctx, { gain: Math.min((line.level * this.volume) / 100, 0.95 / line.peak) });
    const source = new AudioBufferSourceNode(ctx, { buffer: line.buffer });
    source.connect(gain).connect(voice);
    source.start(at);
    this.until = at + line.buffer.duration;
    if (this.ducking) { duck.gain.setTargetAtTime(0.72, at - 0.05, 0.08); duck.gain.setTargetAtTime(1, this.until, 0.25); }
    this.playing.add(source);
    source.onended = () => { this.playing.delete(source); gain.disconnect(); };
    return true;
  }
  stop() {
    this.turn++;
    for (const s of this.playing) try { s.stop(); } catch { /* not started yet */ }
    this.until = 0;
    const { duck, ctx } = this.bus;
    duck.gain.cancelScheduledValues(ctx.currentTime);
    duck.gain.setTargetAtTime(1, ctx.currentTime, 0.05);
  }
}
