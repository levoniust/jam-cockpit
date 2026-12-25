import neonRain from '../../songs/neon-rain.jam';
import nightBus from '../../songs/night-bus.jam';
import secondSunrise from '../../songs/second-sunrise.jam';
import { EMOTIONS, words } from '../shared/moods.mjs';
import { allLines, arrangement, evenOut, hasLongParts, layerCode, formatSong, parseSong, sectionCode, songBars, songSeconds, splitLong, tidySong, wholeSongCode } from '../shared/song.mjs';
import { checkSong, OPTIONS, systemPrompt, writeSong } from '../shared/writer.mjs';
import { Engine } from './engine.mjs';
import { Narrator } from './narrator.mjs';
import { Performer, Stopped } from './performer.mjs';
import { Recorder } from './recorder.mjs';
import { PALETTES, Visuals } from './visuals.mjs';

const jam = window.jam, $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const info = await jam.info();
const DEFAULTS = {
  options: { genre: '', mood: '', energy: '', key: '', minutes: 3, bpm: '', waves: 1, narrator: 'each', tone: '', emotion: '', creativity: 0.8, effort: '' },
  voice: { engine: 'system', url: '', model: '', voice: '', volume: 55, ducking: true }, model: null, record: { what: 'video', auto: false }, volume: 80, muted: false,
  theme: 'strudelTheme', fontSize: 16, typing: true, palette: 'Ember', split: 56, hiddenSongs: [], lastSong: null,
};
const saved = await jam.settings();
const S = { ...DEFAULTS, ...saved, options: { ...DEFAULTS.options, ...saved.options }, voice: { ...DEFAULTS.voice, ...saved.voice }, record: { ...DEFAULTS.record, ...saved.record } };
let saveTimer;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => jam.saveSettings(S), 300); };

// ---------- the log
const logBox = $('log');
function log(text, kind = '', ...extra) {
  const p = el('p', { className: kind, textContent: text });
  p.append(...extra);
  logBox.append(p);
  while (logBox.childElementCount > 300) logBox.firstChild.remove();
  logBox.scrollTop = logBox.scrollHeight;
  return p;
}
const fail = (e) => { if (e instanceof Stopped || e?.message === 'stopped') return; log(e?.message ?? String(e), 'bad'); };
const act = (fn) => async (...a) => { try { await fn(...a); } catch (e) { fail(e); } };

// ---------- sound, picture
const engine = new Engine($('editor')), { bus } = engine;
const narrator = new Narrator(bus, jam), performer = new Performer(engine), recorder = new Recorder(bus, jam), visuals = new Visuals(bus.analyser, $('spectrum'), $('waterfall'));
engine.addEventListener('error', ({ detail }) => { $('error').textContent = detail; $('error').hidden = false; });
engine.addEventListener('evaluated', () => { $('error').hidden = true; });
const applyVolume = () => {
  bus.speakers.gain.setTargetAtTime(S.muted ? 0 : (S.volume / 100) ** 2, engine.ctx.currentTime, 0.02);
  $('mute').ariaPressed = S.muted; $('mute').textContent = S.muted ? 'Muted' : 'Mute'; $('volume').value = S.volume;
};
$('volume').oninput = (e) => { S.volume = Number(e.target.value); S.muted = false; applyVolume(); save(); };
$('mute').onclick = () => { S.muted = !S.muted; applyVolume(); save(); };
const applyLook = () => { engine.setTheme(S.theme); engine.setFontSize(S.fontSize); visuals.setPalette(S.palette); document.documentElement.style.setProperty('--split', `${S.split}%`); };
applyVolume(); applyLook();
$('split').onpointerdown = (e) => { e.target.setPointerCapture(e.pointerId); e.target.onpointermove = (m) => { S.split = Math.round(Math.max(30, Math.min(80, (m.clientY / innerHeight) * 100))); applyLook(); }; e.target.onpointerup = () => { e.target.onpointermove = null; save(); }; };

