// Turns a wish into a song: asks the model, checks every layer in silence, and sends mistakes back until it is right.
import { MOODS } from './moods.mjs';
import { formatSong, parseSong, songBars, songProblems, songSeconds, splitLong, tidySong, trimOpening } from './song.mjs';

export const OPTIONS = {
  genre: ['', 'Lo-fi', 'House', 'Deep house', 'Synthwave', 'Ambient', 'Funk', 'Disco', 'Trance', 'Techno', 'Trip-hop', 'Chiptune', 'Jazz', 'Reggae / dub', 'Drum and bass', 'Cinematic', 'Folk', 'Latin'],
  mood: ['', 'Relaxed', 'Happy', 'Hopeful', 'Dreamy', 'Melancholy', 'Night drive', 'Mysterious', 'Triumphant', 'Playful', 'Dark', 'Warm'],
  energy: ['', 'Calm', 'Steady groove', 'Upbeat', 'High energy'],
  key: ['', 'C major', 'G major', 'D major', 'A major', 'F major', 'A minor', 'E minor', 'D minor', 'C minor', 'F minor', 'G minor', 'B minor'],
  narrator: { off: 'No narrator', few: 'A few lines', each: 'A line for every part' },
  tone: ['', 'Late-night radio host', 'Calm storyteller', 'Excited DJ', 'Dry and funny', 'Poet', 'Teacher: explains what is added'],
};

export function songRequest(prompt, o) {
  const want = [];
  if (o.genre) want.push(`Genre: ${o.genre}`);
  if (o.mood) want.push(`Mood: ${o.mood}`);
  if (o.energy) want.push(`Energy: ${o.energy}`);
  if (o.key) want.push(`Key: ${o.key}`);
  want.push(o.bpm ? `Tempo: ${o.bpm} bpm` : 'Tempo: you choose what fits');
  const bars = (bpm) => Math.round((o.minutes * bpm) / 4 / 8) * 8;
  want.push(`Length: about ${o.minutes} minutes. That is about ${o.bpm ? `${bars(o.bpm)} bars in total` : `${bars(90)} bars in total at 90 bpm, ${bars(120)} bars at 120 bpm`}. Add up your sections and check${o.bpm ? `: with sections of 4 and 8 bars that is ${Math.max(4, Math.round(bars(o.bpm) / 7))} or more sections` : ''}`);
  if (o.waves) want.push(`Shape: build up, then drop back to something quiet, and come back stronger. Do this ${o.waves} time${o.waves > 1 ? 's' : ''}`);
  want.push(o.narrator === 'off' ? 'Narrator: none. Leave the third column of every section and "say" empty'
    : `Narrator: ${o.narrator === 'few' ? 'three to five short lines in the whole song, including the first section and the ending. Leave the others empty' : 'one short line for every section and for the ending'}${o.tone ? `. Style: ${o.tone}` : ''}`);
  if (o.narrator !== 'off') want.push(o.emotion === 'none' ? 'Voice: no moods in brackets' : o.emotion in MOODS ? `Voice: ${MOODS[o.emotion].how}, in every line. Choose words that fit. No moods in brackets` : 'Voice: start every narration line with a mood in brackets that fits the style and that moment of the song. Vary them');
  return `${prompt.trim() || 'Surprise me with something worth listening to.'}\n\n${want.map((w) => `- ${w}.`).join('\n')}`;
}

// The examples were made before parts had to be short.
const shortParts = (text) => { const { song } = parseSong(text); return splitLong(song) ? formatSong(song) : text; };

