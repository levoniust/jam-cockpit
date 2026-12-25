// The main process: one window, and everything the window itself may not do (files, network, keys, programs).
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, powerSaveBlocker, protocol, safeStorage, session, shell } from 'electron';
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeControl } from './control.mjs';
import { makeLibrary, makeRecordings } from './files.mjs';
import { loadProviders } from './providers/index.mjs';
import { makeSampleCache } from './samples.mjs';
import { makeSettings } from './settings.mjs';
import * as voice from './voice.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..'), dist = join(root, 'dist');
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const muted = process.argv.includes('--mute') || process.env.JAM_MUTE === '1';
if (arg('data')) app.setPath('userData', arg('data')); // tests and portable use

const secure = { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true };
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: secure }, { scheme: 'jamcache', privileges: secure }]);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion'); // music must not stumble when the window is covered
if (!arg('data') && !app.requestSingleInstanceLock()) app.quit();

// Strudel turns text into code, so 'unsafe-eval' stays. What that code can reach is limited here instead.
const CSP = "default-src 'none'; script-src 'self' 'unsafe-eval' data: blob:; worker-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: data:; connect-src 'self' data: blob: jamcache: https://raw.githubusercontent.com; base-uri 'none'; form-action 'none'";
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain' };

let control, win, settings, samples, library, recordings, providers;
const chats = new Map();
const folder = () => settings.all().folder || (arg('data') ? join(arg('data'), 'Jam Cockpit') : join(app.getPath('music'), 'Jam Cockpit'));

// ---- model connections: {id, type, name, ...fields}. Secret fields live in the key store as "conn.<id>.<field>".
const connections = () => settings.all().connections ?? [];
const provider = (type) => { const p = providers.all.get(type); if (!p) throw new Error(`the plugin "${type}" is not installed`); return p; };
const secretFields = (p) => [...(p.fields ?? []).filter((f) => f.kind === 'secret').map((f) => f.key), 'pairing'];
function withSecrets(id) {
  const c = connections().find((x) => x.id === id);
  if (!c) throw new Error('choose a model first');
  const p = provider(c.type), full = { ...c };
  for (const k of secretFields(p)) full[k] = settings.secret(`conn.${id}.${k}`);
  return { p, c: full };
}

