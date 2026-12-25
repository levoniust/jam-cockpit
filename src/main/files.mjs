// The user's folder: songs/*.jam and recordings/*.
import { existsSync } from 'node:fs';
import { mkdir, open, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

export const safeName = (s) => String(s ?? '').normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80).replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, '$1_') || 'Untitled';
const free = (dir, name, ext) => { let n = 1, f; do { f = join(dir, `${name}${n > 1 ? ` ${n}` : ''}.${ext}`); n++; } while (existsSync(f)); return f; };

export function makeLibrary(folder, builtin) {
  const dir = () => join(folder(), 'songs');
  const inDir = (file) => { if (basename(file) !== file || !file.endsWith('.jam')) throw new Error('not a song file'); return join(dir(), file); };
  const titleOf = (text, file) => text.match(/^title:\s*(.+)$/m)?.[1].trim() ?? file.replace(/\.jam$/, '');
  return {
    async list() {
      await mkdir(dir(), { recursive: true });
      const own = await Promise.all((await readdir(dir())).filter((f) => f.endsWith('.jam')).map(async (file) => {
        const text = await readFile(join(dir(), file), 'utf8');
        return { file, title: titleOf(text, file), changed: (await stat(join(dir(), file))).mtimeMs };
      }));
      const shipped = await Promise.all((await readdir(builtin)).filter((f) => f.endsWith('.jam')).map(async (file) => ({ file, builtin: true, title: titleOf(await readFile(join(builtin, file), 'utf8'), file) })));
      return [...own.sort((a, b) => b.changed - a.changed), ...shipped];
    },
    async load(file, isBuiltin) { return readFile(isBuiltin ? join(builtin, basename(file)) : inDir(file), 'utf8'); },
    // `file` = overwrite that song. Without it a new file is made, never overwriting another song.
    async save(title, text, file) {
      await mkdir(dir(), { recursive: true });
      const path = file ? inDir(file) : free(dir(), safeName(title), 'jam');
      await writeFile(`${path}.part`, text);
      await rename(`${path}.part`, path);
      return basename(path);
    },
    // A renamed song gets a new file too, so the folder stays readable.
    async rename(file, title, text) {
      const old = inDir(file), name = await this.save(title, text);
      await unlink(old);
      return name;
    },
    path: (file) => inDir(file),
    async freeRecording(title, ext) { const d = join(folder(), 'recordings'); await mkdir(d, { recursive: true }); return free(d, safeName(title), ext); },
    async exportCode(title, code) { await mkdir(dir(), { recursive: true }); const p = free(dir(), safeName(title), 'strudel.js'); await writeFile(p, code); return p; },
  };
}

export function wavHeader(bytes, rate, channels = 2, bits = 16) {
  const b = Buffer.alloc(44), size = Math.min(bytes, 0xffffffff - 36);
  b.write('RIFF', 0); b.writeUInt32LE(36 + size, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE((rate * channels * bits) / 8, 28); b.writeUInt16LE((channels * bits) / 8, 32); b.writeUInt16LE(bits, 34); b.write('data', 36); b.writeUInt32LE(size, 40);
  return b;
}

// Recordings are written while they run, so a crash loses nothing but the last second.
export function makeRecordings(folder) {
  const open_ = new Map();
  let next = 1;
  return {
    async start({ title, ext, rate }) {
      if (!['wav', 'webm', 'mp4', 'ogg', 'm4a'].includes(ext)) throw new Error('unknown recording type');
      const dir = join(folder(), 'recordings');
      await mkdir(dir, { recursive: true });
      const path = free(dir, `${safeName(title)} ${new Date().toLocaleString('sv').slice(0, 16).replace(':', '.')}`, ext), handle = await open(path, 'w');
      const r = { path, handle, ext, rate, bytes: 0, queue: Promise.resolve(), error: null };
      if (ext === 'wav') r.queue = handle.write(wavHeader(0, rate));
      open_.set(next, r);
      return { id: next++, path };
    },
    write(id, chunk) {
      const r = open_.get(id);
      if (!r) return;
      const b = Buffer.from(chunk.buffer ?? chunk, chunk.byteOffset ?? 0, chunk.byteLength);
      r.bytes += b.length;
      r.queue = r.queue.then(async () => { for (let at = 0; at < b.length; ) at += (await r.handle.write(b, at)).bytesWritten; }).catch((e) => { r.error ??= e; });
    },
    async finish(id, discard = false) {
      const r = open_.get(id);
      if (!r) throw new Error('no such recording');
      open_.delete(id);
      await r.queue;
      if (r.ext === 'wav') await r.handle.write(wavHeader(r.bytes, r.rate), 0, 44, 0).catch((e) => { r.error ??= e; });
      await r.handle.close();
      if (discard) { await unlink(r.path); return null; }
      if (r.error) throw new Error(`the recording is not complete: ${r.error.message}`);
      return { path: r.path, bytes: r.bytes };
    },
    finishAll() { return Promise.allSettled([...open_.keys()].map((id) => this.finish(id))); },
    get active() { return open_.size; },
  };
}
