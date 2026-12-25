// Bundles the window's code (Strudel included) into dist/.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

// Some recordings of the General MIDI instruments cannot be decoded, and Strudel then waits for them forever. With this change the
// nearest recording that works is used instead, at the right pitch.
const patches = [
  ['resolve) => audioContext.decodeAudioData(arraybuffer, resolve)', 'resolve, reject) => audioContext.decodeAudioData(arraybuffer, resolve, reject).catch(() => {})'],
  [/const zone = findZone\(preset, pitch\);[\s\S]*?return \{ buffer, zone \};/, `const best = findZone(preset, pitch), far = (z) => Math.max(z.keyRangeLow - pitch, pitch - z.keyRangeHigh, 0);
    for (const zone of [...(best ? [best] : []), ...preset.filter((z) => z !== best).sort((a, b) => far(a) - far(b))].slice(0, 6)) {
      const buffer = await getBuffer(zone, ac).catch(() => null);
      if (buffer) return { buffer, zone };
    }
    throw new Error('no working recording of ' + name + ' for note ' + pitch);`],
];
const soundfonts = {
  name: 'soundfonts', setup(b) {
    b.onResolve({ filter: /^@strudel\/soundfonts$/ }, () => ({ path: resolve('node_modules/@strudel/soundfonts/index.mjs') }));
    b.onLoad({ filter: /soundfonts[\\/]fontloader\.mjs$/ }, (a) => {
      let contents = readFileSync(a.path, 'utf8');
      for (const [from, to] of patches) {
        const next = contents.replace(from, () => to);
        if (next === contents) throw new Error('@strudel/soundfonts changed: check the patch in build.mjs');
        contents = next;
      }
      return { contents, loader: 'js' };
    });
  },
};

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
await build({
  entryPoints: { app: 'src/renderer/app.mjs', render: 'src/renderer/render.mjs', 'pcm-worklet': 'src/renderer/pcm-worklet.js' },
  bundle: true, format: 'esm', target: 'chrome140', outdir: 'dist', splitting: true, chunkNames: 'chunk-[hash]', minify: true, sourcemap: !process.argv.includes('--release'), legalComments: 'linked', logLevel: 'warning',
  loader: { '.jam': 'text' }, plugins: [soundfonts],
});
for (const f of ['index.html', 'render.html', 'style.css']) cpSync(`src/renderer/${f}`, `dist/${f}`);
// The main process, with the one library it uses, so the finished app needs no node_modules.
await build({
  entryPoints: ['src/main/main.mjs'], bundle: true, format: 'esm', platform: 'node', target: 'node24', external: ['electron'], outdir: 'dist/main', outExtension: { '.js': '.mjs' }, legalComments: 'linked', logLevel: 'warning',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
