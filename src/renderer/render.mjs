// The hidden window that renders a song to a WAV file, faster than it plays.
// Strudel has renderPatternAudio for this, but the published @strudel/webaudio carries its own second copy of the audio context, and
// every sound with reverb or delay is lost. So this does the same on the copy that makes the sound.
import { evaluate } from '@strudel/core';
import { transpiler } from '@strudel/transpiler';
import { initAudio, setAudioContext, setSuperdoughAudioController, superdough } from 'superdough';
import { LIMITER, prebake } from './engine.mjs';

const RATE = 48000, STEP = 1; // seconds of music prepared ahead: a small audio graph renders much faster than the whole song at once

function wav(buffer) {
  const l = buffer.getChannelData(0), r = buffer.getChannelData(1), out = new DataView(new ArrayBuffer(44 + l.length * 4));
  const text = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); out.setUint32(4, 36 + l.length * 4, true); text(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 2, true);
  out.setUint32(24, RATE, true); out.setUint32(28, RATE * 4, true); out.setUint16(32, 4, true); out.setUint16(34, 16, true); text(36, 'data'); out.setUint32(40, l.length * 4, true);
  const put = (at, v) => out.setInt16(at, Math.max(-32768, Math.min(32767, Math.round(v * 32767))), true);
  for (let i = 0; i < l.length; i++) { put(44 + i * 4, l[i]); put(46 + i * 4, r[i]); }
  return new Blob([out.buffer], { type: 'audio/wav' });
}

// Plays `code` for some bars into memory. Throws when any sound fails.
let ready;
async function play({ code, bars, cps }) {
  const seconds = bars / cps, ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE), failed = new Set();
  const limiter = new DynamicsCompressorNode(ctx, LIMITER);
  connect.call(limiter, ctx.destination);
  limiters.set(ctx.destination, limiter);
  setAudioContext(ctx);
  setSuperdoughAudioController(null); // made again, for this context, by the first sound
  const missing = await (ready ??= prebake());
  if (missing.length) throw new Error(`some sounds could not be loaded (${missing.join(', ')})`);
  await initAudio({ maxPolyphony: 256 });
  const { pattern } = await evaluate(code, transpiler);
  const add = async (from, to) => {
    const haps = pattern.queryArc(from * cps, to * cps, { _cps: cps }).filter((h) => h.hasOnset()).sort((a, b) => a.whole.begin.valueOf() - b.whole.begin.valueOf());
    for (const h of haps) {
      const at = h.whole.begin.valueOf() / cps;
      h.ensureObjectValue();
      try { await superdough(h.value, at, h.duration / cps, cps, at); } catch (e) { failed.add(String(e?.message ?? e)); }
    }
  };
  await add(0, Math.min(2 * STEP, seconds));
  // Always one step ahead of the sound: stop at `t`, add what comes after the part that is ready, go on.
  let rendering;
  for (let t = STEP; t + STEP < seconds; t += STEP) {
    const pause = ctx.suspend(t);
    if (rendering) await ctx.resume(); else rendering = ctx.startRendering();
    await pause;
    await add(t + STEP, Math.min(t + 2 * STEP, seconds));
  }
  if (rendering) await ctx.resume(); else rendering = ctx.startRendering();
  const buffer = await rendering;
  if (failed.size) throw new Error(`part of the song could not be rendered: ${[...failed][0]}`);
  return buffer;
}
const connect = AudioNode.prototype.connect, limiters = new WeakMap();
AudioNode.prototype.connect = function (dest, ...rest) { return connect.call(this, limiters.get(dest) ?? dest, ...rest); };

window.render = async (job) => {
  try {
    Object.assign(document.createElement('a'), { href: URL.createObjectURL(wav(await play(job))), download: 'song.wav' }).click();
    return {};
  } catch (e) { return { error: String(e?.message ?? e) }; }
};

// How loud each piece of code is while it sounds: the level of its loudest moments (the third loudest 50 ms). null = could not be measured.
window.measure = async ({ codes, bars, cps }) => {
  const out = [];
  for (const code of codes) {
    try {
      const b = await play({ code, bars, cps }), l = b.getChannelData(0), r = b.getChannelData(1), n = RATE / 20, slices = [];
      for (let i = 0; i + n <= l.length; i += n) { let sum = 0; for (let j = i; j < i + n; j++) sum += (l[j] * l[j] + r[j] * r[j]) / 2; slices.push(Math.sqrt(sum / n)); }
      out.push(slices.sort((x, y) => y - x)[2] ?? 0);
    } catch { out.push(null); }
  }
  return { value: out };
};
