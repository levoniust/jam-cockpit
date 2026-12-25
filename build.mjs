// Bundles the window's code (Strudel included) into dist/.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
await build({
  entryPoints: { app: 'src/renderer/app.mjs', 'pcm-worklet': 'src/renderer/pcm-worklet.js' },
  bundle: true, format: 'esm', target: 'chrome140', outdir: 'dist', sourcemap: true, legalComments: 'linked', logLevel: 'warning',
  loader: { '.jam': 'text' },
});
for (const f of ['index.html', 'style.css']) cpSync(`src/renderer/${f}`, `dist/${f}`);
// The main process, with the one library it uses, so the finished app needs no node_modules.
await build({
  entryPoints: ['src/main/main.mjs'], bundle: true, format: 'esm', platform: 'node', target: 'node24', external: ['electron'], outdir: 'dist/main', outExtension: { '.js': '.mjs' }, legalComments: 'linked', logLevel: 'warning',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
