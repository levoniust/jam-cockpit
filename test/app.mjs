// The real app, muted, from start to end: songs, a show with a narrator, both kinds of recording. `node test/app.mjs [--exe=path of a built app] [--only=sound|video|stop|radio|agent]` (parts can run side by side)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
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
const tune = readFileSync(new URL('./fixture.jam', import.meta.url), 'utf8');
const url = `http://127.0.0.1:${speech.address().port}`;
const show = (what) => page.evaluate(async ([text, url, what]) => {
  const c = cockpit; c.load(text); c.S.voice = { ...c.S.voice, engine: 'server', url, voice: 'anna' }; c.S.record = { what, auto: true };
  document.querySelector('#log').replaceChildren();
  const report = await c.perform();
  return { report, log: document.querySelector('#log').innerText, songs: await jam.songs(), info: await jam.info() };
}, [tune, url, what]);
const recorded = (r, ext) => { const name = r.log.match(/Recorded: (.+?) \(/)?.[1]; assert.ok(name, `nothing recorded: ${r.log}`); assert.match(name, ext); return `${r.info.folder}/recordings/${name}`; };

if (!only || only === 'sound') await step('a show with a narrator, recorded as WAV', async () => {
  const r = await page.evaluate(() => { cockpit.S.options.tone = 'Excited DJ'; }) ?? await show('audio');
  assert.deepEqual(r.report.entries.map((e) => e.bar), [0, 4, 8, 12]);
  assert.deepEqual(r.report.slipped, []);
  assert.equal(r.report.ending.bar, 16);
  assert.deepEqual(spoken.map((x) => x.input), ['First line.', 'Second line.', 'Last line.', 'Goodbye.']);
  const l = level(recorded(r, /\.wav$/)), end = l.slice(-6);
  assert.ok(Math.max(...l) > 0.05, 'the recording has sound'); assert.ok(Math.max(...end) < 0.01, `it ends in silence (${end.map((x) => x.toFixed(3))})`);
  assert.ok(l.length > 210 && l.length < 270, `length ${l.length / 10} s`); // 19 bars at 200 bpm = 22.8 s
  return `${l.length / 10} s, loudest ${Math.max(...l).toFixed(2)}`;
});
if (!only || only === 'video') await step('the voice is ready before Perform, and a slow voice does not hold up a show', async () => {
  let made = [], wait = 0;
  const slow = createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { made.push(JSON.parse(b).input); setTimeout(() => r.end(Buffer.concat([wavHeader(hum.length, 24000, 1), hum])), wait); }); }).listen(0, '127.0.0.1');
  await new Promise((r) => slow.once('listening', r));
  const at = `http://127.0.0.1:${slow.address().port}`, go = () => page.evaluate(async () => { const c = cockpit, t = performance.now(); let first; const on = () => { first ??= performance.now() - t; }; c.performer.addEventListener('section', on); const p = c.perform().catch((e) => e.message); while (!first) await new Promise((r) => setTimeout(r, 20)); await new Promise((r) => setTimeout(r, 500)); const ready = c.narrator.lines.size; c.stopAll(); await p; c.performer.removeEventListener('section', on); return { first, ready }; });
  await page.evaluate(([text, at]) => { const c = cockpit; c.S.record.auto = false; c.S.voice = { ...c.S.voice, engine: 'server', url: at, voice: 'x' }; c.load(text); }, [tune, at]);
  for (let i = 0; i < 100 && made.length < 4; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(made.length, 4, 'made in the background'); const warm = await go(); assert.equal(made.length, 4, 'nothing is made twice'); assert.equal(warm.ready, 4); assert.ok(warm.first < 2500, `${warm.first} ms`);
  wait = 1000; made = []; // four new lines of a second each: the show starts before the last one
  const long = tune.replace(/^bpm: \d+/m, 'bpm: 60').replace(/line\./g, 'other line.').replace('Goodbye.', 'So long.');
  await page.evaluate((text) => { cockpit.load(text); }, long); const cold = await go();
  assert.ok(cold.ready >= 2 && cold.ready < 4, `started with ${cold.ready} lines`); slow.close(); slow.closeAllConnections();
  return `${Math.round(warm.first)} ms, ${Math.round(cold.first)} ms with a slow voice`;
});
if (!only || only === 'video') await step('a show recorded as video', async () => { const r = await show('video'), f = recorded(r, /\.(mp4|webm)$/); const size = statSync(f).size; assert.ok(size > 200000, `${size} bytes`); return `${f} ${(size / 1e6).toFixed(1)} MB`; });
if (!only || only === 'video') await step('an encoder that refuses is replaced, and a dead one leaves no empty file', async () => {
  const r = await page.evaluate(async () => {
    const c = cockpit, Real = MediaRecorder, out = { rate: c.engine.ctx.sampleRate, log: document.querySelector('#log') };
    let refuse = 1, made = 0;
    window.MediaRecorder = class extends Real { start(ms) { made++; if (refuse-- > 0) setTimeout(() => this.onerror({ error: new Error('refused') }), 50); else super.start(ms); } };
    try {
      await c.recorder.start({ format: 'small', title: 'second try' }); await new Promise((r) => setTimeout(r, 2500));
      out.bytes = (await c.recorder.stop()).bytes; out.made = made;
      refuse = 99; out.log.replaceChildren();
      const path = await c.recorder.start({ format: 'small', title: 'dead' }); await new Promise((r) => setTimeout(r, 600));
      out.log = out.log.innerText; out.path = path; out.left = c.recorder.current.path; out.error = await c.recorder.stop().then(() => null, (e) => e.message);
    } finally { window.MediaRecorder = Real; }
    return out;
  });
  assert.equal(r.rate, 48000); assert.ok(r.bytes > 500, `${r.bytes} bytes`); assert.equal(r.made, 2);
  assert.match(r.log, /stopped working \(refused\)/); assert.match(r.error, /^Nothing was recorded: refused/); assert.ok(!existsSync(r.path) && !existsSync(r.left), 'no empty file is left');
});
if (!only || only === 'stop') await step('stop in the middle, then play again', async () => {
  const r = await page.evaluate(async () => { const c = cockpit; c.S.record.auto = false; c.S.voice.engine = 'off'; const p = c.perform().catch((e) => e.message); await new Promise((r) => setTimeout(r, 6000)); const before = c.engine.playing; c.stopAll(); const how = await p; await new Promise((r) => setTimeout(r, 300)); const after = c.engine.playing; await c.engine.start(); const again = c.engine.playing; c.engine.stop(); return { before, how, after, again }; });
  assert.deepEqual(r, { before: true, how: 'stopped', after: false, again: true });
});
if (!only || only === 'stop') await step('quick export has all sounds', async () => {
  const r = await page.evaluate(async (text) => { cockpit.load(text); document.querySelector('#log').replaceChildren(); await cockpit.exportWav(); return { log: document.querySelector('#log').innerText, info: await jam.info() }; }, tune);
  const l = level(`${r.info.folder}/recordings/${r.log.match(/Saved (.+?),/)[1]}`);
  assert.equal(l.length, 228); // 19 bars at 200 bpm
  assert.ok(Math.max(...l) > 0.05); assert.ok(Math.max(...l.slice(196, 210)) > 0.01, 'the last chord sounds'); assert.ok(Math.max(...l.slice(-3)) < 0.01, 'it ends in silence');
});
if (!only || only === 'stop') await step('a broken recording is replaced, and loudness is measured', async () => {
  const r = await page.evaluate(async () => {
    const code = 'note("<b5 d6 e5>").s("gm_vibraphone").gain(.3)', t = performance.now(), loaded = await cockpit.engine.preload([code]);
    return { loaded, levels: await jam.measure({ codes: [code, code.replace('.3', '.03'), 's("nosuchsound")'], bars: 4, cps: 0.5 }), seconds: (performance.now() - t) / 1000 };
  });
  assert.deepEqual(r.loaded.failed, []); assert.ok(r.levels[0] > 0.005 && r.levels[0] > r.levels[1] * 5, JSON.stringify(r.levels)); assert.ok(!r.levels[2]); assert.ok(r.seconds < 20);
});
if (!only || only === 'stop') await step('the built-in voice', async () => {
  const r = await page.evaluate(async () => { try { await cockpit.narrator.prepare(['Good evening.'], { engine: 'system' }); return { ok: true, names: await jam.voices({ engine: 'system' }) }; } catch (e) { return { error: e.message }; } });
  if (process.platform !== 'linux') assert.ok(r.ok && r.names.length, r.error); else assert.ok(r.ok || /espeak-ng/.test(r.error), r.error);
  return r.ok ? r.names.slice(0, 3).join(', ') : r.error;
});
if (!only || only === 'radio') await step('radio: a model writes the next song while this one plays', async () => {
  let n = 0; const asked = [];
  const model = createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
    if (q.url.endsWith('/models')) return r.end('{"data":[{"id":"fake"}]}');
    asked.push(JSON.parse(b).messages.at(-1).content); n++;
    const text = tune.replace('Test tune', `Song ${n}`).replace('s("hh*8")', n === 1 && asked.length === 1 ? 's("nosuchsound*8")' : 's("hh*8")');
    for (let i = 0; i < text.length; i += 200) r.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 200) } }] })}\n\n`);
    r.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  }); }).listen(0, '127.0.0.1');
  await new Promise((r) => model.once('listening', r));
  try {
    const r = await page.evaluate(async ([text, url]) => {
      const c = cockpit, { id } = await jam.saveConnection({ type: 'openai', name: 'fake', url });
      c.S.model = { connection: id, model: 'fake' }; c.S.voice.engine = 'off'; c.S.record.auto = false; c.S.options.minutes = 1; c.load(text);
      document.querySelector('#log').replaceChildren(); const titles = []; c.performer.addEventListener('section', (e) => { if (!e.detail.index) titles.push(c.song.title); });
      c.radio().catch(() => {});
      for (let i = 0; i < 400 && titles.length < 2; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 1500));
      const playing = c.engine.playing; c.stopAll(); await new Promise((r) => setTimeout(r, 500));
      return { log: document.querySelector('#log').innerText, titles, playing, stopped: !c.engine.playing, off: document.querySelector('#radio').ariaPressed, songs: (await jam.songs()).filter((s) => !s.builtin).length };
    }, [tune, `http://127.0.0.1:${model.address().port}/v1`]);
    assert.equal(r.titles[0], 'Test tune'); assert.match(r.titles[1], /^Song \d$/, r.log); assert.ok(r.playing && r.stopped); assert.equal(r.off, 'false'); assert.ok(r.songs >= 1);
    assert.match(asked[0], /Already played: Test tune/); assert.match(asked[1], /unknown sound: tr909_nosuchsound/);
  } finally { model.close(); model.closeAllConnections(); }
});
if (!only || only === 'agent') await step('songs: save, rename, copy, add, remove, bring back', async () => {
  const has = (t) => page.locator('dialog .item', { has: page.locator('span', { hasText: t }) }), click = (name, at = page.locator('dialog')) => at.getByRole('button', { name, exact: true }).click(), says = (t) => page.locator('dialog .good', { hasText: t }).waitFor({ timeout: 5000 });
  await page.evaluate((text) => cockpit.load(text), tune); await page.click('#library');
  await click('Save to your songs'); await says('"Test tune" is saved'); await has('Test tune').waitFor();
  await click('Rename', has('Test tune')); await page.getByLabel('New name').fill('My tune'); await page.keyboard.press('Enter'); await has('My tune').waitFor();
  assert.equal(await page.evaluate(() => cockpit.song.title), 'My tune'); assert.equal(await has('Test tune').count(), 0);
  await click('Save a copy'); await says('My tune (copy)');
  await click('Add from text'); await page.locator('dialog textarea').fill(tune.replace('Test tune', 'Pasted')); await click('Check and save'); await page.waitForFunction(() => cockpit.song.title === 'Pasted' && !document.querySelector('dialog').open);
  await page.click('#library'); assert.match(await has('Pasted').innerText(), /open now/);
  assert.equal(await page.getByRole('button', { name: 'Shorten long parts' }).count(), 0); await click('Open', has('Second Sunrise')); await page.click('#library'); await click('Shorten long parts'); await says('No part is longer'); assert.equal(await page.evaluate(() => Math.max(...cockpit.song.sections.map((x) => x.bars))), 8);
  await click('Remove', has('Neon Rain')); await says('is removed'); assert.equal(await has('Neon Rain').count(), 0);
  assert.ok(!(await page.evaluate(() => cockpit.control('songs'))).value.includes('Neon Rain'));
  await click('Bring back 1 removed example'); await has('Neon Rain').waitFor();
  const own = await page.evaluate(async () => (await jam.songs()).filter((x) => !x.builtin).map((x) => x.title).sort());
  assert.deepEqual(own, ['My tune', 'My tune (copy)', 'Pasted', 'Second Sunrise (short parts)']);
  await page.screenshot({ path: process.env.JAM_SHOT || `${(await page.evaluate(() => jam.info())).folder}/songs.png` });
  await click('Close');
});
if (!only || only === 'agent') await step('jump back from the last part', async () => {
  const r = await page.evaluate(async (text) => {
    const c = cockpit, seen = []; c.S.voice.engine = 'off'; c.S.record.auto = false; c.load(text);
    const last = c.song.sections.length - 1, on = (e) => { seen.push(e.detail.index); if (seen.length === 1) setTimeout(() => c.performer.jump(0), 300); if (seen.length === 2) setTimeout(() => c.performer.jump(last), 300); };
    c.performer.addEventListener('section', on);
    const rep = await c.perform(last); c.performer.removeEventListener('section', on);
    return { seen, last, ending: !!rep?.ending };
  }, tune);
  assert.deepEqual(r.seen, [r.last, 0, r.last]); assert.ok(r.ending);
});
if (!only || only === 'agent') await step('an agent can work the app, others cannot', async () => {
  const { url: at, file } = await page.evaluate(async () => { cockpit.S.voice.engine = 'off'; cockpit.S.record.auto = false; return jam.control(true); });
  const { key } = JSON.parse(readFileSync(file, 'utf8'));
  const call = async (method, path, body, headers = {}) => { const r = await fetch(at + path, { method, body: body && JSON.stringify(body), headers: { authorization: `Bearer ${key}`, ...headers } }); const t = await r.text(); try { return { code: r.status, ...JSON.parse(t) }; } catch { return { code: r.status, text: t }; } };
  assert.equal((await call('GET', '/state', null, { authorization: 'Bearer wrong' })).code, 401);
  assert.equal((await call('GET', '/state', null, { origin: 'https://example.com' })).code, 403);
  assert.match((await call('GET', '/', null, { authorization: '' })).text, /POST \/play/);
  assert.match((await call('GET', '/guide')).text, /\[layers\]/);
  const bad = await call('POST', '/song', { text: tune.replace('hh*8', 'nosuchsound*8') });
  assert.equal(bad.ok, false); assert.match(bad.problems.join(), /unknown sound/);
  assert.equal((await call('POST', '/song', { text: tune.replace('.gain', ';fetch("x");x.gain') })).ok, false);
  const good = await call('POST', '/song', { text: tune.replace('Test tune', "Agent's tune") });
  assert.equal(good.ok, true); assert.equal(good.song.title, "Agent's tune");
  assert.equal((await call('POST', '/write', { prompt: 'x' })).code, 409); // no model here
  const p = await call('POST', '/play', { record: 'audio', part: 3 });
  assert.equal(p.playing, "Agent's tune");
  const st = await call('GET', '/state');
  assert.ok(st.showing && st.recording && st.part >= 3, JSON.stringify(st));
  assert.equal((await call('POST', '/open', { title: 'night' })).code, 409);
  await new Promise((r) => setTimeout(r, 1500));
  await call('POST', '/stop'); await new Promise((r) => setTimeout(r, 1500));
  assert.match((await call('GET', '/state')).log.join(), /Recorded: Agent/);
  assert.equal((await call('POST', '/open', { title: 'night bus' })).title, 'Night Bus');
  await page.evaluate(() => jam.control(false));
  await assert.rejects(fetch(at)); assert.ok(!existsSync(file));
});
await step('no errors in the window', async () => { assert.deepEqual(errors.filter((e) => !/not found! Is it loaded/.test(e)), []); });
await app.close();
speech.close();