export const systemPrompt = (example) => `You compose songs as Strudel live-coding patterns. An app performs your song: it types each layer on screen, plays it, and a voice reads the narration. Answer with ONE song in the format below and nothing else.

FORMAT (plain text; "#" lines are not part of a song)
title: a short original name
bpm: a number
key: for example a minor
phrase: 4
[layers]
name = one line of Strudel code, one expression
[sections]
BARS | layer, layer, layer | Narration.
[ending]
code = one line: a last chord that rings out
loop: N        the same N as in .slow(N)
ring: bars it sounds (N times .clip), 1 or 2
tail: 1
say: Last words.

RULES
- 8 to 20 layers. Every layer in a section is defined under [layers]. A section lists ALL layers that play in it.
- BARS is a multiple of phrase. Sections are 4 or 8 bars, never longer. Use phrase: 8 when a layer has a pattern of 8 bars.
- One cycle is one bar of four beats. Do not write setcpm, comments, variables, semicolons or $: lines.
- Every narration line ends with . ! or ? and has no | in it.
- A narration line can start with ONE mood for the voice, in brackets: [excited] Here come the drums! Only these: ${Object.keys(MOODS).join(', ')}.

STRUDEL
- Drums: s("bd ~ sd ~").bank("tr909"). Names: bd sd cp hh oh rim lt mt ht cr rd. Banks: tr909 tr808 tr707 linndrum. Noise: s("white*16"), s("pink*8").
- Synths: note("c3 e3 g3").s("sawtooth"), also sine triangle square supersaw. Instruments: piano gm_epiano1 gm_vibraphone gm_music_box gm_acoustic_bass gm_electric_bass_finger gm_electric_guitar_muted gm_pad_warm gm_string_ensemble_1 gm_flute gm_alto_sax gm_trumpet gm_kalimba.
- In a string: a space is the next step, [a b] squeezes into one step, [c3,e3,g3] is a chord, <a b> is one item per bar, x*4 repeats, x@3 is longer, ~ is silence.
- Chords one per bar: note("<[c3,eb3,g3,bb3] [ab2,c3,eb3,g3]>"). Sharps are c#4, flats are eb4.
- Effects: .gain .lpf .hpf .lpq .attack .decay .sustain .release .room .delay .pan .clip .fm .vib .vibmod .swingBy(.2,8) .every(4, x => x.fast(2)) .sometimes(x => x.ply(2)). Movement: .lpf(sine.slow(8).range(500,1600)).
- Always double quotes. Never join strings with +. Use only functions you see here or are sure about.

MAKE IT WORTH HEARING
- Open with a tune, chords or a bass line. Never drums alone for more than 4 bars. Within 30 seconds the listener has heard a beat, a bass and a tune.
- Something changes at every section: a layer comes in, leaves or is replaced. A long high point is several sections of 8 bars, each with its own surprise. A long song has more sections, not longer ones.
- Start with one or two sounds. Add one idea at a time. Take the drums away before the biggest moment. Strip back, then end.
- Kick and bass low, chords in the middle, one tune on top. Never two busy layers in one range.
- Loudness: kick .8, snare or clap .4, bass .32, tune .2, hats .05 to .2, chords and pads .1 to .16. Uneven hats sound human: .gain("[.1 .04 .2 .06]*4").
- Chords with sevenths or ninths, changing every bar in a loop of 4. The bass follows their roots. A tune has gaps, runs over 4 bars and answers itself.
- Give the second half something new: another chord loop with its own bass and tune, or a key change. Name them bass2, chords2, lead2.
- All notes fit the key. Write original music; for a named artist take the mood, tempo and instruments, never the melody.

EXAMPLE (for the format. Do not reuse its notes, words or order of layers)
${shortParts(example).trim()}
`;

const only = (list) => list.slice(0, 12).map((p) => `- ${p}`).join('\n');

// Lines that were sent back alone are laid over the song they correct.
export function overlay(song, text) {
  const { song: s } = parseSong(/^\s*\[\w+\]/m.test(text) ? text : `[layers]\n${text}`);
  const full = s.sections.length && Object.keys(s.layers).length >= Object.keys(song.layers).length / 2;
  if (full && /^title:/m.test(text)) return { ...s, ending: s.ending.code ? s.ending : song.ending, mix: song.mix };
  return { ...song, layers: { ...song.layers, ...s.layers }, sections: s.sections.length ? s.sections : song.sections, ending: s.ending.code ? { ...song.ending, ...s.ending, say: s.ending.say || song.ending.say } : song.ending };
}

const distance = (a, b) => { const d = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { let prev = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } } return d[b.length]; };
// Shared words count most: gm_organ -> gm_church_organ, gm_drawbar_organ.
export const similar = (name, known, n = 4) => {
  const words = name.split('_').filter((w) => w.length > 2);
  return known.map((k) => [words.some((w) => k.includes(w)) || name.includes(k) ? distance(name, k) / 100 : distance(name, k), k]).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
};

export async function checkSong(song, inspect, sounds = []) {
  const problems = songProblems(song), broken = new Set();
  for (const [n, code] of [...Object.entries(song.layers), ['', song.ending.code]]) {
    const at = n ? `layer ${n}` : 'the ending code';
    if (problems.some((p) => p.startsWith(at))) { broken.add(n); continue; }
    const r = await inspect(code, n ? 16 : song.ending.loop);
    if (r.ok) continue;
    broken.add(n);
    const hint = r.missing?.length ? `. Close names that exist: ${[...new Set(r.missing.flatMap((m) => similar(m.toLowerCase(), sounds)))].join(', ')}` : '';
    problems.push(`${at}: ${r.error}${hint}`);
  }
  return { problems, broken };
}

