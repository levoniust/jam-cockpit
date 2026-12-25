// settings.json holds everything except secrets. Secrets go to secrets.json, encrypted by the operating system's key store.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const read = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };
function write(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.part`, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(`${file}.part`, file);
}

export function makeSettings(dir, crypt) {
  const file = join(dir, 'settings.json'), secretFile = join(dir, 'secrets.json');
  let data = read(file, {});
  const stored = read(secretFile, {}), memory = {};
  return {
    all: () => data,
    set(patch) { data = { ...data, ...patch }; write(file, data); return data; },
    secret(name) {
      if (name in memory) return memory[name];
      if (!stored[name] || !crypt.isEncryptionAvailable()) return '';
      try { return crypt.decryptString(Buffer.from(stored[name], 'base64')); } catch { return ''; } // copied from another computer or account
    },
    hasSecret(name) { return !!this.secret(name); },
    // Returns false when this computer cannot store secrets safely: then it is kept until the app closes.
    setSecret(name, value) {
      delete memory[name];
      if (!value) { delete stored[name]; write(secretFile, stored); return true; }
      if (!crypt.isEncryptionAvailable()) { memory[name] = value; return false; }
      stored[name] = crypt.encryptString(value).toString('base64');
      write(secretFile, stored);
      return true;
    },
  };
}
