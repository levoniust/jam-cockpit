// A song: named layers of Strudel code, a list of sections that say which layers play, and an ending.
// Stored as plain text (.jam). Pure functions, no browser and no Node needed.

export const DEFAULTS = { title: 'Untitled', bpm: 120, key: '', phrase: 4 };
const NAME = /^[A-Za-z][\w-]{0,30}$/;

// Song code comes from models and from files other people made, and Strudel code is JavaScript. The window has no access to
// files or keys, but there is no reason for music to reach for any of these either.
const FORBIDDEN = /\b(window|document|globalThis|self|top|parent|frames|location|navigator|jam|fetch|XMLHttpRequest|WebSocket|Worker|EventSource|eval|Function|import|require|process|constructor|prototype|__proto__|localStorage|sessionStorage|indexedDB|samples|Reflect|Object|Proxy|Symbol|arguments|evaluate|evalScope|safeEval|repl|register\w*|load\w*|init\w*|while|for|do|class|new|this|await|async|delete|throw|setTimeout|setInterval|postMessage|alert|open)\b/;
const stripStrings = (code) => code.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\$])*`/g, '""');

export function codeProblem(code) {
  if (typeof code !== 'string' || !code.trim()) return 'is empty';
  if (code.length > 4000) return 'is longer than 4000 characters';
  const bare = stripStrings(code);
  const bad = bare.match(FORBIDDEN);
  if (bad) return `uses "${bad[0]}", which is not allowed in a song`;
  if (/[;`\\]|\/\/|\/\*/.test(bare)) return 'must be one expression, without ; or comments';
  if (/(^|[^=!<>])=(?![=>])/.test(bare)) return 'must not assign variables';
  if (/[\w$)\]"]\s*(\?\.)?\s*\[/.test(bare)) return 'must not look things up with [ ]';
  let depth = 0;
  for (const c of bare) { if ('([{'.includes(c)) depth++; if (')]}'.includes(c)) depth--; if (depth < 0) break; }
  if (depth) return 'has brackets or quotes that do not match';
  return null;
}

const oneLine = (code) => code.replace(/\s*\n\s*/g, '').trim().replace(/[;,]+$/, '');
const balance = (s) => { let d = 0; for (const c of stripStrings(s)) { if ('([{'.includes(c)) d++; if (')]}'.includes(c)) d--; } return d; };

export function parseSong(text) {
  const problems = [];
  const song = { ...DEFAULTS, layers: {}, sections: [], ending: { code: '', loop: 4, ring: 2, tail: 1, say: '' }, mix: {} };
  let part = '';
  // Models like to wrap things: keep only what is inside a code fence when there is one.
  const fence = text.match(/```[\w-]*\n([\s\S]*?)(?:\n```|$)/);
  const lines = (fence ? fence[1] : text).replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    const at = `line ${i + 1}`;
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const head = line.match(/^\[(\w+)\]$/) ?? line.match(/^(layers|sections|ending|mix):$/i);
    if (head) { part = head[1].toLowerCase(); continue; }
    if (part === 'sections') {
      const m = line.match(/^(\d+)\s*(?:bars?)?\s*\|\s*([^|]*?)\s*(?:\|\s*(.*))?$/);
      if (!m) { problems.push(`${at}: a section looks like "8 | kick, bass | What the narrator says."`); continue; }
      song.sections.push({ bars: Number(m[1]), layers: m[2].split(/[\s,+]+/).filter(Boolean), say: (m[3] ?? '').trim() });
      continue;
    }
    const pair = line.match(/^([\w-]+)\s*[:=]\s*(.*)$/);
    if (!pair) { problems.push(`${at}: cannot read "${line.slice(0, 60)}"`); continue; }
    const name = pair[1];
    let value = pair[2].trim();
    if (part === 'layers' || (part === 'ending' && name.toLowerCase() === 'code')) {
      while (balance(value) > 0 && i + 1 < lines.length && !/^\s*\[\w+\]\s*$/.test(lines[i + 1])) value += '\n' + lines[++i].trim();
      while (i + 1 < lines.length && /^\s*\./.test(lines[i + 1])) value += lines[++i].trim();
      value = oneLine(value);
    }
    if (part === 'layers') {
      if (!NAME.test(name)) problems.push(`${at}: "${name}" is not a good layer name (letters and digits)`);
      else if (song.layers[name]) problems.push(`${at}: layer "${name}" is defined twice`);
      else song.layers[name] = value;
    } else if (part === 'ending') {
      const k = name.toLowerCase();
      if (k === 'code' || k === 'say') song.ending[k] = value;
      else if (['loop', 'ring', 'tail'].includes(k)) song.ending[k] = parseFloat(value);
    } else if (part === 'mix') song.mix[name] = parseFloat(value);
    else {
      const k = name.toLowerCase();
      if (k === 'bpm' || k === 'phrase') song[k] = parseFloat(value);
      else if (k === 'title' || k === 'key' || k === 'style') song[k] = value.replace(/^["']|["']$/g, '');
    }
  }
  return { song, problems: [...problems, ...songProblems(song)] };
}