const ENDING = { code: 'note("[a2,e3,a3,e4]").s("supersaw").slow(4).clip(.5).attack(.05).release(.6).lpf(1300).gain(.16).room(.8)', loop: 4, ring: 2, tail: 1, say: '' };

// What still does not work after all repairs is left out, if a song remains.
export function dropBroken(song, broken) {
  const s = structuredClone(song), gone = [];
  if (broken.has('')) { s.ending = { ...ENDING, say: s.ending.say }; gone.push('the last chord'); }
  for (const n of broken) if (n) { delete s.layers[n]; gone.push(n); }
  for (const x of s.sections) x.layers = x.layers.filter((n) => n in s.layers);
  s.sections = s.sections.filter((x) => x.layers.length);
  return { song: s, gone };
}

// ask({system, messages, effort}, onEvent) -> {text, stop}
export async function writeSong({ ask, inspect, sounds, example, prompt, options, current = null, repairs = 3, log = () => {}, onText = () => {} }) {
  const system = systemPrompt(example);
  const messages = [{ role: 'user', content: current
    ? `This is the song now:\n\n${formatSong(current)}\n\nChange it like this: ${prompt.trim()}\n\nKeep everything else as it is. Answer with the complete changed song in the same format.${options.narrator === 'off' ? ' There is no narrator.' : ''}`
    : `Write this song:\n${songRequest(prompt, options)}` }];
  let song = null, effort = options.effort, best = null;
  const opening = (s) => { if (!current && trimOpening(s)) log('The opening was too bare for too long, so the music starts sooner now.'); if (splitLong(s)) log('Parts longer than 8 bars are split, with a change in the middle.'); };
  for (let round = 0; round <= repairs; round++) {
    let r = await ask({ system, messages, effort }, onText);
    if (r.stop === 'length' && effort !== 'low') { // it thought until its limit
      log('The model ran out of room. Trying again with less thinking.');
      effort = 'low';
      r = await ask({ system, messages, effort }, onText);
    }
    if (!r.text.trim()) { log('The model sent an empty answer. Asking once more.'); r = await ask({ system, messages, effort }, onText); }
    if (!r.text.trim()) throw new Error('the model gave an empty answer');
    if (r.stop === 'cut') log('The connection ended early. Checking what arrived.');
    song = round && song ? overlay(song, r.text) : parseSong(r.text).song;
    if (options.narrator === 'off') { for (const x of song.sections) x.say = ''; song.ending.say = ''; }
    if (current) song.mix = Object.fromEntries(Object.entries(current.mix ?? {}).filter(([n]) => n in song.layers));
    tidySong(song);
    log(round ? 'Checking the repair...' : `"${song.title}": checking ${Object.keys(song.layers).length} layers in silence...`);
    const { problems, broken } = await checkSong(song, inspect, sounds);
    if (!current && !round && song.sections.length && songSeconds(song) < options.minutes * 60 * 0.6)
      problems.push(`the song is too short: ${songBars(song)} bars are ${(songSeconds(song) / 60).toFixed(1)} minutes, and about ${options.minutes} were asked. Send a longer [sections] list, with new layers if needed`);
    if (!best || problems.length <= best.problems.length) best = { song: structuredClone(song), problems, broken };
    if (!problems.length) { opening(song); return { song, rounds: round, dropped: [] }; }
    log(`Found ${problems.length} problem${problems.length > 1 ? 's' : ''}: ${problems.slice(0, 3).join('; ')}`);
    if (round < repairs) {
      messages.push({ role: 'assistant', content: r.text }, { role: 'user', content: `The check found problems:\n${only(problems)}\n\nSend ONLY the corrected lines, under their heading ([layers], [sections] or [ending]). Send the whole [sections] list if a section is wrong. No explanation.` });
      log('Asking the model to repair it...');
    }
  }
  const { song: rest, gone } = dropBroken(best.song, best.broken);
  tidySong(rest);
  opening(rest);
  const left = await checkSong(rest, inspect, sounds);
  if (left.problems.length) throw new Error(`the song still has mistakes after ${repairs} repairs: ${left.problems[0]}. Try again, or choose another model`);
  return { song: rest, rounds: repairs, dropped: gone };
}
