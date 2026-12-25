import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { makeLibrary, makeRecordings, safeName } from '../../src/main/files.mjs';
import { newKey, readPairLink, signRequest } from '../../src/main/providers/goblin.mjs';
import anthropic from '../../src/main/providers/anthropic.mjs';
import { locate } from '../../src/main/providers/cli.mjs';
import openai from '../../src/main/providers/openai.mjs';
import { sse } from '../../src/main/providers/sse.mjs';
import { makeSampleCache } from '../../src/main/samples.mjs';
import { makeSettings } from '../../src/main/settings.mjs';

const temp = () => mkdtempSync(join(tmpdir(), 'jam-unit-'));
const servers = [];
after(() => servers.forEach((s) => s.close()));
const serve = async (fn) => { const s = createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => fn(q, r, b && JSON.parse(b))); }).listen(0, '127.0.0.1'); servers.push(s); await new Promise((r) => s.once('listening', r)); return `http://127.0.0.1:${s.address().port}`; };
const collect = async (it) => { const out = []; for await (const x of it) out.push(x); return out; };

test('Claude Code is found, or the message says how to get it', () => {
  const at = (...files) => ({ env: { PATH: '/a' }, home: '/h', platform: 'linux', exists: (f) => files.includes(f.replace(/\\/g, '/')) });
  assert.equal(locate({}, at('/h/.local/bin/claude')).replace(/\\/g, '/'), '/h/.local/bin/claude'); assert.equal(locate({ program: 'codex' }, at('/a/codex')).replace(/\\/g, '/'), '/a/codex');
  assert.throws(() => locate({}, at()), /not installed.*claude\.ai\/install.*sign in/s); assert.throws(() => locate({ path: '/x/claude' }, at()), /no program at/);
  assert.equal(locate({}, { ...at('/h/.local/bin/claude.exe'), platform: 'win32' }).replace(/\\/g, '/'), '/h/.local/bin/claude.exe');
});
test('events split in odd places', async () => {
  const bytes = Buffer.from('data: {"a":"é"}\r\n\r\n: note\ndata: x\ndata: y\n\ndata: [DONE]\n\n');
  assert.deepEqual(await collect(sse((async function* () { for (const b of bytes) yield Uint8Array.of(b); })())), ['{"a":"é"}', 'x\ny', '[DONE]']);
});
test('OpenAI-compatible: drops what the server refuses, separates thinking from text', async () => {
  const bodies = [];
  const url = await serve((q, r, b) => {
    if (q.url === '/v1/models') return r.end('{"data":[{"id":"m1"},{"id":"text-embedding-3"}]}');
    bodies.push(b); assert.equal(q.headers.authorization, 'Bearer k');
    if ('temperature' in b) { r.statusCode = 400; return r.end('{"error":"temperature is not supported"}'); }
    for (const d of [{ reasoning_content: 'hm' }, { content: 'he' }, { content: 'llo' }]) r.write(`data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`);
    r.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":4}}\n\ndata: [DONE]\n\n');
  });
  assert.deepEqual((await openai.models({ url, key: 'k' })).map((m) => m.id), ['m1']);
  const out = await collect(openai.chat({ url, key: 'k' }, { model: 'm1', system: 's', messages: [{ role: 'user', content: 'u' }], creativity: 0.8 }));
  assert.equal(out.filter((x) => x.text).map((x) => x.text).join(''), 'hello'); assert.equal(out[0].thinking, 'hm'); assert.deepEqual(out.at(-1), { stop: 'end', usage: { input: 3, output: 4 } }); assert.equal(bodies.length, 2);
});
test('OpenAI-compatible: errors are readable', async () => { await assert.rejects(openai.models({ url: 'http://127.0.0.1:9' }), /does not answer/); });
test('Claude: streams text, sends effort and no temperature', async () => {
  let body, headers;
  const url = await serve((q, r, b) => {
    body = b; headers = q.headers; r.setHeader('content-type', 'text/event-stream');
    for (const e of [{ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 5, output_tokens: 0 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hey' } }, { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }, { type: 'message_stop' }]) r.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    r.end();
  });
  const out = await collect(anthropic.chat({ url, key: 'k' }, { model: 'claude-opus-5-6', system: 's', messages: [{ role: 'user', content: 'u' }], creativity: 1, effort: 'low' }));
  assert.equal(out[0].text, 'hey'); assert.equal(out.at(-1).stop, 'end'); assert.deepEqual(body.output_config, { effort: 'low' }); assert.ok(!('temperature' in body)); assert.ok(JSON.stringify(headers).includes('k'));
});
test('Goblin: signatures and pairing links', () => {
  const key = newKey(), [id, ts, nonce, sig] = signRequest(key, 'host1', 'GET', '/api/models').split('.');
  assert.equal(id, createHash('sha256').update(Buffer.from(key.x, 'base64url')).digest('hex').slice(0, 16));
  assert.ok(verify(null, Buffer.from(`goblin-req1|host1|GET|/api/models|${ts}|${nonce}`), createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: key.x } }), Buffer.from(sig, 'base64url')));
  const link = `goblin://pair/${Buffer.from(JSON.stringify({ v: 1, id: 'a', n: 'Box', h: ['10.0.0.1:8200'], c: 'ff', k: 'code' })).toString('base64url')}`;
  assert.deepEqual(readPairLink(`  ${link}\n`), { host: { id: 'a', name: 'Box', pin: 'ff', addrs: ['10.0.0.1:8200'] }, code: 'code' });
  assert.throws(() => readPairLink('https://x'), /pairing link/);
});
test('settings never hold a secret in the open', () => {
  const dir = temp(), crypt = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from([...s].reverse().join('')), decryptString: (b) => [...b.toString()].reverse().join('') };
  const s = makeSettings(dir, crypt); s.set({ a: 1 }); assert.ok(s.setSecret('k', 'topsecret'));
  assert.equal(makeSettings(dir, crypt).secret('k'), 'topsecret'); assert.equal(makeSettings(dir, crypt).all().a, 1);
  for (const f of readdirSync(dir)) assert.ok(!readFileSync(join(dir, f), 'utf8').includes('topsecret'));
  const none = makeSettings(temp(), { isEncryptionAvailable: () => false }); assert.equal(none.setSecret('k', 'v'), false); assert.equal(none.secret('k'), 'v');
});
test('samples: downloaded once, only from known hosts, no half files', async () => {
  let n = 0; const dir = temp(), c = makeSampleCache(dir, async () => { n++; return new Response('abc'); }), get = (u) => c.handle({ url: u });
  const [a] = await Promise.all([get('jamcache://strudel.b-cdn.net/a.wav'), get('jamcache://strudel.b-cdn.net/a.wav')]);
  assert.equal(await a.text(), 'abc'); await get('jamcache://strudel.b-cdn.net/a.wav'); assert.equal(n, 1); assert.equal((await get('jamcache://evil.example/a')).status, 403); assert.equal((await c.size()).files, 1);
  const bad = makeSampleCache(temp(), async () => new Response('', { status: 404 })); assert.equal((await bad.handle({ url: 'jamcache://strudel.b-cdn.net/x' })).status, 404); assert.equal((await bad.size()).files, 0);
});
test('songs: names are safe, nothing is overwritten by accident, no way out of the folder', async () => {
  assert.equal(safeName('../a:b/c?'), 'a b c'); assert.equal(safeName('CON'), 'CON_'); assert.equal(safeName(''), 'Untitled');
  const dir = temp(), lib = makeLibrary(() => dir, new URL('../../songs', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
  const a = await lib.save('Hi', 'title: Hi'), b = await lib.save('Hi', 'title: Hi 2'); assert.notEqual(a, b); await lib.save('Hi', 'title: Hi 3', a); assert.equal(await lib.load(a), 'title: Hi 3');
  const c = await lib.rename(b, 'New/name', 'title: New/name'); assert.equal(c, 'New name.jam'); assert.deepEqual((await lib.list()).filter((s) => !s.builtin).map((s) => s.title).sort(), ['Hi 3', 'New/name']); await assert.rejects(lib.rename('../x.jam', 'y', 'z'));
  assert.equal((await lib.list()).filter((s) => s.builtin).length, 3); await assert.rejects(lib.load('../x.jam')); await assert.rejects(lib.load('/etc/passwd'));
});
test('recordings: header fits the sound, a thrown away one is gone', async () => {
  const dir = temp(), r = makeRecordings(() => dir), a = await r.start({ title: 'x', ext: 'wav', rate: 48000 });
  for (let i = 0; i < 5; i++) r.write(a.id, new Uint8Array(400).fill(i)); const { path } = await r.finish(a.id), b = readFileSync(path);
  assert.equal(b.length, 2044); assert.equal(b.readUInt32LE(40), 2000); assert.equal(b.readUInt32LE(4), 2036); assert.equal(b[44], 0); assert.equal(b.at(-1), 4);
  const c = await r.start({ title: 'x', ext: 'wav', rate: 48000 }); assert.notEqual(c.path, path); await r.finish(c.id, true); assert.ok(!existsSync(c.path)); await assert.rejects(r.start({ title: 'x', ext: 'exe' }));
});