// ---------- the current song
let song = null, file = null;
function setSong(s, { from = null, show = true } = {}) {
  song = s; file = from; S.lastSong = from; save();
  rehearseSoon();
  $('songTitle').textContent = s.title;
  $('songInfo').textContent = [`${s.bpm} bpm`, s.key, `${songBars(s)} bars`, clock(songSeconds(s))].filter(Boolean).join(' · ');
  $('sections').replaceChildren(...s.sections.map((x, i) => el('button', { textContent: x.bars, title: `Part ${i + 1}: ${x.layers.join(', ')}${x.say ? `\n"${words(x.say)}"` : ''}\nClick to ${'start here, or to jump here during a show'}`, style: `flex:${x.bars}`, onclick: act(() => (performer.active ? (performer.jump(i), marks()) : perform(i))) })));
  $('strips').replaceChildren(...Object.keys(s.layers).map(strip));
  if (show && !performer.active) showSection(s.sections.reduce((a, b) => (b.layers.length > a.layers.length ? b : a)).layers);
  buttons();
}
function strip(n) {
  const value = () => song.mix?.[n] ?? 1, out = el('output', { textContent: value().toFixed(2) });
  let before = value() || 1;
  const row = el('div', { className: 'strip' }), slider = el('input', { type: 'range', min: 0, max: Math.max(1.6, value() * 1.5), step: 0.02, value: value(), ariaLabel: n });
  const set = (v) => { song.mix = { ...song.mix, [n]: v }; out.textContent = v.toFixed(2); slider.value = v; row.classList.toggle('off', !v); performer.refresh(); remix(); saveMix(); };
  slider.oninput = () => set(Number(slider.value));
  row.append(el('span', { textContent: n, title: song.layers[n] }), slider, out, el('button', { textContent: 'M', title: 'Mute this layer', onclick: () => { const v = value(); if (v) before = v; set(v ? 0 : before); } }));
  row.classList.toggle('off', !value());
  return row;
}
// Outside a show the mixer works on the code in the editor, as long as you have not changed that yourself.
let shown = '', shownLayers = [], remixTimer;
function showSection(layers) { shownLayers = layers; shown = sectionCode(song, layers); engine.setCode(shown); }
function remix() {
  if (performer.active || engine.code !== shown) return;
  showSection(shownLayers);
  clearTimeout(remixTimer);
  if (engine.playing) remixTimer = setTimeout(act(() => engine.evaluate()), 120);
}
let mixTimer;
const saveMix = () => { clearTimeout(mixTimer); const s = song, f = file; mixTimer = setTimeout(act(async () => { if (f) await jam.saveSong(s.title, formatSong(s), f); }), 800); };
let now = -1, startedAt = 0, sectionBars = 1;
function marks() {
  [...$('sections').children].forEach((b, i) => { b.classList.toggle('now', i === now); b.classList.toggle('next', performer.run?.jump === i); b.style.setProperty('--done', i === now ? `${Math.max(0, Math.min(1, (engine.bar - startedAt) / sectionBars)) * 100}%` : i < now ? '100%' : '0%'); });
}
setInterval(() => {
  if (now >= 0) marks();
  $('clock').textContent = [engine.playing ? `bar ${Math.max(1, Math.floor(engine.bar) + 1)}` : '', recorder.active ? `REC ${clock(recorder.seconds)}` : ''].filter(Boolean).join(' · ');
}, 100);

// ---------- the show
let preparing = false, writing = null;
function buttons() {
  $('perform').disabled = !song || preparing || performer.active; $('radio').disabled = !song || (preparing && !onAir); $('perform').textContent = preparing ? 'Getting ready...' : performer.active ? 'Performing' : 'Perform';
  $('play').disabled = preparing || performer.active;
  $('write').disabled = !!writing; $('change').disabled = !!writing || !song; $('cancel').hidden = !writing;
  $('record').classList.toggle('on', recorder.active); $('record').textContent = recorder.active ? 'Stop rec' : 'Record'; $('recordWhat').disabled = recorder.active;
}
performer.addEventListener('say', ({ detail }) => { $('caption').textContent = words(detail); log(words(detail), 'say'); });
performer.addEventListener('section', ({ detail }) => { now = detail.index; startedAt = detail.bar; sectionBars = detail.bars; marks(); });
performer.addEventListener('ending', () => { now = song.sections.length; marks(); });

const recordOptions = (what = S.record.what) => ({ video: { what: 'video' }, audio: { what: 'audio' }, small: { what: 'audio', format: 'small' }, music: { what: 'audio', sound: 'music' } })[what];
recorder.onfail = (e) => log(`The recording stopped working (${e.message}). The music plays on. "Sound only" (WAV) works on every computer.`, 'bad');
async function startRecording(options = recordOptions()) { await recorder.start({ ...options, title: song?.title ?? 'Jam' }); buttons(); }
async function stopRecording() {
  const r = await recorder.stop();
  buttons();
  if (r) log(`Recorded: ${r.path.split(/[\\/]/).pop()} (${(r.bytes / 1e6).toFixed(1)} MB)`, 'good', el('button', { textContent: 'Show file', onclick: act(() => jam.show(r.path)) }));
  return r;
}
// The voice is made before you press Perform: for a new song before it is called ready, for an opened one in the background.
let rehearseTimer;
function rehearseSoon(ms = 1200) {
  clearTimeout(rehearseTimer);
  rehearseTimer = setTimeout(async () => {
    if (!song || preparing || performer.active || writing) return;
    try {
      await Promise.all([engine.preload([...Object.values(song.layers), song.ending.code]), S.voice.engine !== 'off' && narrator.rehearse(allLines(song), S.voice, S.options)]);
    } catch { /* Perform tries again and says what is wrong */ }
  }, ms);
}
async function perform(from = 0, recordAs) { // recordAs: undefined = as set in the window, false = no, or audio, video, music
  if (preparing || performer.active || !song) return null;
  const s = song, record = (recordAs ?? S.record.auto) && !recorder.active, what = recordOptions(recordAs || undefined);
  preparing = true; buttons();
  let recording = false, report = null;
  try {
    if (record) await recorder.prepare(what);
    engine.stop();
    await engine.ready;
    const loaded = await engine.preload([...Object.values(s.layers), s.ending.code]);
    if (loaded.failed.length) log(`${loaded.failed.length} sound(s) could not be loaded. Is there internet?`, 'bad');
    const rest = { ...s, sections: s.sections.slice(from) }, lines = allLines(rest);
    let bar = 0;
    const at = new Map(); // seconds until a line is spoken
    for (const x of [...rest.sections, { say: s.ending.say, bars: 0 }]) { if (!at.has(x.say)) at.set(x.say, (bar * 240) / s.bpm); bar += x.bars; }
    narrator.volume = S.voice.volume; narrator.ducking = S.voice.ducking;
    const speaks = S.voice.engine !== 'off' && lines.length;
    if (speaks) {
      const p = log('The narrator is getting ready...');
      try { await narrator.prepare(lines, S.voice, (i, n) => { p.textContent = `The narrator is getting ready... ${i} of ${n}`; }, S.options, lines.map((l) => at.get(l)), (e) => log(`The narrator stopped: ${e.message}.`, 'bad')); p.remove(); } catch (e) { p.remove(); if (e.message === 'stopped') throw e; throw new Error(`No show yet, because the narrator failed: ${e.message}. Change it in Settings, or switch it off there.`); }
    }
    preparing = false;
    if (record) { await startRecording(what); recording = true; }
    const run = performer.perform(s, { voice: speaks ? narrator : null, visible: S.typing, from });
    buttons();
    report = await run;
    if (report.slipped.length) log(`${report.slipped.length} change(s) came one phrase later than planned.`);
  } finally {
    preparing = false; now = -1; marks(); $('caption').textContent = '';
    if (!report) narrator.stop();
    if (recording && recorder.active) await stopRecording().catch(fail);
    recorder.active || recorder.release();
    buttons();
    rehearseSoon();
  }
  return report;
}
const stopAll = () => { radioOff(); performer.stop(); narrator.stop(); buttons(); };
$('perform').onclick = act(() => perform());
$('play').onclick = act(() => engine.start());
$('stop').onclick = stopAll;
$('record').onclick = act(async () => { if (recorder.active) return void (await stopRecording()); await recorder.prepare(recordOptions()); await engine.ctx.resume(); await startRecording(); });
$('recordWhat').value = S.record.what; $('recordWhat').onchange = (e) => { S.record.what = e.target.value; save(); };
$('autoRecord').checked = S.record.auto; $('autoRecord').onchange = (e) => { S.record.auto = e.target.checked; save(); };

