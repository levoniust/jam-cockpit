// Any server that speaks the OpenAI chat API: llama.cpp, vLLM, Ollama, LM Studio, a Goblin gateway, OpenRouter, OpenAI itself.
import { sse } from './sse.mjs';

const clean = (url) => { const u = String(url ?? '').trim().replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, ''); return /\/v\d+$/.test(u) ? u : `${u}/v1`; };
const official = (url) => /^https:\/\/api\.openai\.com\//.test(url);

// send(path, {method, headers, body, signal}) -> {ok, status, body: async iterable of bytes, text()}
export async function listOpenAI(send) {
  const res = await send('/models', { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = JSON.parse(await res.text());
  return (j.data ?? j.models ?? []).map((m) => ({ id: m.id ?? m.name, label: m.id ?? m.name })).filter((m) => m.id && !/embed|whisper|tts|dall-e|rerank|moderation|transcribe|realtime/i.test(m.id));
}

export async function* chatOpenAI(send, { model, system, messages, creativity, effort, maxTokens = 16000, signal, isOfficial = false }) {
  const body = { model, stream: true, stream_options: { include_usage: true }, messages: [{ role: 'system', content: system }, ...messages] };
  if (isOfficial) { body.max_completion_tokens = maxTokens; if (effort) body.reasoning_effort = effort; }
  else { body.max_tokens = maxTokens; if (creativity != null) body.temperature = creativity; if (effort) body.reasoning_effort = effort; }
  const optional = ['stream_options', 'temperature', 'reasoning_effort', 'max_tokens', 'max_completion_tokens'];
  let res;
  for (;;) {
    res = await send('/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
    if (res.ok) break;
    const text = await res.text();
    // Servers differ in what they accept. Drop the setting it complains about and ask again.
    const bad = [400, 422].includes(res.status) && optional.find((k) => k in body && text.includes(k));
    if (!bad) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    if (bad === 'max_tokens' && text.includes('max_completion_tokens')) body.max_completion_tokens = maxTokens;
    delete body[bad];
  }
  let stop = null, usage = null;
  for await (const data of sse(res.body)) {
    if (data === '[DONE]') break;
    const j = JSON.parse(data);
    if (j.error) throw new Error(j.error.message ?? JSON.stringify(j.error));
    if (j.usage) usage = { input: j.usage.prompt_tokens, output: j.usage.completion_tokens };
    const c = j.choices?.[0];
    if (!c) continue;
    const thinking = c.delta?.reasoning_content ?? c.delta?.reasoning;
    if (thinking) yield { thinking };
    if (c.delta?.content) yield { text: c.delta.content };
    if (c.finish_reason) stop = c.finish_reason;
  }
  yield { stop: stop === 'length' ? 'length' : stop ? 'end' : 'cut', usage };
}

const sender = (c) => {
  const base = clean(c.url);
  return async (path, init = {}) => {
    try {
      return await fetch(base + path, { ...init, headers: { ...init.headers, ...(c.key ? { authorization: `Bearer ${c.key}` } : {}) } });
    } catch (e) {
      if (init.signal?.aborted && e.name === 'AbortError') throw e;
      throw new Error(`${base} does not answer (${e.cause?.code ?? e.message})`);
    }
  };
};

export default {
  type: 'openai',
  label: 'OpenAI-compatible server',
  help: 'llama.cpp, Ollama, LM Studio, vLLM, a Goblin gateway, OpenRouter, OpenAI. Paste the address; a key only if the server asks for one.',
  fields: [
    { key: 'url', label: 'Address', kind: 'text', placeholder: 'http://localhost:11434/v1' },
    { key: 'key', label: 'API key (optional)', kind: 'secret' },
  ],
  models: (c) => listOpenAI(sender(c)),
  chat: (c, req) => chatOpenAI(sender(c), { ...req, isOfficial: official(clean(c.url)) }),
};
