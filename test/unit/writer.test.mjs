import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseSong } from '../../src/shared/song.mjs';
import { overlay, similar, songRequest, systemPrompt, writeSong } from '../../src/shared/writer.mjs';

const example = readFileSync(new URL('../fixture.jam', import.meta.url), 'utf8'), options = { minutes: 0.4, narrator: 'each', waves: 0, effort: '' };
const model = (...answers) => { const seen = []; const ask = async (r) => { seen.push(structuredClone(r)); const a = answers[Math.min(seen.length, answers.length) - 1]; return typeof a === 'string' ? { text: a, stop: 'end' } : a; }; return { ask, seen }; };
const inspect = async (code) => (code.includes('nope') ? { ok: false, error: 'unknown sound: nope', missing: ['nope'] } : { ok: true });
const write = (m, extra = {}) => writeSong({ ask: m.ask, inspect, sounds: ['piano', 'sawtooth'], example, prompt: 'x', options, ...extra });

test('a good song needs one question', async () => { const m = model(example), r = await write(m); assert.equal(m.seen.length, 1); assert.equal(r.song.title, 'Test tune'); });
test('a mistake goes back, and only the corrected line comes in', async () => {
  const m = model(example.replace('gm_epiano1', 'nope'), '[layers]\nkeys = note("c4").s("piano")'), r = await write(m);
  assert.equal(m.seen.length, 2); assert.match(m.seen[1].messages.at(-1).content, /layer keys: unknown sound: nope/);
  assert.equal(r.song.layers.keys, 'note("c4").s("piano")'); assert.equal(Object.keys(r.song.layers).length, 4); assert.equal(r.song.sections.length, 4);
});
test('a layer that stays broken is left out', async () => { const m = model(example.replace('gm_epiano1', 'nope')), r = await write(m); assert.deepEqual(r.dropped, ['keys']); assert.ok(!r.song.sections.some((s) => s.layers.includes('keys'))); });
test('nonsense gives a clear error', async () => { await assert.rejects(write(model('I am sorry, I cannot sing.')), /still has mistakes/); await assert.rejects(write(model('  ')), /empty answer/); });
test('a model that thinks too long is asked again with less thinking', async () => { const m = model({ text: '', stop: 'length' }, example); await write(m); assert.equal(m.seen[1].effort, 'low'); });
test('one empty answer is not the end', async () => { const m = model('', example), r = await write(m); assert.equal(m.seen.length, 2); assert.equal(r.song.title, 'Test tune'); });
test('no narrator means no lines', async () => { const r = await write(model(example), { options: { ...options, narrator: 'off' } }); assert.ok(r.song.sections.every((s) => !s.say)); assert.equal(r.song.ending.say, ''); });
test('a change starts from the song and keeps the mixer', async () => {
  const current = parseSong(example).song; current.mix = { kick: 0.5, gone: 2 };
  const m = model(example.replace('bpm: 200', 'bpm: 190')), r = await write(m, { current });
  assert.match(m.seen[0].messages[0].content, /title: Test tune/); assert.equal(r.song.bpm, 190); assert.deepEqual(r.song.mix, { kick: 0.5 });
});
test('too short is noticed', async () => { const m = model(example); await write(m, { options: { ...options, minutes: 5 } }); assert.match(m.seen[1].messages.at(-1).content, /too short/); });
test('helpers', () => {
  assert.equal(similar('epiano', ['gm_epiano1', 'kick'], 1)[0], 'gm_epiano1');
  assert.deepEqual(similar('gm_organ', ['gm_piano', 'gm_church_organ', 'gm_oboe', 'gm_drawbar_organ'], 2).sort(), ['gm_church_organ', 'gm_drawbar_organ']);
  assert.match(songRequest('', { minutes: 3, bpm: 120, waves: 2, narrator: 'off' }), /about 88 bars/);
  assert.ok(systemPrompt(example).includes('[ending]'));
  assert.equal(overlay(parseSong(example).song, 'bass = note("c1")').layers.bass, 'note("c1")');
});
