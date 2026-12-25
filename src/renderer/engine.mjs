// Strudel inside this window: the editor, the scheduler, and one master output everything passes through.
//
//   Strudel ──► music ──► duck ──┬─► mix ──► analyser (visuals)
//   narrator ─► voice ───────────┘    │
//                                     ├─► tap (recorders)          always at full level, also when muted
//                                     └─► speakers (volume, mute) ─► sound card
import { controls, evalScope, evaluate as evaluateCode } from '@strudel/core';
import { StrudelMirror, themes } from '@strudel/codemirror';
import { transpiler } from '@strudel/transpiler';
import { getFontBufferSource, registerSoundfonts, setSoundfontUrl } from '@strudel/soundfonts';
import { aliasBank, getAudioContext, getSampleBuffer, initAudio, registerSynthSounds, registerZZFXSounds, samples, setAudioContext, soundMap, webaudioOutput } from '@strudel/webaudio';

const CDN = 'jamcache://strudel.b-cdn.net';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const LIMITER = { threshold: -2, knee: 0, ratio: 20, attack: 0.002, release: 0.12 };
export function makeBus(ctx) {
  const gain = (v = 1) => new GainNode(ctx, { gain: v });
  const bus = { ctx, music: gain(), duck: gain(), voice: gain(), mix: gain(), tap: gain(), musicTap: gain(), speakers: gain(), analyser: new AnalyserNode(ctx, { fftSize: 8192, smoothingTimeConstant: 0, minDecibels: -95, maxDecibels: -15 }) };
  bus.music.connect(bus.duck).connect(bus.mix);
  bus.music.connect(bus.musicTap);
  bus.voice.connect(bus.mix);
  bus.mix.connect(bus.analyser);
  bus.mix.connect(bus.tap);
  // A limiter on the way to the speakers and the recording keeps a loud song from clipping.
  const limiter = new DynamicsCompressorNode(ctx, LIMITER);
  bus.mix.disconnect(bus.tap);
  bus.mix.connect(limiter);
  limiter.connect(bus.tap);
  limiter.connect(bus.speakers);
  bus.speakers.connect(ctx.destination);
  // Strudel connects its output to ctx.destination itself, and again after every reset. Send that to `music` instead.
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    return connect.call(this, dest === ctx.destination && this !== bus.speakers ? bus.music : dest, ...rest);
  };
  return bus;
}

let prebaked;
export async function prebake() {
  await evalScope(controls, import('@strudel/core'), import('@strudel/mini'), import('@strudel/tonal'), import('@strudel/draw'), import('@strudel/webaudio'), import('@strudel/codemirror'), import('@strudel/soundfonts'));
  setSoundfontUrl('jamcache://felixroos.github.io/webaudiofontdata/sound');
  await Promise.all([registerSynthSounds(), registerZZFXSounds(), registerSoundfonts()]);
  const packs = [
    ['tidal-drum-machines.json', 'tidal-drum-machines/machines/', 'drum-machines'],
    ['uzu-drumkit.json', 'uzu-drumkit/', 'drum-machines'],
    ['piano.json', 'piano/'],
    ['vcsl.json', 'VCSL/'],
    ['uzu-wavetables.json', 'uzu-wavetables/'],
    ['mridangam.json', 'mrid/', 'drum-machines'],
  ];
  const results = await Promise.allSettled(packs.map(([json, base, tag]) => samples(`${CDN}/${json}`, `${CDN}/${base}`, { prebake: true, tag })));
  await aliasBank(`${CDN}/tidal-drum-machines-alias.json`).catch(() => {}); // tr909 for RolandTR909
  return packs.filter((_, i) => results[i].status === 'rejected').map(([json]) => json);
}

