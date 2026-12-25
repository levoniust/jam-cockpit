// Lets another program on this computer, such as an AI agent, work the app. Off until the user turns it on.
// It listens on this computer only, and every request but the short help needs the key from control.json, which only this user can read.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { rmSync, writeFileSync } from 'node:fs';

export const ROUTES = {
  'GET /guide': ['guide', 'how to write a song yourself (plain text)'],
  'GET /state': ['state', 'what is playing, the last log lines, whether a model is connected'],
  'GET /songs': ['songs', 'all songs'],
  'GET /song': ['song', 'the text of the open song'],
  'POST /song': ['putSong', '{"text": "..."} checks, saves and opens a song you wrote. Problems come back as a list: fix them and send it again'],
  'POST /open': ['open', '{"title": "..."} opens a song'],
  'POST /write': ['write', '{"prompt": "...", "minutes": 3} the connected model writes a song and opens it. Answers when it is ready (about a minute)'],
  'POST /change': ['change', '{"prompt": "..."} the connected model changes the open song'],
  'POST /play': ['play', '{"record": "audio" | "video" | "music" | null, "part": 1} starts the show. Answers when the music starts'],
  'POST /stop': ['stop', 'stops the show and the radio'],
  'POST /radio': ['radio', '{"on": true, "prompt": "..."}'],
  'POST /export': ['export', 'saves the open song as a WAV file without playing it'],
};
const HELP = `Jam Cockpit, control for agents. Send "Authorization: Bearer KEY" with the key from control.json, and JSON bodies.\n\n${Object.entries(ROUTES).map(([r, [, t]]) => `${r.padEnd(13)} ${t}`).join('\n')}\n`;

export function makeControl(file, run) {
  let server = null;
  const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
  const stop = async () => { rmSync(file, { force: true }); const s = server; server = null; if (s) await new Promise((r) => { s.close(r); s.closeAllConnections(); }); };
  return {
    stop,
    async start(port = 4330) {
      await stop();
      const key = randomBytes(24).toString('base64url');
      const s = createServer({ requestTimeout: 30_000 }, async (req, res) => {
        const send = (code, body) => { const plain = typeof body === 'string'; res.writeHead(code, { 'content-type': plain ? 'text/plain; charset=utf-8' : 'application/json', 'x-content-type-options': 'nosniff' }); res.end(plain ? body : `${JSON.stringify(body, null, 1)}\n`); };
        try {
          // Web pages must not get in: no browser origin, and no other host name that points here.
          if (req.headers.origin || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) return send(403, { error: 'not allowed' });
          const path = req.url.split('?')[0], route = ROUTES[`${req.method} ${path}`];
          if (req.method === 'GET' && path === '/') return send(200, HELP);
          if (!same(req.headers.authorization ?? '', `Bearer ${key}`)) return send(401, { error: 'wrong or missing key: see control.json' });
          if (!route) return send(404, { error: 'unknown request. GET / lists them' });
          let body = '';
          for await (const d of req) { body += d; if (body.length > 200_000) return send(413, { error: 'too long' }); }
          let args;
          try { args = body.trim() ? JSON.parse(body) : {}; } catch { return send(400, { error: 'the body is not valid JSON' }); }
          if (!args || typeof args !== 'object' || Array.isArray(args)) return send(400, { error: 'the body must be a JSON object' });
          send(200, await run(route[0], args));
        } catch (e) { if (!res.headersSent) send(409, { error: String(e?.message ?? e) }); }
      });
      s.requestTimeout = 0; // writing a song takes a while
      await new Promise((resolve, reject) => { s.once('error', (e) => reject(new Error(e.code === 'EADDRINUSE' ? `port ${port} is in use` : e.message))); s.listen(port, '127.0.0.1', resolve); });
      server = s;
      const url = `http://127.0.0.1:${s.address().port}`;
      writeFileSync(file, JSON.stringify({ url, key }, null, 2), { mode: 0o600 });
      return { url, file };
    },
  };
}