export function formatSong(s) {
  const mix = Object.entries(s.mix ?? {}).filter(([, v]) => v !== 1);
  return [
    `title: ${s.title}`, `bpm: ${s.bpm}`, ...(s.key ? [`key: ${s.key}`] : []), ...(s.style ? [`style: ${s.style}`] : []), `phrase: ${s.phrase}`, '',
    '[layers]', ...Object.entries(s.layers).map(([k, v]) => `${k} = ${v}`), '',
    '[sections]', ...s.sections.map((x) => `${x.bars} | ${x.layers.join(', ')} | ${x.say ?? ''}`.trimEnd()), '',
    '[ending]', `code = ${s.ending.code}`, `loop: ${s.ending.loop}`, `ring: ${s.ending.ring}`, `tail: ${s.ending.tail}`, ...(s.ending.say ? [`say: ${s.ending.say}`] : []),
    ...(mix.length ? ['', '[mix]', ...mix.map(([k, v]) => `${k}: ${v}`)] : []), '',
  ].join('\n');
}

export function songProblems(s) {
  const bad = [], names = Object.keys(s.layers);
  if (!(s.bpm >= 30 && s.bpm <= 240)) bad.push('bpm must be between 30 and 240');
  if (![1, 2, 4, 8, 16].includes(s.phrase)) bad.push('phrase must be 1, 2, 4, 8 or 16');
  if (!names.length) bad.push('there are no layers');
  if (!s.sections.length) bad.push('there are no sections');
  for (const n of names) { const p = codeProblem(s.layers[n]); if (p) bad.push(`layer ${n} ${p}`); }
  s.sections.forEach((x, i) => {
    const at = `section ${i + 1}`;
    if (!(x.bars >= 1) || x.bars % s.phrase) bad.push(`${at}: ${x.bars} bars is not a multiple of the phrase (${s.phrase})`);
    if (!x.layers.length) bad.push(`${at} plays no layers`);
    for (const n of x.layers) if (!(n in s.layers)) bad.push(`${at} uses the layer "${n}", which is not defined`);
    if (x.say && !/[.!?…]["')]?$/.test(x.say)) bad.push(`${at}: the narration must end with . ! or ?`);
  });
  const e = s.ending;
  const p = codeProblem(e.code);
  if (p) bad.push(`the ending code ${p}`);
  if (!(e.ring > 0 && e.ring <= 8)) bad.push('ending: ring must be between 0 and 8 bars');
  if (!(e.loop >= e.ring + e.tail)) bad.push('ending: loop must be at least ring + tail, or the last chord starts again');
  if (e.say && !/[.!?…]["')]?$/.test(e.say)) bad.push('ending: the narration must end with . ! or ?');
  return bad;
}

const empty = /^\s*\[[^\]]*\]\s*$/; // a mood without words

// Small slips that have one obvious repair. Returns what was changed.
export function tidySong(s) {
  const done = [];
  const punct = (x) => { if (x.say && !/[.!?…]["')]?$/.test(x.say)) { x.say = x.say.replace(/[\s,;:–-]+$/, '') + '.'; done.push('punctuation'); } };
  for (const x of [...s.sections, s.ending]) if (empty.test(x.say ?? '')) x.say = '';
  s.sections.forEach(punct);
  punct(s.ending);
  for (const x of s.sections) if (x.bars > 0 && x.bars % s.phrase) { x.bars = Math.max(s.phrase, Math.round(x.bars / s.phrase) * s.phrase); done.push('section length'); }
  // loop is whatever .slow(N) says. A chord that starts every N bars is silent when it is brought in anywhere else.
  const slow = [...s.ending.code.matchAll(/\.slow\((\d+)\)/g)].reduce((a, m) => a * Number(m[1]), 1);
  if (s.ending.loop !== slow) { s.ending.loop = slow; done.push('ending loop'); }
  const clip = s.ending.code.match(/\.(?:clip|legato)\(([\d.]+)\)/);
  const ring = slow * (clip ? Number(clip[1]) : 1);
  if (ring > 0 && Math.abs(ring - s.ending.ring) > 0.01) { s.ending.ring = ring; done.push('ending ring'); }
  return [...new Set(done)];
}

// A bare opening gets boring fast: drums alone about 8 seconds, any other thin part about 17. Only the first part may be drums alone:
// the ones after it get the first bass, chords or tune early. Returns true if something changed.
const pitched = (code) => /\b(note|n|chord|freq)\(/.test(stripStrings(code));
export function trimOpening(s) {
  let cut = false;
  const hasNotes = (x) => x.layers.some((n) => pitched(s.layers[n])), first = s.sections.findIndex(hasNotes);
  if (first > 1) { const n = s.sections[first].layers.find((l) => pitched(s.layers[l])); for (const x of s.sections.slice(1, first)) x.layers.push(n); cut = true; }
  for (const x of s.sections) {
    if (x.layers.length > 3) break;
    const seconds = hasNotes(x) ? 17 : 8, most = Math.max(s.phrase, Math.floor((seconds * s.bpm) / 240 / s.phrase) * s.phrase);
    if (x.bars > most) { x.bars = most; cut = true; }
  }
  return cut;
}

// 16 bars of the same is too long. Longer parts become parts of 8 bars, each with something new: one layer waits for the next part.
export const LONGEST = 8;
export const hasLongParts = (s) => s.sections.some((x) => x.bars > LONGEST);
export function splitLong(s) {
  if (!hasLongParts(s)) return false;
  if (s.phrase > LONGEST) s.phrase = LONGEST;
  let before = [];
  s.sections = s.sections.flatMap((x) => {
    const was = before, parts = Math.ceil(x.bars / LONGEST);
    before = x.layers;
    if (parts === 1) return [x];
    // What waits: first what is new in this part, then anything but the kick, the bass and the main tune. A thin part has nothing to spare and is cut short.
    const fresh = x.layers.filter((n) => !was.includes(n)), extra = x.layers.filter((n) => was.includes(n) && !/kick|bass|lead|hook|tune|melody/i.test(n)).reverse();
    const wait = [...(fresh.length > 1 ? fresh.slice(1).reverse() : []), ...extra].slice(0, Math.min(parts - 1, x.layers.length - 2));
    return Array.from({ length: wait.length + 1 }, (_, i) => ({ bars: LONGEST, layers: x.layers.filter((n) => !wait.slice(i).includes(n)), say: i ? '' : x.say }));
  });
  return true;
}

const head = (s) => `// ${s.title} - ${s.bpm} bpm${s.key ? `, ${s.key}` : ''}\nsetcpm(${s.bpm}/4)\n`;
export const layerCode = (s, n) => s.layers[n] + ((s.mix?.[n] ?? 1) === 1 ? '' : `.postgain(${s.mix[n]})`);
const ordered = (s, names) => Object.keys(s.layers).filter((n) => names.includes(n));
export const stackCode = (s, names) => `stack(\n${ordered(s, names).map((n) => `  ${layerCode(s, n)}`).join(',\n')}\n)`;
export const sectionCode = (s, names) => `${head(s)}${stackCode(s, names)}\n`;
export const endingCode = (s) => `${head(s)}${s.ending.code}\n`;
export const arrangement = (s) => `arrange(\n${[...s.sections.map((x) => `[${x.bars}, ${stackCode(s, x.layers)}]`), `[${s.ending.loop}, ${s.ending.code}]`].join(',\n')}\n)`;
export const wholeSongCode = (s) => `${head(s)}${arrangement(s)}\n`;
export const songBars = (s) => s.sections.reduce((a, x) => a + x.bars, 0);
export const songSeconds = (s) => ((songBars(s) + s.ending.ring + s.ending.tail) * 240) / s.bpm;
export const allLines = (s) => [...new Set([...s.sections.map((x) => x.say), s.ending.say].filter(Boolean))];

// The texts to type to get from one section to the next: take out first, then add, one layer at a time.
export function editSteps(s, from, to) {
  const out = [];
  let cur = [...from];
  const push = () => out.push(sectionCode(s, cur));
  for (const n of from) if (!to.includes(n) && cur.length > 1) { cur = cur.filter((x) => x !== n); push(); }
  for (const n of ordered(s, to)) if (!cur.includes(n)) { cur.push(n); push(); }
  const want = sectionCode(s, to);
  if (out.at(-1) !== want) out.push(want);
  return out;
}

// The smallest single replacement that turns a into b.
export function splitDiff(a, b) {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let e = 0;
  while (e < a.length - p && e < b.length - p && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { at: p, remove: a.length - p - e, insert: b.slice(p, b.length - e) };
}

const TICK = 17; // ms per keystroke
export function typingSeconds(start, docs, chunk = 1) {
  let cur = start, ticks = 0;
  for (const d of docs) { const { remove, insert } = splitDiff(cur, d); ticks += Math.ceil(remove / (3 * chunk)) + Math.ceil(insert.length / chunk); cur = d; }
  return (ticks * TICK) / 1000;
}
// Characters per keystroke, so that a big change is still ready for its bar line.
export function typingChunk(start, docs, seconds) {
  let chunk = 1;
  while (chunk < 60 && typingSeconds(start, docs, chunk) > seconds) chunk++;
  return chunk;
}

// Models cannot hear. levels: how loud each layer is on its own (null = unknown). The limits are just outside what good songs use (soft rain 0.0009, a strong kick 0.59), so only clear mistakes are corrected.
export const LOUDNESS = { low: 0.0008, high: 0.65 };
export function evenOut(s, levels) {
  const changed = [];
  Object.keys(s.layers).forEach((n, i) => {
    const l = levels[i], { low, high } = LOUDNESS;
    if (!(l > 0.00002) || (l >= low && l <= high)) return;
    const by = l < low ? Math.min(low / l, 20) : high / l;
    s.mix = { ...s.mix, [n]: Number(((s.mix?.[n] ?? 1) * by).toFixed(2)) };
    changed.push(`${n} ${l < low ? 'up' : 'down'}`);
  });
  return changed;
}