export class Engine extends EventTarget {
  constructor(root) {
    super();
    this.ctx = new AudioContext({ latencyHint: 'playback', sampleRate: 48000 }); // fixed: at the 96 kHz of some sound cards, Windows cannot make AAC sound
    setAudioContext(this.ctx);
    this.bus = makeBus(this.ctx);
    this.lastError = null;
    prebaked ??= prebake();
    this.ready = prebaked.then(async (missing) => {
      await initAudio();
      return missing;
    });
    this.mirror = new StrudelMirror({
      root,
      id: 'jam',
      initialCode: '',
      onSchedule: webaudioOutput,
      getTime: () => getAudioContext().currentTime,
      transpiler,
      solo: false,
      bgFill: false,
      drawTime: [0, 0],
      prebake: () => prebaked,
      onToggle: (playing) => this.dispatchEvent(new CustomEvent('toggle', { detail: playing })),
      onEvalError: (e) => this.fail(e),
      onSchedulerError: (e) => this.fail(e),
      afterEval: () => { this.lastError = null; this.dispatchEvent(new CustomEvent('evaluated')); },
    });
    this.mirror.setLineWrappingEnabled(true);
    this.mirror.setLineNumbersDisplayed(true);
  }
  fail(e) {
    this.lastError = String(e?.message ?? e);
    this.dispatchEvent(new CustomEvent('error', { detail: this.lastError }));
  }
  get playing() { return !!this.mirror.repl.scheduler.started; }
  get bar() { return this.playing ? this.mirror.repl.scheduler.now() : 0; } // cycles; getTime() would be seconds
  get bpm() { return this.mirror.repl.scheduler.cps * 240; }
  get code() { return this.mirror.editor.state.doc.toString(); }
  setCode(code) {
    const { editor } = this.mirror;
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: code } });
  }
  change(from, to, insert) {
    this.mirror.editor.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
  }
  async evaluate() {
    await this.ready;
    if (this.ctx.state !== 'running') await this.ctx.resume();
    this.lastError = null;
    await this.mirror.evaluate();
    if (this.lastError) throw new Error(this.lastError);
  }
  stop() { return this.mirror.stop(); }
  // Silent test of one pattern expression: does it compile, play something, and use sounds that exist?
  async inspect(expression, bars = 8) {
    await this.ready;
    let pattern;
    try { ({ pattern } = await evaluateCode(expression, transpiler)); } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
    if (!pattern?.queryArc) return { ok: false, error: 'this does not make a pattern' };
    const events = [], used = new Set();
    try {
      for (let c = 0; c < bars; c++) {
        const haps = pattern.queryArc(c, c + 1).filter((h) => h.hasOnset());
        events.push(haps.length);
        for (const { value: v } of haps) {
          if (v?.s) used.add((v.bank ? `${v.bank}_` : '') + v.s);
          else if (v === null || typeof v !== 'object' || (v.note === undefined && v.n === undefined && v.freq === undefined)) used.add('(no sound)');
          for (const [k, x] of Object.entries(v ?? {})) if (typeof x === 'number' && !Number.isFinite(x)) return { ok: false, error: `${k} is not a number` };
        }
      }
    } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
    const known = soundMap.get();
    const missing = [...used].filter((n) => !(n.toLowerCase() in known));
    const total = events.reduce((a, b) => a + b, 0);
    const error = !total ? `plays nothing in the first ${bars} bars` : missing.length ? `unknown sound: ${missing.join(', ')}` : null;
    return { ok: !error, error, events, sounds: [...used], missing };
  }
  // Fetches and decodes every recorded sound the expressions use, so the first hit of a new layer is not missing.
  async preload(expressions, bars = 16) {
    await this.ready;
    const known = soundMap.get(), jobs = new Map();
    for (const code of expressions) {
      const { pattern } = await evaluateCode(code, transpiler);
      for (const { value: v } of pattern.queryArc(0, bars)) {
        const name = v?.s && ((v.bank ? `${v.bank}_` : '') + v.s).toLowerCase(), data = known[name]?.data;
        const id = `${name}:${v?.n}:${v?.note}`;
        if (!data || jobs.has(id)) continue;
        if (data.type === 'sample') jobs.set(id, getSampleBuffer(v, data.samples));
        else if (data.type === 'soundfont') jobs.set(id, getFontBufferSource(data.fonts[(v.n ?? 0) % data.fonts.length], v, this.ctx));
      }
    }
    const done = await Promise.race([Promise.allSettled(jobs.values()), sleep(30000).then(() => null)]);
    return { sounds: jobs.size, failed: done ? done.filter((r) => r.status === 'rejected').map((r) => String(r.reason?.message ?? r.reason)) : ['some sounds are still loading'] };
  }
  async start() {
    await this.evaluate();
    for (let i = 0; i < 60 && !this.playing; i++) await sleep(50);
    if (!this.playing) throw new Error('Strudel did not start playing');
  }
  get themes() { return Object.keys(themes); }
  get sounds() { return Object.keys(soundMap.get()); }
  setFontSize(px) { this.mirror.setFontSize(px); }
  setTheme(name) { this.mirror.setTheme(name); }
}
