// The real app, muted, from start to end: songs, a show with a narrator, both kinds of recording. `node test/app.mjs [--exe=path of a built app] [--only=sound|video|stop]` (parts can run side by side)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { wavHeader } from '../src/main/files.mjs';
import { launch } from './launch.mjs';

// A speech server that hums for a second instead of talking.
const hum = Buffer.alloc(24000 * 2);
for (let i = 0; i < 24000; i++) hum.writeInt16LE(Math.round(9000 * Math.sin((i * 2 * Math.PI * 1500) / 24000)), i * 2);
const spoken = [];
const speech = createServer((req, res) => {
  let b = ''; req.on('data', (d) => { b += d; });
  req.on('end', () => { if (req.url === '/v1/audio/voices') return res.end('{"voices":["anna","ben"]}'); spoken.push(JSON.parse(b)); res.setHeader('content-type', 'audio/wav'); res.end(Buffer.concat([wavHeader(hum.length, 24000, 1), hum])); });
}).listen(0, '127.0.0.1');
await new Promise((r) => speech.once('listening', r));

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), only = arg('only');
const { app, page, errors } = await launch({ exe: arg('exe') });
const step = async (name, fn) => { const t = Date.now(); try { const r = await fn(); console.log(`ok   ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`, r ?? ''); } catch (e) { process.exitCode = 1; console.log(`FAIL ${name}: ${e.message}`); } };

// Loudness of a stereo WAV in slices, left channel.
const level = (path, slice = 0.1) => {
  const b = readFileSync(path), rate = b.readUInt32LE(24), n = Math.round(rate * slice), out = [];
  assert.equal(b.readUInt32LE(40), b.length - 44, 'the WAV header has the right length');
  for (let i = 0; 44 + (i + n) * 4 <= b.length; i += n) { let s = 0; for (let j = 0; j < n; j++) s += (b.readInt16LE(44 + (i + j) * 4) / 32768) ** 2; out.push(Math.sqrt(s / n)); }
  return out;
};

await step('sounds load', async () => { assert.deepEqual(await page.evaluate(() => cockpit.engine.ready), []); });
if (!only || only === 'sound') await step('every layer of the example songs works', async () => {
  const bad = await page.evaluate(async () => { const out = []; for (const s of (await jam.songs()).filter((x) => x.builtin)) { cockpit.load(await jam.loadSong(s.file, true)); for (const [n, c] of [...Object.entries(cockpit.song.layers), ['ending', cockpit.song.ending.code]]) { const r = await cockpit.engine.inspect(c, 16); if (!r.ok) out.push(`${s.title} ${n}: ${r.error}`); } } return out; });
  assert.deepEqual(bad, []);
});
if (!only || only === 'sound') await step('mistakes are found', async () => {
  const r = await page.evaluate(async () => { const e = cockpit.engine; return [await e.inspect('s("bd*4").bank("nope")'), await e.inspect('note("[c3 e3")'), await e.inspect('s("~")'), await e.inspect('notAFunction("c")')].map((x) => x.ok); });
  assert.deepEqual(r, [false, false, false, false]);
});
const url = `http://127.0.0.1:${speech.address().port}`;
const show = (what) => page.evaluate(async ([text, url, what]) => {
  const c = cockpit; c.load(text); c.S.voice = { ...c.S.voice, engine: 'server', url, voice: 'anna' }; c.S.record = { what, auto: true };
  document.querySelector('#log').replaceChildren();
  const report = await c.perform();
  return { report, log: document.querySelector('#log').innerText, songs: await jam.songs(), info: await jam.info() };
}, [readFileSync(new URL('./fixture.jam', import.meta.url), 'utf8'), url, what]);
const recorded = (r, ext) => { const name = r.log.match(/Recorded: (.+?) \(/)?.[1]; assert.ok(name, `nothing recorded: ${r.log}`); assert.match(name, ext); return `${r.info.folder}/recordings/${name}`; };

if (!only || only === 'sound') await step('a show with a narrator, recorded as WAV', async () => {
  const r = await show('audio');
  assert.deepEqual(r.report.entries.map((e) => e.bar), [0, 4, 8, 12]);
  assert.deepEqual(r.report.slipped, []);
  assert.equal(r.report.ending.bar, 16);
  assert.deepEqual(spoken.map((x) => x.input), ['First line.', 'Second line.', 'Last line.', 'Goodbye.']);
  const l = level(recorded(r, /\.wav$/)), end = l.slice(-6);
  assert.ok(Math.max(...l) > 0.05, 'the recording has sound'); assert.ok(Math.max(...end) < 0.01, `it ends in silence (${end.map((x) => x.toFixed(3))})`);
  assert.ok(l.length > 210 && l.length < 270, `length ${l.length / 10} s`); // 19 bars at 200 bpm = 22.8 s
  return `${l.length / 10} s, loudest ${Math.max(...l).toFixed(2)}`;
});
if (!only || only === 'video') await step('a show recorded as video', async () => { const r = await show('video'), f = recorded(r, /\.(mp4|webm)$/); const size = statSync(f).size; assert.ok(size > 200000, `${size} bytes`); return `${f} ${(size / 1e6).toFixed(1)} MB`; });
if (!only || only === 'stop') await step('stop in the middle, then play again', async () => {
  const r = await page.evaluate(async () => { const c = cockpit; c.S.record.auto = false; const p = c.perform().catch((e) => e.message); await new Promise((r) => setTimeout(r, 6000)); const before = c.engine.playing; c.stopAll(); const how = await p; await new Promise((r) => setTimeout(r, 300)); const after = c.engine.playing; await c.engine.start(); const again = c.engine.playing; c.engine.stop(); return { before, how, after, again }; });
  assert.deepEqual(r, { before: true, how: 'stopped', after: false, again: true });
});
await step('no errors in the window', async () => { assert.deepEqual(errors.filter((e) => !/not found! Is it loaded/.test(e)), []); });
await app.close();
speech.close();
