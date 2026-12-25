// Lets a real model write a song in the real app: node test/write.mjs --url=http://localhost:11434/v1 [--model=NAME] [--key=] [--type=openai] [--prompt=] [--minutes=3] [--change=FILE.jam] [--out=FILE]
import { readFileSync, writeFileSync } from 'node:fs';
import { launch } from './launch.mjs';
const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const { app, page } = await launch({ data: arg('data') });
const log = setInterval(async () => { const t = await page.evaluate(() => { const l = [...document.querySelectorAll('#log p')].map((p) => p.textContent); return l.slice(window.__seen ?? 0, (window.__seen = l.length)); }).catch(() => []); t.forEach((x) => console.log('   ', x)); }, 1000);
try {
  const r = await page.evaluate(async (a) => {
    const c = cockpit, since = Date.now(), { id } = await jam.saveConnection({ type: a.type, name: 'test', url: a.url, key: a.key, program: a.program, link: a.link });
    const list = await jam.models(id), model = a.model ? list.find((m) => m.id.includes(a.model)) ?? { id: a.model } : list[0];
    c.S.model = { connection: id, model: model.id };
    Object.assign(c.S.options, JSON.parse(a.options));
    if (a.load) c.load(a.load);
    const r = await c.compose({ prompt: a.prompt, change: !!a.load });
    return { model: model.id, models: list.length, seconds: Math.round((Date.now() - since) / 1000), dropped: r.dropped, title: r.song.title, text: await jam.loadSong(r.file) };
  }, { load: arg('change') && readFileSync(arg('change'), 'utf8'), type: arg('type', 'openai'), url: arg('url'), key: arg('key'), program: arg('program'), link: arg('link'), model: arg('model'), prompt: arg('prompt', ''), options: arg('options', '{}') });
  await page.waitForTimeout(1100);
  if (arg('out')) writeFileSync(arg('out'), r.text);
  console.log(JSON.stringify({ ...r, text: undefined }));
} catch (e) { console.log('FAILED', e.message.slice(0, 600)); process.exitCode = 1; } finally { clearInterval(log); await app.close(); }
