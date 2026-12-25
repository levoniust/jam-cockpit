// Claude through Anthropic's own SDK. Current models take no temperature; "effort" is the control, and thinking is always on.
import Anthropic from '@anthropic-ai/sdk';

const client = (c) => new Anthropic({ apiKey: c.key || null, authToken: null, ...(c.url ? { baseURL: c.url } : {}) });
const explain = (e) => {
  if (e instanceof Anthropic.APIUserAbortError) return Object.assign(new Error('stopped'), { name: 'AbortError' });
  if (e instanceof Anthropic.AuthenticationError) return new Error('the API key was not accepted');
  if (e instanceof Anthropic.RateLimitError) return new Error('too many requests, or the limit is reached. Try again later');
  if (e instanceof Anthropic.APIConnectionError) return new Error(`cannot reach the Claude API (${e.message})`);
  return e;
};

export default {
  type: 'anthropic',
  label: 'Claude (Anthropic API)',
  help: 'Needs an API key from the Claude Console. Requests are billed to that account.',
  fields: [
    { key: 'key', label: 'API key', kind: 'secret' },
    { key: 'url', label: 'Other address (optional)', kind: 'text', placeholder: 'https://api.anthropic.com' },
  ],
  async models(c) {
    if (!c.key) throw new Error('add an API key first');
    try {
      const out = [];
      for await (const m of client(c).models.list({ limit: 100 })) out.push({ id: m.id, label: m.display_name ?? m.id });
      return out;
    } catch (e) { throw explain(e); }
  },
  async *chat(c, { model, system, messages, effort, maxTokens = 16000, signal }) {
    if (!c.key) throw new Error('add an API key first');
    try {
      const stream = client(c).messages.stream({
        model, system, messages, max_tokens: maxTokens,
        ...(effort && !/haiku-4|sonnet-4-5/.test(model) ? { output_config: { effort } } : {}),
      }, { signal });
      for await (const e of stream) {
        if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') yield { text: e.delta.text };
        else if (e.type === 'content_block_start' && e.content_block.type === 'thinking') yield { thinking: ' ' };
      }
      const m = await stream.finalMessage();
      if (m.stop_reason === 'refusal') throw new Error('the model declined this request');
      yield { stop: m.stop_reason === 'max_tokens' ? 'length' : 'end', usage: { input: m.usage.input_tokens, output: m.usage.output_tokens } };
    } catch (e) { throw explain(e); }
  },
};