// ---------- options
const LISTS = {
  ...Object.fromEntries(['genre', 'mood', 'energy', 'key', 'tone'].map((k) => [k, OPTIONS[k].map((v) => [v, v || 'Surprise me'])])),
  minutes: [1, 2, 3, 4, 5, 7, 10].map((n) => [n, `${n} minute${n > 1 ? 's' : ''}`]), waves: [[0, 'None'], [1, 'One'], [2, 'Two'], [3, 'Three'], [4, 'Four']], narrator: Object.entries(OPTIONS.narrator), emotion: EMOTIONS,
  creativity: [[0.4, 'Careful'], [0.8, 'Normal'], [1.1, 'Wild']], effort: [['', 'Model decides'], ['low', 'Short'], ['medium', 'Medium'], ['high', 'Long']],
};
const summary = () => { const o = S.options; $('optionSummary').textContent = [o.genre, o.mood, o.energy, o.key, `${o.minutes} min`, o.bpm && `${o.bpm} bpm`].filter(Boolean).join(', '); };
for (const input of document.querySelectorAll('[data-o]')) {
  const k = input.dataset.o;
  if (LISTS[k]) input.append(...LISTS[k].map(([v, t]) => new Option(t, v)));
  input.value = S.options[k];
  input.onchange = () => { S.options[k] = ['minutes', 'waves', 'creativity'].includes(k) ? Number(input.value) : k === 'bpm' ? (input.value ? Math.max(40, Math.min(200, Number(input.value))) : '') : input.value; summary(); save(); if (k === 'tone' || k === 'emotion') rehearseSoon(); };
}
summary();

// ---------- models
const models = new Map(); // connection id -> {name, list, error}
async function loadModels(only) {
  const list = await jam.connections();
  for (const id of models.keys()) if (!list.some((c) => c.id === id)) models.delete(id);
  drawModels(list);
  await Promise.all(list.filter((c) => !only || c.id === only).map(async (c) => {
    try { models.set(c.id, { list: await jam.models(c.id) }); } catch (e) { models.set(c.id, { list: [], error: e.message }); }
    drawModels(list);
  }));
  if (!S.model) { const first = list.find((c) => models.get(c.id)?.list.length); if (first) { S.model = { connection: first.id, model: models.get(first.id).list[0].id }; save(); drawModels(list); } }
}
function drawModels(list) {
  const chosen = S.model && JSON.stringify([S.model.connection, S.model.model]), seen = new Set();
  $('model').replaceChildren(...list.map((c) => {
    const m = models.get(c.id), g = el('optgroup', { label: `${c.name}${m?.error ? ' (not reachable)' : !m ? ' (loading)' : ''}` });
    for (const x of m?.list ?? []) { const v = JSON.stringify([c.id, x.id]); seen.add(v); g.append(new Option(x.label + (x.note ? ` (${x.note})` : ''), v)); }
    if (chosen && S.model.connection === c.id && !seen.has(chosen)) { g.append(new Option(S.model.model.split('/').pop(), chosen)); seen.add(chosen); }
    return g;
  }));
  if (!list.length) $('model').append(new Option('No model yet', ''));
  if (chosen && seen.has(chosen)) $('model').value = chosen;
}
$('model').onchange = (e) => { if (e.target.value) { const [connection, model] = JSON.parse(e.target.value); S.model = { connection, model }; save(); } };

