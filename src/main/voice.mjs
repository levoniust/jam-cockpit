// The narrator. Every line becomes a WAV file, so the voice goes through the same mix and recording as the music.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { MOODS } from '../shared/moods.mjs';

const exec = promisify(execFile);
const base = (url) => { const u = String(url ?? '').trim().replace(/\/+$/, '').replace(/\/audio(\/(speech|voices))?$/, ''); return /\/v\d+$/.test(u) ? u : `${u}/v1`; };
const auth = (key) => (key ? { authorization: `Bearer ${key}` } : {});
const powershell = (script, env = {}) => exec('powershell', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; ${script}`], { env: { ...process.env, ...env }, windowsHide: true, timeout: 60000 });
const lines = (r) => r.stdout.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const missing = (e) => { throw e.code === 'ENOENT' ? new Error('no built-in voice found. Install espeak-ng, or use a speech server') : e; };

const system = {
  async voices() {
    if (process.platform === 'win32') return lines(await powershell('$s.GetInstalledVoices() | %{ $_.VoiceInfo.Name }'));
    if (process.platform === 'darwin') return lines(await exec('say', ['-v', '?'])).map((l) => l.split(/\s{2,}/)[0]);
    return lines(await exec('espeak-ng', ['--voices=en']).catch(missing)).slice(1).map((l) => l.split(/\s+/)[1]);
  },
  // Text and names travel as data (environment, a file), never as part of a command.
  async speak({ voice, text, mood }) {
    const { rate = 1, pitch = 1 } = MOODS[mood] ?? {}, percent = (x) => `${x >= 1 ? '+' : ''}${Math.round((x - 1) * 100)}%`;
    const dir = await mkdtemp(join(tmpdir(), 'jam-voice-')), out = join(dir, 'line.wav'), txt = join(dir, 'line.txt');
    try {
      await writeFile(txt, text);
      if (process.platform === 'win32') await powershell('if($env:JAM_VOICE){$s.SelectVoice($env:JAM_VOICE)}; $s.SetOutputToWaveFile($env:JAM_OUT); $t=[IO.File]::ReadAllText($env:JAM_TEXT); if($env:JAM_RATE){$x=[Security.SecurityElement]::Escape($t); $l=$s.Voice.Culture.Name; $s.SpeakSsml("<speak version=`"1.0`" xmlns=`"http://www.w3.org/2001/10/synthesis`" xml:lang=`"$l`"><prosody rate=`"$env:JAM_RATE`" pitch=`"$env:JAM_PITCH`">$x</prosody></speak>")} else {$s.Speak($t)}; $s.Dispose()', { JAM_RATE: mood ? percent(rate) : '', JAM_PITCH: percent(pitch), JAM_VOICE: voice ?? '', JAM_OUT: out, JAM_TEXT: txt });
      else if (process.platform === 'darwin') await exec('say', [...(voice ? ['-v', voice] : []), '-o', out, '--data-format=LEI16@22050', ...(mood ? ['-r', String(Math.round(175 * rate))] : []), '-f', txt]);
      else await exec('espeak-ng', [...(voice ? ['-v', voice] : []), '-s', String(Math.round(150 * rate)), '-p', String(Math.round(50 * pitch ** 3)), '-w', out, '-f', txt]).catch(missing);
      return await readFile(out);
    } finally { await rm(dir, { recursive: true, force: true }); }
  },
};

const server = {
  async voices({ url, key }) {
    const res = await fetch(`${base(url)}/audio/voices`, { headers: auth(key), signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`the speech server has no list of voices (HTTP ${res.status}). Type the name yourself`);
    const j = await res.json();
    return (Array.isArray(j) ? j : j.voices ?? j.data ?? []).map((v) => (typeof v === 'string' ? v : v.id ?? v.name ?? v.voice)).filter(Boolean);
  },
  async speak({ url, key, model, voice, text, mood }) {
    const m = MOODS[mood], higgs = /higgs/i.test(model ?? ''), told = /gpt/i.test(model ?? '');
    const feeling = !m || higgs ? {} : told ? { instructions: `Speak ${m.how}.` } : { speed: m.rate };
    let res;
    try {
      res = await fetch(`${base(url)}/audio/speech`, { method: 'POST', headers: { 'content-type': 'application/json', ...auth(key) }, body: JSON.stringify({ model: model || 'tts-1', voice: voice || 'alloy', input: m && higgs ? m.tags + text : text, response_format: 'wav', ...feeling }), signal: AbortSignal.timeout(90000) });
    } catch (e) { throw new Error(`the speech server does not answer (${e.cause?.code ?? e.message})`); }
    if (!res.ok) throw new Error(`the speech server said HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return Buffer.from(await res.arrayBuffer());
  },
};

const engines = { system, server }, cache = new Map();
const pick = (c) => { const e = engines[c.engine]; if (!e) throw new Error(`unknown voice engine ${c.engine}`); return e; };
export const voices = (c) => pick(c).voices(c);

// Spoken lines are kept on disk, so a song you had before starts at once. The oldest go when there are too many.
let dir = null;
const MANY = 1500;
export async function keepIn(folder) {
  dir = folder;
  await mkdir(dir, { recursive: true });
  const files = (await readdir(dir)).filter((f) => f.endsWith('.wav'));
  if (files.length <= MANY) return;
  const aged = await Promise.all(files.map(async (f) => [(await stat(join(dir, f))).mtimeMs, f]));
  await Promise.all(aged.sort((a, b) => a[0] - b[0]).slice(0, files.length - MANY).map(([, f]) => rm(join(dir, f), { force: true })));
}
export async function forget() { cache.clear(); if (dir) await Promise.all((await readdir(dir)).filter((f) => f.endsWith('.wav')).map((f) => rm(join(dir, f), { force: true }))); }

async function make(c, id) {
  const file = dir && join(dir, `${createHash('sha256').update(id).digest('hex').slice(0, 40)}.wav`);
  if (file) { const old = await readFile(file).catch(() => null); if (old?.length >= 100) return old; }
  const wav = await pick(c).speak(c);
  if (wav.length < 100) throw new Error('the voice returned no sound');
  if (file) await writeFile(`${file}.part`, wav).then(() => rename(`${file}.part`, file)).catch(() => {}); // a full disk is no reason to be silent
  return wav;
}
export function speak(c) {
  const id = JSON.stringify([c.engine, c.url, c.model, c.voice, c.text, c.mood ?? '']);
  if (!cache.has(id)) {
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    const wav = make(c, id);
    cache.set(id, wav);
    wav.catch(() => { if (cache.get(id) === wav) cache.delete(id); });
  }
  return cache.get(id);
}
