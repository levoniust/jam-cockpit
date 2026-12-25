# Model plugins

A plugin is one `.mjs` file in the plugins folder (**Models > plugins folder**). It is loaded when the app starts. It runs with the full rights of the app, so only install plugins you trust.

```js
export default {
  type: 'my-server',                 // unique
  label: 'My server',
  help: 'One or two sentences shown above the form.',
  fields: [                          // the form. kind: text | secret | choice
    { key: 'url', label: 'Address', kind: 'text', placeholder: 'http://localhost:1234' },
    { key: 'key', label: 'API key', kind: 'secret' },               // stored encrypted
    { key: 'size', label: 'Size', kind: 'choice', choices: ['small', 'large'], default: 'small' },
  ],

  // c holds the values of the form.
  async models(c) {
    return [{ id: 'model-1', label: 'Model 1' }];
  },

  // Yields { text } pieces, optional { thinking } signs of life, and at the end { stop, usage }.
  // stop: 'end', 'length' (ran into the token limit) or 'cut' (connection lost).
  async *chat(c, { model, system, messages, creativity, effort, maxTokens, signal }) {
    // messages: [{ role: 'user' | 'assistant', content: 'text' }, ...]
    // creativity: 0.4 to 1.1. effort: undefined, 'low', 'medium' or 'high'. signal: AbortSignal of the Cancel button.
    yield { text: 'title: ...' };
    yield { stop: 'end', usage: { input: 10, output: 200 } };
  },
};
```

Throw an `Error` with a message a person understands: it is shown as it is.

A field with `once: true` is not stored. Together with `async connect(c, { appName })`, which returns `{ secrets: { name: value }, name }`, it turns a one-time code into a stored secret called `pairing`. The Goblin plugin (`src/main/providers/goblin.mjs`) does this; the other three in that folder are good examples too.
