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

window.render = async ({ code, bars, cps }) => {
  try {
    const seconds = bars / cps, ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE), failed = new Set();
    const limiter = new DynamicsCompressorNode(ctx, LIMITER), connect = AudioNode.prototype.connect;
    connect.call(limiter, ctx.destination);
    AudioNode.prototype.connect = function (dest, ...rest) { return connect.call(this, dest === ctx.destination ? limiter : dest, ...rest); };
    setAudioContext(ctx);
    setSuperdoughAudioController(null); // made again, for this context, by the first sound
    const missing = await prebake();
    if (missing.length) return `some sounds could not be loaded (${missing.join(', ')})`;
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
    await add(0, 2 * STEP);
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
    if (failed.size) return `part of the song could not be rendered: ${[...failed][0]}`;
    Object.assign(document.createElement('a'), { href: URL.createObjectURL(wav(buffer)), download: 'song.wav' }).click();
    return null;
  } catch (e) { return String(e?.message ?? e); }
};
