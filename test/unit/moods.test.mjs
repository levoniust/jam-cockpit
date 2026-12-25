import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { forget, keepIn, speak } from '../../src/main/voice.mjs';
import { EMOTIONS, MOODS, moodOf, readLine, STYLE_MOOD, words } from '../../src/shared/moods.mjs';
import { formatSong, parseSong, songBars, songProblems, splitLong, tidySong, trimOpening } from '../../src/shared/song.mjs';
import { OPTIONS, songRequest, systemPrompt } from '../../src/shared/writer.mjs';

test('a mood is read from the line and never shown', () => {
  assert.deepEqual(readLine('[excited] Here we go!'), { mood: 'excited', words: 'Here we go!' });
  assert.deepEqual(readLine('[Warm, playful] Hi.'), { mood: 'warm', words: 'Hi.' });
  assert.deepEqual(readLine('[made up] Hi.'), { mood: '', words: 'Hi.' });
  assert.equal(words('No mood [here] at all.'), 'No mood [here] at all.');
});
test('menu before line before style', () => {
  assert.equal(moodOf('[sad] Oh.', { emotion: 'happy', tone: 'Poet' }), 'happy'); assert.equal(moodOf('[sad] Oh.', { tone: 'Poet' }), 'sad');
  assert.equal(moodOf('Oh.', { tone: 'Poet' }), 'wistful'); assert.equal(moodOf('[sad] Oh.', { emotion: 'none', tone: 'Poet' }), ''); assert.equal(moodOf('Oh.'), '');
});
test('every style has a mood that exists', () => { for (const t of OPTIONS.tone.slice(1)) assert.ok(STYLE_MOOD[t] in MOODS, t); assert.equal(EMOTIONS.length, Object.keys(MOODS).length + 2); });
test('the model is told about the voice', () => {
  const o = { minutes: 3, bpm: 120, waves: 0, narrator: 'each' };
  assert.match(songRequest('', o), /mood in brackets that fits/); assert.match(songRequest('', { ...o, emotion: 'sad' }), /sad and quiet/); assert.match(songRequest('', { ...o, emotion: 'none' }), /no moods/); assert.ok(!/Voice:/.test(songRequest('', { ...o, narrator: 'off' })));
});
test('moods stay in the song file, a mood without words goes', () => {
  const { song } = parseSong('title: x\nbpm: 120\nphrase: 4\n[layers]\na = s("bd")\n[sections]\n4 | a | [happy] Hello\n4 | a | [sad]\n[ending]\ncode = note("c3").slow(4).clip(.5)\nsay: [calm] Bye.');
  tidySong(song); assert.equal(song.sections[0].say, '[happy] Hello.'); assert.equal(song.sections[1].say, ''); assert.equal(parseSong(formatSong(song)).song.ending.say, '[calm] Bye.');
});
test('every speech server gets the mood in its own way', async () => {
  const seen = [], s = createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { seen.push(JSON.parse(b)); r.end(Buffer.alloc(200)); }); }).listen(0, '127.0.0.1');
  await new Promise((r) => s.once('listening', r));
  const c = { engine: 'server', url: `http://127.0.0.1:${s.address().port}`, voice: 'v', text: 'Hi.' };
  for (const model of ['higgs-tts-3', 'gpt-4o-mini-tts', 'kokoro']) { await speak({ ...c, model, mood: 'excited' }); await speak({ ...c, model }); }
  s.close();
  assert.deepEqual(seen.map((x) => [x.input, x.instructions, x.speed]), [['<|emotion:enthusiasm|>Hi.', undefined, undefined], ['Hi.', undefined, undefined], ['Hi.', `Speak ${MOODS.excited.how}.`, undefined], ['Hi.', undefined, undefined], ['Hi.', undefined, 1.1], ['Hi.', undefined, undefined]]);
});
test('a bare opening is shortened, a good one is left alone', () => {
  const song = (bpm, phrase, ...sections) => ({ bpm, phrase, layers: { kick: 's("bd*4")', hats: 's("hh*8")', bass: 'note("c2")', keys: 'note("c4")', pad: 'note("c3")' }, sections: sections.map(([bars, ...layers]) => ({ bars, layers })) });
  const a = song(150, 4, [16, 'kick'], [16, 'kick', 'hats'], [16, 'kick', 'hats', 'bass'], [16, 'kick', 'hats', 'bass', 'keys'], [16, 'pad']);
  assert.ok(trimOpening(a)); assert.deepEqual(a.sections.map((x) => x.bars), [4, 8, 8, 16, 16]); assert.deepEqual(a.sections[1].layers, ['kick', 'hats', 'bass']);
  const b = song(126, 8, [8, 'keys'], [8, 'kick', 'keys'], [16, 'kick', 'hats', 'bass', 'keys']); assert.ok(!trimOpening(b));
});
test('spoken lines are kept, made once, and errors are not kept', async () => {
  let n = 0, ok = false;
  const s = createServer((q, r) => { q.resume(); q.on('end', () => { n++; r.statusCode = ok ? 200 : 500; r.end(Buffer.alloc(200)); }); }).listen(0, '127.0.0.1');
  await new Promise((r) => s.once('listening', r));
  const dir = mkdtempSync(join(tmpdir(), 'jam-unit-')), c = { engine: 'server', url: `http://127.0.0.1:${s.address().port}`, model: 'x', voice: 'v', text: 'Kept.' };
  await keepIn(dir); await assert.rejects(speak(c)); ok = true;
  await Promise.all([speak(c), speak(c)]); assert.equal(n, 2); assert.equal(readdirSync(dir).length, 1);
  await forget(); assert.equal(readdirSync(dir).length, 0); await speak(c); assert.equal(n, 3); s.close();
});
test('no part is longer than 8 bars, and every half sounds different', () => {
  for (const f of ['neon-rain', 'night-bus', 'second-sunrise']) {
    const text = readFileSync(new URL(`../../songs/${f}.jam`, import.meta.url), 'utf8'), { song } = parseSong(text), bars = songBars(song), lines = song.sections.filter((x) => x.say).length;
    assert.ok(splitLong(song)); assert.ok(!splitLong(song)); assert.equal(songBars(song), bars); assert.equal(song.sections.filter((x) => x.say).length, lines); assert.deepEqual(songProblems(song), []);
    song.sections.slice(1).forEach((x, i) => assert.notDeepEqual([...x.layers].sort(), [...song.sections[i].layers].sort(), `${f} part ${i + 2}`));
    assert.ok(!/^16 \|/m.test(systemPrompt(text)));
  }
  const s = { phrase: 4, layers: {}, sections: [{ bars: 16, layers: ['kick', 'bass'], say: 'Hi.' }] }; splitLong(s); assert.deepEqual(s.sections, [{ bars: 8, layers: ['kick', 'bass'], say: 'Hi.' }]);
});
