// The only bridge between the window and the computer. Keys never cross it: the window sees whether a key exists, not the key.
const { contextBridge, ipcRenderer } = require('electron');
const call = (name) => (...args) => ipcRenderer.invoke('jam', name, ...args).then((r) => { if (r.error) throw new Error(r.error); return r.value; });
const listeners = new Map();
ipcRenderer.on('chat', (_e, id, event) => listeners.get(id)?.(event));
let next = 1;

contextBridge.exposeInMainWorld('jam', {
  info: call('info'),
  settings: call('settings'), saveSettings: call('saveSettings'),
  connections: call('connections'), saveConnection: call('saveConnection'), removeConnection: call('removeConnection'), models: call('models'), findLocal: call('findLocal'),
  // onEvent gets {text} and {thinking}. Resolves with {text, stop, usage}. The returned object can cancel.
  chat(request, onEvent) {
    const id = next++;
    listeners.set(id, onEvent);
    return { done: call('chat')(id, request).finally(() => listeners.delete(id)), cancel: () => ipcRenderer.send('chat-cancel', id) };
  },
  voices: call('voices'), speak: call('speak'), setSecret: call('setSecret'),
  songs: call('songs'), loadSong: call('loadSong'), saveSong: call('saveSong'), deleteSong: call('deleteSong'), renameSong: call('renameSong'), importSongs: call('importSongs'), exportCode: call('exportCode'), exportWav: call('exportWav'), measure: call('measure'), exportCancel: call('exportCancel'),
  recordStart: call('recordStart'), recordFinish: call('recordFinish'), recordChunk: (id, chunk) => ipcRenderer.send('record-chunk', id, chunk),
  control: call('control'),
  show: call('show'), openFolder: call('openFolder'), chooseFolder: call('chooseFolder'), openLink: call('openLink'), cacheSize: call('cacheSize'), clearCache: call('clearCache'), fullscreen: call('fullscreen'),
});
