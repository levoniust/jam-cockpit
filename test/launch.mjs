// Starts the real app with its own data folder, always muted.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electron from 'electron';
import { _electron } from 'playwright-core';

export async function launch({ data = mkdtempSync(join(tmpdir(), 'jam-test-')), exe, env = {} } = {}) {
  const app = await _electron.launch({ executablePath: exe ?? electron, args: [...(exe ? [] : ['.']), '--mute', `--data=${data}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env: { ...process.env, ...env } });
  const page = await app.firstWindow(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url}`); });
  await page.waitForFunction(() => window.cockpit, null, { timeout: 20000 }).catch(async (e) => { await app.close(); throw new Error(`the window did not start: ${errors.join(' | ') || e.message}`); });
  return { app, page, errors, data };
}