// ---------- writing
async function compose({ change = false, prompt = $('prompt').value, quiet = false, options = S.options } = {}) {
  if (writing) throw new Error('A song is being written already.');
  if (!S.model) { connectionsDialog(); throw new Error('Choose a model first. Your songs and the examples play without one.'); }
  if (change && !prompt.trim()) throw new Error('Type what should change, for example: "more bass, and a longer quiet part".');
  const job = { cancel: () => {} }, { connection, model } = S.model;
  writing = job; buttons(); $('options').open = false;
  const p = log(change ? 'Changing the song...' : 'Writing a song...'), live = el('pre'), since = Date.now();
  logBox.append(live);
  let words = 0, thinking = false;
  const tick = setInterval(() => { p.textContent = `${change ? 'Changing the song' : 'Writing a song'}... ${clock((Date.now() - since) / 1000)}${thinking ? ', thinking' : ''}`; }, 500);
  const ask = async (request, onEvent) => {
    let text = '';
    live.textContent = '';
    if (job.stopped) throw new Error('stopped');
    const chat = jam.chat({ connection, model, creativity: options.creativity, ...request, effort: request.effort || undefined }, (e) => {
      thinking = !!e.thinking;
      if (e.text) { text += e.text; words++; live.textContent = text.slice(-1500); logBox.scrollTop = logBox.scrollHeight; }
      onEvent(e);
    });
    job.cancel = () => { job.stopped = true; chat.cancel(); };
    return await chat.done;
  };
  try {
    await engine.ready;
    const r = await writeSong({ ask, inspect: (c, n) => engine.inspect(c, n), sounds: engine.sounds.filter((n) => !n.startsWith('_')), example: [nightBus, secondSunrise, neonRain][Math.floor(Math.random() * 3)], prompt, options, current: change ? song : null, log: (t) => { if (!quiet) log(t); } });
    if (job.stopped) throw new Error('stopped');
    if (!quiet) log('Listening to each layer...');
    const lines = S.voice.engine === 'off' ? [] : allLines(r.song), q = lines.length && !quiet ? log('Recording the narrator...') : null, voiceJob = {};
    const voiced = lines.length ? narrator.rehearse(lines, S.voice, S.options, (i, n) => { if (q) q.textContent = `Recording the narrator... ${i} of ${n}`; }, voiceJob).catch((e) => { log(`The narrator is not ready: ${e.message}. The song is saved.`, 'bad'); }) : null;
    try {
      const levels = await jam.measure({ codes: Object.keys(r.song.layers).map((n) => layerCode(r.song, n)), bars: 8, cps: r.song.bpm / 240 }), changed = evenOut(r.song, levels);
      if (changed.length && !quiet) log(`Loudness corrected: ${changed.join(', ')}.`);
    } catch (e) { if (!quiet) log(`The loudness was not checked (${e.message}).`); }
    if (job.stopped) { voiceJob.off = true; throw new Error('stopped'); }
    const name = await jam.saveSong(r.song.title, formatSong(r.song));
    job.cancel = () => { voiceJob.off = true; }; // the song is finished: this only skips the wait for the voice
    p.textContent = 'The song is written.'; clearInterval(tick);
    await voiced;
    if (r.dropped.length) log(`Left out, because it could not be repaired: ${r.dropped.join(', ')}.`);
    return { song: r.song, file: name };
  } catch (e) { if (job.stopped) { log('Cancelled.'); throw new Error('stopped'); } throw e; } finally {
    clearInterval(tick); live.remove(); p.textContent = `Finished after ${clock((Date.now() - since) / 1000)}.`;
    writing = null; buttons();
  }
}
const ready = ({ song: s, file: f }) => {
  const play = el('button', { textContent: 'Perform', onclick: act(async () => { if (performer.active) stopAll(); while (performer.active) await new Promise((r) => setTimeout(r, 50)); setSong(s, { from: f }); await perform(); }) });
  log(`"${s.title}" is ready: ${s.bpm} bpm, ${clock(songSeconds(s))}. It is saved under Songs.`, 'good', play);
  if (!performer.active) setSong(s, { from: f });
};
$('write').onclick = act(async () => ready(await compose()));
$('change').onclick = act(async () => ready(await compose({ change: true })));
$('cancel').onclick = () => writing?.cancel();
$('prompt').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !writing) $('write').click(); };

// ---------- radio: song after song, the next one is written while this one plays
let onAir = null;
function radioOff() { if (!onAir) return; if (onAir.writing) writing?.cancel(); onAir = null; $('radio').ariaPressed = false; }
async function fromLibrary(played) {
  const all = (await songList()).filter((x) => x.title !== song?.title), fresh = all.filter((x) => !played.includes(x.title)), pool = fresh.length ? fresh : all;
  if (!pool.length) return { song, file };
  const x = pool[Math.floor(Math.random() * pool.length)], s = parseSong(await jam.loadSong(x.file, x.builtin)).song;
  return { song: s, file: x.builtin ? null : x.file };
}
async function radio() {
  const me = (onAir = { played: [], writing: false });
  $('radio').ariaPressed = true;
  log(S.model ? 'Radio on. The next song is written while this one plays.' : 'Radio on. It plays your songs. Connect a model to get new ones.');
  const next = async () => {
    if (!S.model || writing) return fromLibrary(me.played);
    me.writing = true;
    const wish = $('prompt').value.trim(), before = me.played.slice(-8).join(', ');
    try { return await compose({ quiet: true, prompt: `${wish || 'Surprise me.'}${before ? `\nThis is a radio show. Already played: ${before}. Make this one clearly different: another groove, key and set of sounds.` : ''}` }); } catch (e) {
      if (e.message !== 'stopped') log(`No new song this time (${e.message}). Playing one from the library.`, 'bad');
      return fromLibrary(me.played);
    } finally { me.writing = false; }
  };
  try {
    let current = performer.active ? null : { song, file };
    while (onAir === me) {
      me.played.push(current?.song.title ?? song.title);
      const coming = next();
      coming.catch(() => {});
      if (current) { setSong(current.song, { from: current.file }); if (!(await perform())) break; } else while (performer.active && onAir === me) await new Promise((r) => setTimeout(r, 200));
      if (onAir !== me) break;
      if (me.writing) log('Waiting for the next song to be finished...');
      current = await coming;
    }
  } finally { if (onAir === me) radioOff(); }
}
$('radio').onclick = act(() => (onAir ? radioOff() : radio()));

