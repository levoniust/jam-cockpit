// Sound samples come from the internet once and from the disk after that: jamcache://HOST/PATH -> https://HOST/PATH.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const HOSTS = new Set(['strudel.b-cdn.net', 'felixroos.github.io', 'raw.githubusercontent.com']);
const TYPES = { json: 'application/json', js: 'text/javascript', wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', flac: 'audio/flac' };
const pending = new Map();

export function makeSampleCache(dir, fetchImpl = fetch) {
  const fileFor = (url) => join(dir, createHash('sha256').update(url).digest('hex'));
  async function load(url) {
    const file = fileFor(url);
    if (existsSync(file)) return readFile(file);
    if (!pending.has(url)) {
      pending.set(url, (async () => {
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} for ${url}`), { status: res.status });
        const data = Buffer.from(await res.arrayBuffer());
        await mkdir(dir, { recursive: true });
        const temp = `${file}.${process.pid}.part`; // a half-written file must never look like a finished one
        await writeFile(temp, data);
        await rename(temp, file);
        return data;
      })().finally(() => pending.delete(url)));
    }
    return pending.get(url);
  }
  return {
    load,
    async handle(request) {
      const u = new URL(request.url), headers = { 'access-control-allow-origin': '*', 'cache-control': 'max-age=31536000' };
      if (!HOSTS.has(u.host)) return new Response('not a sample host', { status: 403, headers });
      try {
        const data = await load(`https://${u.host}${u.pathname}`);
        return new Response(data, { headers: { ...headers, 'content-type': TYPES[u.pathname.split('.').pop().toLowerCase()] ?? 'application/octet-stream' } });
      } catch (e) { return new Response(String(e.message), { status: e.status ?? 504, headers }); }
    },
    async size() {
      let bytes = 0, files = 0;
      for (const f of await readdir(dir).catch(() => [])) { bytes += (await stat(join(dir, f)).catch(() => ({ size: 0 }))).size; files++; }
      return { bytes, files };
    },
    clear: () => rm(dir, { recursive: true, force: true }),
  };
}
