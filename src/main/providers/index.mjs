// The built-in model plugins, plus any .mjs file in the user's plugins folder. docs/PLUGINS.md describes the interface.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import anthropic from './anthropic.mjs';
import cli from './cli.mjs';
import goblin from './goblin.mjs';
import openai from './openai.mjs';

export async function loadProviders(dir) {
  const all = new Map([openai, goblin, anthropic, cli].map((p) => [p.type, p])), problems = [];
  for (const f of (await readdir(dir).catch(() => [])).filter((x) => x.endsWith('.mjs'))) {
    try {
      const p = (await import(pathToFileURL(join(dir, f)).href)).default;
      if (!p?.type || !p.label || typeof p.models !== 'function' || typeof p.chat !== 'function') throw new Error('needs type, label, models() and chat()');
      if (all.has(p.type)) throw new Error(`the type "${p.type}" exists already`);
      all.set(p.type, { fields: [], help: '', ...p, plugin: f });
    } catch (e) { problems.push(`${f}: ${e.message}`); }
  }
  return { all, problems };
}