// ---------- dialogs
const dialog = $('dialog');
function openDialog(title, ...body) { dialog.querySelector('h2').textContent = title; dialog.querySelector('.body').replaceChildren(...body); if (!dialog.open) dialog.showModal(); }
const field = (label, input) => el('label', { className: 'field' }, label, input);
const select = (items, value, onchange) => { const s = el('select'); s.append(...items.map((i) => (Array.isArray(i) ? new Option(i[1], i[0]) : new Option(i, i)))); s.value = value; s.onchange = () => onchange(s.value); return s; };
const text = (value, onchange, props = {}) => el('input', { value: value ?? '', ...props, onchange: (e) => onchange(e.target.value) });
const check = (label, value, onchange) => el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: value, onchange: (e) => onchange(e.target.checked) }), label);
const button = (label, fn, className = '') => { const b = el('button', { textContent: label, className }); b.onclick = async () => { b.disabled = true; try { await fn(b); } catch (e) { note(b, e.message); } finally { b.disabled = false; } }; return b; };
function note(near, message, kind = 'bad') { near.parentElement.querySelector(':scope > .note')?.remove(); near.parentElement.append(el('small', { className: `note ${kind}`, textContent: message })); }

async function connectionsDialog() {
  const list = await jam.connections(), box = el('div');
  for (const c of list) {
    const p = info.providers.find((x) => x.type === c.type), m = models.get(c.id);
    const row = el('div', { className: 'item' }, el('span', {}, c.name, el('small', { textContent: m?.error ?? `${p?.label ?? c.type}: ${m?.list.length ?? 0} model(s)`, className: m?.error ? 'bad' : '' })));
    row.append(button('Refresh', async () => { await loadModels(c.id); connectionsDialog(); }), button('Edit', async () => connectionForm(p, c)), button('Remove', async () => { await jam.removeConnection(c.id); if (S.model?.connection === c.id) { S.model = null; save(); } await loadModels(); connectionsDialog(); }));
    box.append(row);
  }
  const found = el('div');
  openDialog('Models', el('h3', { textContent: 'Your connections' }), list.length ? box : el('p', { textContent: 'None yet. A model writes your songs. The example songs play without one.' }),
    el('h3', { textContent: 'Add one' }), el('div', { className: 'row' }, ...info.providers.map((p) => button(p.label, async () => connectionForm(p)))),
    el('h3', { textContent: 'On this computer' }), button('Look for running model servers', async () => {
      const hits = await jam.findLocal();
      found.replaceChildren(...(hits.length ? hits.map((h) => el('div', { className: 'item' }, el('span', { textContent: `${h.name} (${h.models} models)` }), button('Add', async () => { const { id } = await jam.saveConnection({ type: 'openai', name: h.name, url: h.url }); await loadModels(id); connectionsDialog(); }))) : [el('p', { textContent: 'Nothing new found.' })]));
    }), found, ...info.pluginProblems.map((t) => el('p', { className: 'bad', textContent: `Plugin ${t}` })), el('p', {}, 'Your own plugins go in the ', button('plugins folder', () => jam.openFolder('plugins'))));
}
function connectionForm(p, c = {}) {
  const v = { ...c, type: p.type }, form = el('div');
  form.append(field('Name', text(c.name, (x) => { v.name = x; }, { placeholder: p.label })));
  for (const f of p.fields) form.append(field(f.label, f.kind === 'choice' ? select(f.choices, (v[f.key] ??= f.default), (x) => { v[f.key] = x; }) : text(f.kind === 'secret' ? '' : c[f.key], (x) => { v[f.key] = x; }, { type: f.kind === 'secret' ? 'password' : 'text', placeholder: f.kind === 'secret' && c.hasSecrets?.[f.key] ? 'saved, type to replace it' : f.placeholder ?? '' })));
  const { hasSecrets: _h, ...rest } = v;
  Object.assign(v, rest); delete v.hasSecrets;
  form.append(el('div', { className: 'row' }, button('Save and test', async (b) => {
    const { id, safe } = await jam.saveConnection(v);
    v.id = id;
    await loadModels(id);
    const m = models.get(id);
    if (m.error) throw new Error(m.error);
    if (!safe) log('This computer has no safe place for keys. The key is forgotten when you close the app.');
    log(`Connected: ${m.list.length} model(s).`, 'good');
    connectionsDialog();
  }, 'primary'), button('Back', () => connectionsDialog())));
  openDialog(p.label, el('p', { textContent: p.help }), form);
}
$('connections').onclick = act(connectionsDialog);

