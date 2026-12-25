import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { codeProblem, editSteps, evenOut, formatSong, parseSong, sectionCode, splitDiff, tidySong, typingChunk, typingSeconds } from '../../src/shared/song.mjs';

const dir = new URL('../../songs/', import.meta.url), songs = readdirSync(dir).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]);
test('the example songs are correct and survive a round trip', () => {
  for (const [f, text] of songs) { const a = parseSong(text); assert.deepEqual(a.problems, [], f); assert.deepEqual(parseSong(formatSong(a.song)).song, a.song, f); }
});
test('music is allowed', () => {
  for (const c of ['s("bd*4")', 'note("[c3,e3]").every(4, x => x.fast(2))', 's("hh*8").gain(perlin.fast(4).range(.01,.06))', "note('<c a>').add(note(\"0,.1\"))", 'stack(s("bd"), s("hh"))', 'note(["c3","e3"].join(" "))'.replace('["c3","e3"].join(" ")', '"c3 e3"')]) assert.equal(codeProblem(c), null, c);
});
test('code that is not music is refused', () => {
  for (const c of ['fetch("x")', 'window.jam.songs()', 's("bd");alert(1)', 's("bd").constructor("x")()', 's("bd")["constructor"]', 's("bd")["con"+"structor"]["con"+"structor"]("x")()', 's("bd")?.["a"]', '(()=>{while(true){}})()', 'globalThis', 'evaluate("x")', 'x = 3', 's("bd") // hi', 's(`${jam}`)', 'Reflect.get(s,"x")', 's("bd', 'import("x")', 's("bd").\\u0063onstructor'])
    assert.ok(codeProblem(c), c);
});
test('reads what models really send', () => {
  const { song, problems } = parseSong('Here is your song!\n\n```\ntitle: "Hi"\nbpm: 100 bpm\n[layers]\nkick = s("bd*4")\n  .gain(.8);\nbass = note("c2")\n[sections]\n8 bars | kick + bass | Go\n6 | kick |\n[ending]\ncode = note("c3").s("sine").slow(4).clip(.5)\nloop: 8   the same N\nring: 1\ntail: 1\n```\nEnjoy!');
  tidySong(song);
  assert.equal(song.title, 'Hi'); assert.equal(song.bpm, 100); assert.equal(song.layers.kick, 's("bd*4").gain(.8)');
  assert.deepEqual(song.sections[0], { bars: 8, layers: ['kick', 'bass'], say: 'Go.' }); assert.equal(song.sections[1].bars, 8);
  assert.equal(song.ending.loop, 4); assert.equal(song.ending.ring, 2);
  assert.ok(problems.length); assert.deepEqual(parseSong(formatSong(song)).problems, []);
});
test('typed edits end exactly at the wanted text', () => {
  const { song } = parseSong(songs[0][1]);
  for (let i = 1; i < song.sections.length; i++) {
    let cur = sectionCode(song, song.sections[i - 1].layers);
    for (const d of editSteps(song, song.sections[i - 1].layers, song.sections[i].layers)) { const { at, remove, insert } = splitDiff(cur, d); cur = cur.slice(0, at) + insert + cur.slice(at + remove); assert.equal(cur, d); }
    assert.equal(cur, sectionCode(song, song.sections[i].layers));
  }
});
test('typing gets faster when there is little time', () => { const c = typingChunk('', ['x'.repeat(3000)], 4); assert.ok(typingSeconds('', ['x'.repeat(3000)], c) <= 4); assert.ok(c > 5); });
test('only layers that are clearly too quiet or too loud are corrected', () => {
  const s = { layers: { a: 'x', b: 'x', c: 'x', d: 'x', e: 'x' }, mix: { a: 2 } };
  assert.deepEqual(evenOut(s, [0.0004, 0.1, 1.3, null, 0]), ['a up', 'c down']); assert.deepEqual(s.mix, { a: 4, c: 0.5 });
});
