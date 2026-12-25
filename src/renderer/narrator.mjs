import { moodOf, words } from '../shared/moods.mjs';

// The voice in the mix. All lines are made before the music starts, so nothing lags; the music steps back while it speaks.
const SPEECH_RMS = 0.085; // loudness of speech at volume 100, measured on the loud parts

export class Narrator {
  constructor(bus, jam) { this.bus = bus; this.jam = jam; this.lines = new Map(); this.playing = new Set(); this.until = 0; this.volume = 55; this.ducking = true; }
  // feeling: { emotion, tone } from the options
  async prepare(texts, config, onLine = () => {}, feeling = {}) {
    this.lines.clear();
    let n = 0;
    for (const text of texts) {
      const wav = await this.jam.speak({ ...config, text: words(text), mood: moodOf(text, feeling) });
      const buffer = await this.bus.ctx.decodeAudioData(new Uint8Array(wav).buffer);
      let sum = 0, count = 0, peak = 0;
      for (const x of buffer.getChannelData(0)) { const v = Math.abs(x); if (v > peak) peak = v; if (v > 0.01) { sum += v * v; count++; } }
      if (!count) throw new Error('the voice returned silence');
      this.lines.set(text, { buffer, level: SPEECH_RMS / Math.sqrt(sum / count), peak });
      onLine(++n, texts.length);
    }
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
    for (const s of this.playing) try { s.stop(); } catch { /* not started yet */ }
    this.until = 0;
    const { duck, ctx } = this.bus;
    duck.gain.cancelScheduledValues(ctx.currentTime);
    duck.gain.setTargetAtTime(1, ctx.currentTime, 0.05);
  }
}