let controlled = null;
async function startControl() { controlled = null; try { controlled = await jam.control(!!S.control); } catch (e) { S.control = false; save(); throw new Error(`Agents cannot connect: ${e.message}.`); } }
if (S.control) startControl().catch(fail);
const HEAR = { 'Late-night radio host': 'Good evening, night owls. Stay close, this next one is for you.', 'Calm storyteller': 'Once, on a quiet road, a small melody began to walk.', 'Excited DJ': 'Hands up, everybody! Here comes the bass!', 'Dry and funny': 'And now, a cowbell. Nobody asked for it, and yet here we are.', Poet: 'The night leaves its light on, and the river hums along.', 'Teacher: explains what is added': 'Listen closely. Now the bass joins, one note under every chord.' };
async function hear() {
  if (performer.active || preparing) throw new Error('Stop the show first.');
  if (S.voice.engine === 'off') throw new Error('The narrator is off. Switch it on in Settings, under Voice from.');
  const line = HEAR[S.options.tone] ?? 'Good evening. This is how I sound when the music starts.';
  await engine.ctx.resume();
  await narrator.prepare([line], S.voice, undefined, S.options);
  rehearseSoon();
  narrator.volume = S.voice.volume; narrator.say(line);
}
$('hear').onclick = act(async () => { $('hear').disabled = true; try { await hear(); } finally { $('hear').disabled = false; } });
async function settingsDialog() {
  const v = S.voice, names = el('datalist', { id: 'voiceNames' }), server = v.engine === 'server', set = (k) => (x) => { v[k] = x; save(); if (k !== 'ducking') rehearseSoon(3000); };
  const cache = await jam.cacheSize();
  const fetchNames = async () => { const l = await jam.voices(v); names.replaceChildren(...l.map((n) => new Option(n))); return l; };
  const voiceInput = text(v.voice, set('voice'), { placeholder: server ? 'name of the voice' : 'standard voice' });
  voiceInput.setAttribute('list', 'voiceNames');
  openDialog('Settings',
    el('h3', { textContent: 'Narrator' }), el('div', { className: 'two' },
      field('Voice from', select([['off', 'No voice'], ['system', 'This computer'], ['server', 'Speech server']], v.engine, (x) => { set('engine')(x); settingsDialog(); })),
      field('Loudness', el('input', { type: 'range', min: 10, max: 100, value: v.volume, oninput: (e) => { v.volume = narrator.volume = Number(e.target.value); save(); } })),
      ...(server ? [field('Address (OpenAI speech API)', text(v.url, set('url'), { placeholder: 'http://localhost:8880/v1' })), field('Model', text(v.model, set('model'), { placeholder: 'tts-1' })), field('API key (optional)', text('', (x) => jam.setSecret('voice.key', x), { type: 'password' }))] : []),
      ...(v.engine === 'off' ? [] : [field('Voice', voiceInput), names])),
    ...(v.engine === 'off' ? [] : [el('div', { className: 'row' },
      button('List voices', async (b) => { const l = await fetchNames(); note(b, l.join(', ') || 'none', 'dim'); }),
      button('Test the voice', hear),
      check('Music steps back while it speaks', v.ducking, set('ducking')))]),
    el('h3', { textContent: 'Look' }), el('div', { className: 'two' },
      field('Editor colors', select(engine.themes, S.theme, (x) => { S.theme = x; applyLook(); save(); })), field('Editor text size', el('input', { type: 'number', min: 10, max: 32, value: S.fontSize, onchange: (e) => { S.fontSize = Math.max(10, Math.min(32, Number(e.target.value))); applyLook(); save(); } })),
      field('Waterfall colors', select(PALETTES, S.palette, (x) => { S.palette = x; applyLook(); save(); })), check('Show the typing during a show', S.typing, (x) => { S.typing = x; save(); })),
    el('h3', { textContent: 'Agents' }), check('Let AI agents and other programs on this computer use the app', !!S.control, async (x) => { S.control = x; save(); await startControl().catch(fail); settingsDialog(); }),
    ...(controlled ? [el('p', { textContent: `On at ${controlled.url}. Tell your agent to read that address, and that the key is in ${controlled.file}` })] : []),
    el('h3', { textContent: 'Files' }), el('div', { className: 'item' }, el('span', {}, 'Songs and recordings', el('small', { textContent: info.folder })), button('Open', () => jam.openFolder('recordings')), button('Change', async () => { info.folder = await jam.chooseFolder(); settingsDialog(); })),
    el('div', { className: 'item' }, el('span', {}, 'Downloaded sounds and spoken lines', el('small', { textContent: `${cache.files} files, ${(cache.bytes / 1e6).toFixed(0)} MB. They also work without internet` })), button('Delete', async () => { await jam.clearCache(); settingsDialog(); })),
    el('p', {}, `Jam Cockpit ${info.version}. Free software, AGPL-3.0. Music engine: `, button('Strudel', () => jam.openLink('https://strudel.cc'))));
}
$('settings').onclick = act(settingsDialog);

