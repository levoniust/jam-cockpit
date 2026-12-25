// Goblin (github.com/levoniust/goblin): every model on your own computers, through one pairing.
// Requests are signed with this app's own key, and each computer's certificate is pinned. Only model endpoints are called.
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import http from 'node:http';
import tls from 'node:tls';
import { chatOpenAI } from './openai.mjs';

const b64 = (b) => Buffer.from(b).toString('base64url');
const memberId = (pub) => createHash('sha256').update(pub).digest('hex').slice(0, 16);

export function readPairLink(link) {
  const m = String(link).trim().match(/^goblin:\/\/pair\/([\w-]+)=*$/);
  if (!m) throw new Error('that is not a pairing link. It starts with goblin://pair/');
  let p;
  try { p = JSON.parse(Buffer.from(m[1], 'base64url').toString()); } catch { throw new Error('the pairing link is damaged. Copy all of it'); }
  if (!p.id || !p.c || !p.k || !Array.isArray(p.h)) throw new Error('the pairing link is not complete');
  return { host: { id: p.id, name: p.n, pin: p.c, addrs: p.h }, code: p.k };
}

export function newKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  return { d: privateKey.export({ format: 'jwk' }).d, x: b64(pub), id: memberId(pub) };
}
export function signRequest(key, target, method, uri, now = Date.now(), nonce = b64(randomBytes(9))) {
  const priv = createPrivateKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', d: key.d, x: key.x } });
  return [key.id, now, nonce, b64(sign(null, Buffer.from(['goblin-req1', target, method, uri, now, nonce].join('|')), priv))].join('.');
}

function dial(addr, pin, ms = 4000) {
  return new Promise((resolve, reject) => {
    const u = new URL(`https://${addr}`);
    const socket = tls.connect({ host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port || 443), rejectUnauthorized: false, timeout: ms });
    const fail = (e) => { socket.destroy(); reject(e); };
    socket.once('timeout', () => fail(new Error('no answer')));
    socket.once('error', fail);
    socket.once('secureConnect', () => {
      // Self-signed on purpose: what counts is that it is the certificate from the pairing link. Nothing is sent before this check.
      const seen = createHash('sha256').update(socket.getPeerCertificate().raw).digest('hex');
      if (seen !== pin) return fail(new Error('this computer has another certificate than the paired one'));
      socket.setTimeout(0);
      socket.removeListener('error', fail);
      resolve(socket);
    });
  });
}
async function open(host) {
  let last = new Error('no address known');
  for (const a of host.addrs ?? []) try { return await dial(a, host.pin); } catch (e) { last = e; }
  throw new Error(`${host.name} does not answer (${last.code ?? last.message})`);
}

// A signed request for `host`: straight to it, or through the paired computer's relay.
async function call(state, host, path, { method = 'GET', headers = {}, body, signal } = {}) {
  let socket, uri = path;
  try { socket = await open(host); } catch (e) {
    if (host.id === state.host.id) throw e;
    socket = await open(state.host);
    uri = `/relay/${host.id}${path}`;
  }
  return new Promise((resolve, reject) => {
    const req = http.request({ createConnection: () => socket, method, path: uri, signal, headers: { host: 'goblin', connection: 'close', ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}), 'x-goblin-auth': signRequest(state.key, host.id, method, path) } }, (res) => {
      resolve({
        ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, body: res,
        async text() { let s = ''; res.setEncoding('utf8'); for await (const c of res) s += c; return s; },
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}
async function get(state, host, path) {
  const res = await call(state, host, path, { signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error('this app is no longer paired with the network. Pair it again');
  if (!res.ok) throw new Error(`${host.name}: HTTP ${res.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
}
const state = (c) => { if (!c.pairing) throw new Error('not paired yet: paste a pairing link'); return JSON.parse(c.pairing); };
const hostsOf = async (s) => {
  const net = await get(s, s.host, '/api/network');
  return net.hosts.filter((h) => h.online || h.id === s.host.id);
};

export default {
  type: 'goblin',
  label: 'Goblin network',
  help: 'Run "goblin pair" on one of your computers and paste the link here (it is valid for 10 minutes). Goblin has one kind of access: a paired app may do everything on the network. This app only lists and uses models, and its key is stored encrypted. You can remove it in Goblin at any time.',
  fields: [{ key: 'link', label: 'Pairing link', kind: 'text', placeholder: 'goblin://pair/...', once: true }],
  // Turns the one-time link into a stored secret.
  async connect(c, { appName }) {
    const { host, code } = readPairLink(c.link), key = newKey(), s = { host, key };
    const res = await call(s, host, '/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: appName, pub: key.x }), signal: AbortSignal.timeout(20000) });
    const text = await res.text();
    if (!res.ok) throw new Error(`pairing failed: ${text.trim().slice(0, 200) || res.status}. A link works once and for 10 minutes`);
    return { secrets: { pairing: JSON.stringify(s) }, name: `Goblin (${host.name})` };
  },
  async models(c) {
    const s = state(c), hosts = await hostsOf(s);
    const lists = await Promise.allSettled(hosts.map(async (h) => {
      // Right after pairing, the other computers need a few seconds to hear about this app.
      for (let i = 0; ; i++) try { return await get(s, h, '/api/models'); } catch (e) { if (i === 3 || !/no longer paired/.test(e.message)) throw e; await new Promise((r) => setTimeout(r, 2000)); }
    }));
    const out = [];
    lists.forEach((r, i) => {
      if (r.status !== 'fulfilled') return;
      for (const server of r.value ?? []) {
        if (server.alias_of || !(server.up || server.startable)) continue;
        for (const m of server.models ?? []) out.push({ id: `${hosts[i].id}/${encodeURIComponent(server.name)}/${m.id}`, label: `${m.id} on ${hosts[i].name}`, note: server.up ? '' : 'starts when used' });
      }
    });
    if (!out.length && lists.every((r) => r.status === 'rejected')) throw lists[0].reason;
    return out;
  },
  async *chat(c, req) {
    const s = state(c), [hostId, server, ...rest] = req.model.split('/');
    const host = (await hostsOf(s)).find((h) => h.id === hostId);
    if (!host) throw new Error('that computer is not online');
    yield* chatOpenAI((path, init) => call(s, host, `/api/llm/${server}/v1${path}`, init), { ...req, model: rest.join('/') });
  },
};