const LOCAL = [['Goblin gateway', 8209], ['Ollama', 11434], ['LM Studio', 1234], ['llama.cpp', 8080], ['vLLM', 8000]];
const api = {
  info: async () => ({
    version: app.getVersion(), platform: process.platform, muted, folder: folder(), secretsSafe: safeStorage.isEncryptionAvailable(), pluginProblems: providers.problems, plugins: join(app.getPath('userData'), 'plugins'),
    providers: [...providers.all.values()].map(({ type, label, help, fields }) => ({ type, label, help, fields })),
  }),
  settings: async () => settings.all(),
  saveSettings: async (patch) => { const { connections: _c, ...rest } = patch; settings.set(rest); },
  setSecret: async (name, value) => { if (name !== 'voice.key') throw new Error('unknown secret'); return settings.setSecret(name, value); },

  connections: async () => connections().map((c) => ({ ...c, hasSecrets: Object.fromEntries((providers.all.get(c.type) ? secretFields(provider(c.type)) : []).map((k) => [k, settings.hasSecret(`conn.${c.id}.${k}`)])) })),
  async saveConnection(input) {
    const p = provider(input.type), id = input.id ?? Math.random().toString(36).slice(2, 10), old = connections().find((c) => c.id === id);
    const c = { ...old, id, type: p.type, name: String(input.name || old?.name || p.label).slice(0, 60) }, secrets = {};
    for (const f of p.fields ?? []) {
      const v = input[f.key];
      if (f.kind === 'secret') { if (v) secrets[f.key] = String(v).trim(); } // empty = keep the stored one
      else if (!f.once) c[f.key] = v ?? old?.[f.key] ?? f.default ?? '';
    }
    if (p.connect && (!old || (p.fields ?? []).some((f) => f.once && input[f.key]))) {
      const r = await p.connect(input, { appName: 'Jam Cockpit' });
      Object.assign(secrets, r.secrets);
      if (!input.name && r.name) c.name = r.name;
    }
    let safe = true;
    for (const [k, v] of Object.entries(secrets)) safe = settings.setSecret(`conn.${id}.${k}`, v) && safe;
    settings.set({ connections: old ? connections().map((x) => (x.id === id ? c : x)) : [...connections(), c] });
    return { id, safe };
  },
  async removeConnection(id) {
    const c = connections().find((x) => x.id === id);
    if (c && providers.all.get(c.type)) for (const k of secretFields(provider(c.type))) settings.setSecret(`conn.${id}.${k}`, '');
    settings.set({ connections: connections().filter((x) => x.id !== id) });
  },
  models: async (id) => { const { p, c } = withSecrets(id); return p.models(c); },
  async findLocal() {
    const known = new Set(connections().map((c) => c.url));
    const hits = await Promise.all(LOCAL.map(async ([name, port]) => {
      const url = `http://127.0.0.1:${port}/v1`;
      try { const r = await fetch(`${url}/models`, { signal: AbortSignal.timeout(2500) }); const j = await r.json(); return r.ok && Array.isArray(j.data) ? { name, url, models: j.data.length } : null; } catch { return null; }
    }));
    return hits.filter((h) => h && !known.has(h.url));
  },
  async chat(id, { connection, model, system, messages, creativity, effort, maxTokens }) {
    const { p, c } = withSecrets(connection), abort = new AbortController();
    chats.set(id, abort);
    const block = powerSaveBlocker.start('prevent-app-suspension');
    try {
      let end = { stop: 'end' }, text = ''; // the events are only for watching: they can arrive after this answer
      for await (const e of p.chat(c, { model, system, messages, creativity, effort, maxTokens, signal: abort.signal })) {
        if (e.stop) { end = e; continue; }
        if (e.text) text += e.text;
        win?.webContents.send('chat', id, e);
      }
      return { ...end, text };
    } catch (e) { throw abort.signal.aborted ? new Error('stopped') : e; } finally { chats.delete(id); powerSaveBlocker.stop(block); }
  },

  voices: async (c) => voice.voices({ ...c, key: settings.secret('voice.key') }),
  speak: async (c) => voice.speak({ ...c, key: settings.secret('voice.key') }),

  songs: () => library.list(), loadSong: (f, b) => library.load(f, b), saveSong: (t, text, f) => library.save(t, text, f), exportCode: (t, c) => library.exportCode(t, c),
  deleteSong: async (f) => shell.trashItem(library.path(f)),
  renameSong: (f, title, text) => library.rename(f, title, text),
  async importSongs() {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Songs', extensions: ['jam', 'txt'] }], properties: ['openFile', 'multiSelections'] });
    return Promise.all(r.canceled ? [] : r.filePaths.map(async (p) => ({ name: basename(p), text: await readFile(p, 'utf8') })));
  },
  recordStart: (o) => recordings.start(o), recordFinish: (id, discard) => recordings.finish(id, discard),
  // Only things in the app's own folder can be shown.
  show: async (path) => { if (normalize(path).startsWith(normalize(folder()) + sep)) shell.showItemInFolder(path); },
  openFolder: async (which) => { const dirs = { recordings: join(folder(), 'recordings'), songs: join(folder(), 'songs'), plugins: join(app.getPath('userData'), 'plugins') }; if (!dirs[which]) return; const { mkdir } = await import('node:fs/promises'); await mkdir(dirs[which], { recursive: true }); await shell.openPath(dirs[which]); },
  async chooseFolder() { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }); if (!r.canceled) settings.set({ folder: r.filePaths[0] }); return folder(); },
  openLink: async (url) => { if (/^https:\/\//.test(url)) await shell.openExternal(url); },
  cacheSize: () => samples.size(), clearCache: async () => { await voice.forget(); return samples.clear(); },
  fullscreen: async (on) => { win.setFullScreen(on ?? !win.isFullScreen()); return win.isFullScreen(); },
};

// Renders sound without playing it, in a hidden window of its own: the sound engine can only do one thing at a time.
const hiddenWindows = new Set();
async function offline(fn, job, before = () => {}) {
  const w = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, partition: `render-${fn}` } });
  hiddenWindows.add(w);
  serve(w.webContents.session);
  try {
    const after = before(w);
    await w.loadURL('app://jam/render.html');
    const r = await Promise.race([w.webContents.executeJavaScript(`${fn}(${JSON.stringify(job)})`), new Promise((_r, reject) => { w.once('closed', () => reject(new Error('stopped'))); w.webContents.once('render-process-gone', () => reject(new Error('the renderer crashed'))); })]);
    if (r.error) throw new Error(r.error);
    await after;
    return r.value;
  } finally { hiddenWindows.delete(w); if (!w.isDestroyed()) w.destroy(); }
}
api.control = async (on) => { if (on) return control.start(Number(arg('control-port') ?? 4330)); await control.stop(); return null; };