const load = (textIn, from = null) => { const { song: s, problems } = parseSong(textIn); tidySong(s); const left = parseSong(formatSong(s)).problems; if (left.length) throw new Error(`This song has mistakes: ${left[0] ?? problems[0]}`); setSong(s, { from }); };
async function exportWav() {
  if (!song) return;
  const since = Date.now(), p = log(`Making a WAV of "${song.title}" (music only)...`), cancel = el('button', { textContent: 'Cancel', onclick: () => jam.exportCancel() });
  p.append(cancel);
  try {
    const bars = songBars(song) + song.ending.ring + song.ending.tail;
    const { path } = await jam.exportWav({ title: song.title, code: arrangement(song), bars, cps: song.bpm / 240 });
    log(`Saved ${path.split(/[\\/]/).pop()}, ${clock(songSeconds(song))} of music in ${clock((Date.now() - since) / 1000)}.`, 'good', el('button', { textContent: 'Show file', onclick: act(() => jam.show(path)) }));
    return path;
  } catch (e) { if (/stopped/.test(e.message)) log('Export cancelled.'); else throw e; } finally { cancel.remove(); }
}
// Examples come with the app, so removing one only hides it. Your own songs are files and go to the recycle bin.
const songList = async () => (await jam.songs()).filter((x) => !x.builtin || !S.hiddenSongs.includes(x.file));
async function addSongs(files) { // [{name, text}] -> what could not be read
  const bad = [];
  let last = null;
  for (const { name, text: t } of files) {
    const { song: s, problems: first } = parseSong(t);
    tidySong(s);
    const { problems } = parseSong(formatSong(s));
    if (problems.length) bad.push(`${name}: ${first[0] ?? problems[0]}`); else last = { song: s, file: await jam.saveSong(s.title, formatSong(s)) };
  }
  return { last, bad };
}
async function libraryDialog(message, kind = 'good') {
  const all = await jam.songs(), own = all.filter((s) => !s.builtin), examples = all.filter((s) => s.builtin && !S.hiddenSongs.includes(s.file)), hidden = all.filter((s) => s.builtin).length - examples.length, locked = performer.active || preparing;
  const row = (s) => {
    const box = el('div', { className: 'item' }), name = el('span', {}, s.title, el('small', { textContent: [s.builtin ? 'comes with the app' : new Date(s.changed).toLocaleString(), !s.builtin && s.file === file && 'open now'].filter(Boolean).join(', ') }));
    const open = button('Open', async () => { load(await jam.loadSong(s.file, s.builtin), s.builtin ? null : s.file); dialog.close(); });
    open.disabled = locked;
    if (s.builtin) { box.append(name, open, button('Remove', async () => { S.hiddenSongs = [...S.hiddenSongs, s.file]; save(); await libraryDialog(`"${s.title}" is removed. You can bring the examples back below.`); })); return box; }
    const rename = button('Rename', async () => {
      const input = el('input', { value: s.title, maxLength: 80, ariaLabel: 'New name' });
      const done = button('Save', async () => {
        const title = input.value.replace(/\s+/g, ' ').trim();
        if (!title) throw new Error('Type a name.');
        const current = s.file === file, t = current ? song : parseSong(await jam.loadSong(s.file)).song;
        if (current) clearTimeout(mixTimer);
        const renamed = { ...t, title }, f = await jam.renameSong(s.file, title, formatSong(renamed));
        if (current) setSong(renamed, { from: f });
        await libraryDialog();
      }, 'primary');
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); done.click(); } };
      box.replaceChildren(input, done, button('Cancel', () => libraryDialog()));
      input.focus(); input.select();
    });
    rename.disabled = locked;
    box.append(name, open, rename, button('Remove', async () => {
      if (file === s.file) { clearTimeout(mixTimer); file = S.lastSong = null; save(); }
      await jam.deleteSong(s.file);
      await libraryDialog(`"${s.title}" is in the recycle bin.`);
    }));
    return box;
  };
  const add = button('Add from file', async () => {
    const files = await jam.importSongs();
    if (!files.length) return;
    const { bad } = await addSongs(files), good = files.length - bad.length;
    await libraryDialog([good && `Added ${good} song${good > 1 ? 's' : ''}.`, bad.length && `Not added: ${bad.join('. ')}`].filter(Boolean).join(' '), bad.length ? 'bad' : 'good');
  });
  openDialog('Songs',
    ...(message ? [el('p', { className: kind, textContent: message })] : []),
    ...(locked ? [el('p', { textContent: 'Stop the show to open or rename a song.' })] : []),
    ...(song ? [el('h3', { textContent: `Open now: ${song.title}` }), el('p', { textContent: file ? 'Saved. Mixer changes are saved too.' : 'Not in your songs yet. Save it to keep your mixer changes.' }), el('div', { className: 'row' },
      button(file ? 'Save a copy' : 'Save to your songs', async () => {
        const copy = file ? { ...song, title: `${song.title} (copy)` } : song, f = await jam.saveSong(copy.title, formatSong(copy));
        if (!file) { file = S.lastSong = f; save(); }
        await libraryDialog(`"${copy.title}" is saved.`);
      }, file ? '' : 'primary'), button('Edit as text', async () => songText()), hasLongParts(song) && !locked ? button('Shorten long parts', async () => {
        const copy = { ...structuredClone(song), title: `${song.title} (short parts)` };
        splitLong(copy);
        setSong(copy, { from: await jam.saveSong(copy.title, formatSong(copy)) });
        await libraryDialog(`"${copy.title}" is saved and open. No part is longer than 8 bars.`);
      }) : '', button('Quick WAV', async () => { dialog.close(); await exportWav().catch(fail); }), button('Export as Strudel code', async (b) => note(b, `Saved: ${await jam.exportCode(song.title, wholeSongCode(song))}`, 'good')))] : []),
    el('h3', { textContent: `Your songs (${own.length})` }), el('p', { textContent: 'Every song a model writes is saved here by itself.' }),
    el('div', { className: 'row' }, add, button('Add from text', async () => songText('')), button('Open folder', () => jam.openFolder('songs'))),
    ...own.map(row),
    el('h3', { textContent: 'Examples' }), ...examples.map(row),
    ...(hidden ? [el('div', { className: 'row' }, button(`Bring back ${hidden} removed example${hidden > 1 ? 's' : ''}`, async () => { S.hiddenSongs = []; save(); await libraryDialog(); }))] : []));
}
$('library').onclick = act(() => libraryDialog());
function songText(blank) { // without an argument: the open song
  const fresh = blank !== undefined, area = el('textarea', { value: fresh ? blank : formatSong(song), spellcheck: false, placeholder: 'Paste a song here. It starts with "title: ..."' });
  openDialog(fresh ? 'Add a song' : song.title, area, el('div', { className: 'row' }, button('Check and save', async () => {
    const { song: s, problems } = parseSong(area.value);
    if (problems.length) throw new Error(problems.slice(0, 4).join('. '));
    for (const [n, c] of [...Object.entries(s.layers), ['ending', s.ending.code]]) { const r = await engine.inspect(c, 16); if (!r.ok) throw new Error(`${n}: ${r.error}`); }
    if (performer.active) throw new Error('Stop the show first.');
    clearTimeout(mixTimer);
    const f = await jam.saveSong(s.title, formatSong(s), (!fresh && file) || undefined);
    setSong(s, { from: f }); dialog.close();
  }, 'primary'), button('Back', () => libraryDialog())));
}

