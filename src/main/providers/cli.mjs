// Claude Code or Codex already signed in on this computer. No API key: it uses that program's own plan and limits.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const asText = (messages) => messages.length === 1 ? messages[0].content : messages.map((m) => `<${m.role}>\n${m.content}\n</${m.role}>`).join('\n\n') + '\n\nAnswer the last user message.';
const quote = (a) => process.platform === 'win32' ? `"${String(a).replace(/"/g, '')}"` : a;

// Runs in an empty folder, with tools switched off: it only has to write text.
async function* run(command, args, input, signal) {
  const cwd = await mkdtemp(join(tmpdir(), 'jam-cockpit-'));
  // npm installs these as .cmd files on Windows, and those need a shell. All arguments are ours; the user's text goes through stdin.
  const win = process.platform === 'win32';
  const child = win ? spawn([command, ...args].map(quote).join(' '), { cwd, shell: true, windowsHide: true }) : spawn(command, args, { cwd });
  const stop = () => (win ? spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }) : child.kill());
  signal?.addEventListener('abort', stop, { once: true });
  let err = '', failed = null;
  child.on('error', (e) => { failed = e; });
  child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
  child.stdin.on('error', () => {});
  child.stdin.end(input);
  const closed = new Promise((r) => child.on('close', r));
  try {
    let buffer = '';
    child.stdout.setEncoding('utf8');
    for await (const d of child.stdout) {
      buffer += d;
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, i).trim(); buffer = buffer.slice(i + 1); if (line.startsWith('{')) yield JSON.parse(line); }
    }
    const code = await closed;
    if (signal?.aborted) throw Object.assign(new Error('stopped'), { name: 'AbortError' });
    if (failed?.code === 'ENOENT') throw new Error(`"${command}" was not found on this computer`);
    if (code) throw new Error(err.trim().split('\n').slice(-3).join(' ') || `"${command}" ended with code ${code}`);
  } finally {
    signal?.removeEventListener('abort', stop);
    if (child.exitCode === null && child.pid) stop();
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

export default {
  type: 'cli',
  label: 'Claude Code or Codex on this computer',
  help: 'Uses a program you are already signed in to. It counts against that plan\'s limits.',
  fields: [
    { key: 'program', label: 'Program', kind: 'choice', choices: ['claude', 'codex'], default: 'claude' },
    { key: 'path', label: 'Where it is (optional)', kind: 'text', placeholder: 'found by name' },
  ],
  models: async (c) => c.program === 'codex'
    ? [{ id: 'default', label: 'Codex (its default model)' }]
    : ['sonnet', 'opus', 'haiku', 'fable'].map((id) => ({ id, label: `Claude ${id[0].toUpperCase()}${id.slice(1)} (Claude Code)` })),
  async *chat(c, { model, system, messages, effort, signal }) {
    const command = c.path || c.program || 'claude';
    if (c.program === 'codex') {
      const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only', ...(model !== 'default' ? ['-m', model] : []), '-'];
      let usage = null;
      for await (const e of run(command, args, `${system}\n\n${asText(messages)}`, signal)) {
        if (e.type === 'item.completed' && e.item?.type === 'agent_message') yield { text: e.item.text };
        else if (e.type === 'item.completed') yield { thinking: ' ' };
        else if (e.type === 'turn.completed') usage = { input: e.usage?.input_tokens, output: e.usage?.output_tokens };
        else if (e.type === 'turn.failed' || e.type === 'error') throw new Error(e.error?.message ?? e.message ?? 'Codex failed');
      }
      yield { stop: 'end', usage };
      return;
    }
    // The instructions travel with the text on stdin: they are too long for a Windows command line.
    const args = ['-p', '--model', model, '--output-format', 'stream-json', '--include-partial-messages', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--disable-slash-commands',
      '--system-prompt', 'You write songs. Follow the instructions in the message and answer with text only.', ...(effort ? ['--effort', effort] : []), '--tools', ''];
    for await (const e of run(command, args, `${system}\n\n${asText(messages)}`, signal)) {
      const d = e.type === 'stream_event' && e.event?.type === 'content_block_delta' && e.event.delta;
      if (d?.type === 'text_delta') yield { text: d.text };
      else if (d) yield { thinking: ' ' };
      else if (e.type === 'result') {
        if (e.is_error) throw new Error(String(e.result ?? 'Claude Code failed').slice(0, 300));
        yield { stop: 'end', usage: { input: e.usage?.input_tokens, output: e.usage?.output_tokens } };
      }
    }
  },
};