const closeHidden = () => { for (const w of hiddenWindows) w.destroy(); };
let exporting = null;
api.exportWav = async ({ title, code, bars, cps }) => {
  if (exporting) throw new Error('an export is already running');
  exporting = {};
  try {
    const path = await library.freeRecording(title, 'wav');
    await offline('render', { code, bars, cps }, (w) => {
      exporting = w;
      const saved = new Promise((resolve, reject) => w.webContents.session.once('will-download', (_e, item) => { item.setSavePath(path); item.once('done', (_x, state) => (state === 'completed' ? resolve() : reject(new Error(`the export was ${state}`)))); }));
      saved.catch(() => {});
      return saved;
    });
    return { path };
  } finally { exporting = null; }
};
api.exportCancel = async () => exporting?.destroy?.();
api.measure = ({ codes, bars, cps }) => {
  let timer;
  return offline('measure', { codes, bars, cps }, (w) => { timer = setTimeout(() => { if (!w.isDestroyed()) w.destroy(); }, 90_000); }).finally(() => clearTimeout(timer));
};

const ours = (e) => e.senderFrame && e.senderFrame === win?.webContents.mainFrame && new URL(e.senderFrame.url).protocol === 'app:';
ipcMain.handle('jam', async (e, name, ...args) => {
  if (!ours(e) || !Object.hasOwn(api, name)) return { error: 'not allowed' };
  try { return { value: await api[name](...args) }; } catch (err) { return { error: String(err?.message ?? err) }; }
});
ipcMain.on('chat-cancel', (e, id) => { if (ours(e)) chats.get(id)?.abort(); });
ipcMain.on('record-chunk', (e, id, chunk) => { if (ours(e)) recordings.write(id, chunk); });

const served = new WeakSet();
function serve(ses) {
  if (served.has(ses)) return;
  served.add(ses);
  ses.protocol.handle('app', async (req) => {
    const file = normalize(join(dist, decodeURIComponent(new URL(req.url).pathname)));
    if (!file.startsWith(dist + sep)) return new Response('no', { status: 403 });
    try { return new Response(await readFile(file), { headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP } }); } catch { return new Response('not found', { status: 404 }); }
  });
  ses.protocol.handle('jamcache', (req) => samples.handle(req));
}

function createWindow() {
  const b = settings.all().window ?? {};
  win = new BrowserWindow({
    width: b.width ?? 1500, height: b.height ?? 900, minWidth: 980, minHeight: 620, show: false, backgroundColor: '#0b0e14', title: 'Jam Cockpit', icon: join(root, 'build', 'icon.png'),
    webPreferences: { preload: join(root, 'src', 'main', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  });
  if (muted) win.webContents.setAudioMuted(true);
  if (b.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  let closing = false;
  win.on('close', async (e) => {
    settings.set({ window: { ...(win.isMaximized() || win.isFullScreen() ? b : win.getBounds()), maximized: win.isMaximized() } });
    if (closing || !recordings.active) return;
    e.preventDefault(); // finish the file first
    closing = true;
    await recordings.finishAll();
    win.close();
  });
  win.on('closed', closeHidden);
  win.loadURL('app://jam/index.html');
}

app.whenReady().then(async () => {
  const data = app.getPath('userData');
  settings = makeSettings(data, safeStorage);
  voice.keepIn(join(data, 'voice')).catch(() => {});
  samples = makeSampleCache(join(data, 'samples'));
  library = makeLibrary(folder, join(root, 'songs'));
  recordings = makeRecordings(folder);
  providers = await loadProviders(join(data, 'plugins'));
  control = makeControl(join(data, 'control.json'), async (what, args) => {
    if (!win) throw new Error('the window is closed');
    const r = await win.webContents.executeJavaScript(`cockpit.control(${JSON.stringify(what)}, ${JSON.stringify(args)})`);
    if (r.error) throw new Error(r.error);
    return r.value;
  });
  nativeTheme.themeSource = 'dark';
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  serve(session.defaultSession);
  // The window may film itself and nothing else.
  session.defaultSession.setDisplayMediaRequestHandler((req, cb) => cb(req.frame === win?.webContents.mainFrame ? { video: req.frame } : {}));
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(['display-capture', 'clipboard-sanitized-write', 'fullscreen'].includes(permission)));
  createWindow();
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('before-quit', closeHidden);
app.on('will-quit', () => { control?.stop(); });
app.on('window-all-closed', () => app.quit());