addEventListener('keydown', (e) => { if (e.key === 'F11') { e.preventDefault(); jam.fullscreen(); } if (e.key === 'Escape' && !dialog.open && performer.active) stopAll(); });

// ---------- start
if (info.muted) log('Started with the sound off (test mode). Recordings still have sound.');
// The song you had open last, or else an example you did not remove.
try { if (S.lastSong) load(await jam.loadSong(S.lastSong), S.lastSong); } catch { S.lastSong = null; }
if (!song) { const all = await songList(), x = all.find((y) => y.file === 'night-bus.jam') ?? all.find((y) => y.builtin); if (x) load(await jam.loadSong(x.file, true)); }
log(song ? `Press Perform for "${song.title}", or describe your own song.` : 'Describe a song to start.');
engine.ready.then((missing) => { if (missing.length) log(`Some sounds could not be loaded (${missing.join(', ')}). Is there internet? They are kept after the first time.`, 'bad'); }).catch(fail);
loadModels().catch(fail);
if (!saved.voice) jam.voices({ engine: 'system' }).then((l) => { if (!l.length) throw new Error('none'); }).catch(() => { S.voice.engine = 'off'; log('This computer has no built-in voice, so the narrator is off. You can connect a speech server in Settings.'); });
buttons();
// For the automatic tests (test/app.mjs); the window's own code never uses it.
// ---------- control by another program (see src/main/control.mjs)
const lastLines = () => [...logBox.children].slice(-8).map((x) => x.innerText.trim()).filter(Boolean);
const about = (s) => s && { title: s.title, bpm: s.bpm, key: s.key, seconds: Math.round(songSeconds(s)), layers: Object.keys(s.layers), parts: s.sections.map((x) => ({ bars: x.bars, layers: x.layers, say: x.say })) };
const free = () => { if (performer.active || preparing) throw new Error('a show is playing: POST /stop first'); };
const quietly = (p) => { p.catch((e) => { if (e.message !== 'stopped' && !(e instanceof Stopped)) fail(e); }); };
const need = (x, name) => { if (typeof x !== 'string' || !x.trim()) throw new Error(`"${name}" is missing`); return x; };
const commands = {
  guide: () => systemPrompt(nightBus),
  state: () => ({ open: about(song), showing: performer.active, preparing, part: now >= 0 ? now + 1 : null, writing: !!writing, radio: !!onAir, recording: !!recorder.active, muted: S.muted || info.muted, model: S.model?.model ?? null, voice: S.voice.engine, log: lastLines() }),
  songs: async () => (await songList()).map((x) => x.title),
  song: () => (song ? formatSong(song) : ''),
  async putSong({ text }) {
    free();
    const { song: s, problems } = parseSong(need(text, 'text'));
    if (!problems.length) { tidySong(s); problems.push(...(await checkSong(s, (c, n) => engine.inspect(c, n), engine.sounds)).problems); }
    if (problems.length) return { ok: false, problems };
    free();
    setSong(s, { from: await jam.saveSong(s.title, formatSong(s)) });
    log(`An agent sent the song "${s.title}".`);
    return { ok: true, song: about(s) };
  },
  async open({ title }) {
    free();
    const want = need(title, 'title').toLowerCase(), all = await songList(), x = all.find((y) => y.title.toLowerCase() === want) ?? all.find((y) => y.title.toLowerCase().includes(want));
    if (!x) throw new Error('no such song: GET /songs');
    load(await jam.loadSong(x.file, x.builtin), x.builtin ? null : x.file);
    return about(song);
  },
  async write({ prompt, minutes }, change = false) {
    log(`An agent asks: ${need(prompt, 'prompt').slice(0, 300)}`);
    const r = await compose({ change, prompt, options: { ...S.options, ...(minutes ? { minutes: Math.max(1, Math.min(10, Number(minutes) || 3)) } : {}) } });
    ready(r);
    return { ...about(r.song), opened: song === r.song };
  },
  change: (a) => commands.write(a, true),
  async play({ record, part = 1 }) {
    free();
    if (record != null && !['audio', 'video', 'music'].includes(record)) throw new Error('"record" must be audio, video or music');
    const from = Math.max(0, Math.min(song.sections.length - 1, Math.round(Number(part) || 1) - 1));
    let ended = false, failed = null;
    const p = perform(from, record === undefined ? undefined : record ?? false).catch((e) => { failed = e; throw e; }).finally(() => { ended = true; });
    quietly(p);
    while (!ended && !(performer.active && now >= 0)) await new Promise((r) => setTimeout(r, 100));
    if (failed) throw failed;
    return { playing: about(song).title, seconds: about(song).seconds };
  },
  stop: () => { stopAll(); return { stopped: true }; },
  radio({ on = true, prompt }) { if (prompt) $('prompt').value = String(prompt); if (!on) radioOff(); else if (!onAir) quietly(radio()); return { radio: !!onAir }; },
  export: async () => ({ file: await exportWav() }),
};
const control = async (what, args) => { try { return { value: await commands[what](args) }; } catch (e) { return { error: String(e?.message ?? e) }; } };

window.cockpit = { control, evenOut, layerCode, exportWav, radio, radioOff, setSong, engine, narrator, performer, recorder, visuals, S, perform, compose, load, stopAll, get song() { return song; } };
