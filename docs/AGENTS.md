# For AI agents: working the app

The user turns this on in **Settings > Agents**. The app then listens on `http://127.0.0.1:4330` (this computer only) and writes the address and a fresh key to `control.json`:

- Windows: `%APPDATA%\Jam Cockpit\control.json`
- Linux: `~/.config/Jam Cockpit/control.json`
- macOS: `~/Library/Application Support/Jam Cockpit/control.json`

If the file is not there, ask the user to open the app and turn it on.

```bash
F="$HOME/.config/Jam Cockpit/control.json"
KEY=$(node -p "JSON.parse(require('fs').readFileSync('$F')).key")
curl -s http://127.0.0.1:4330/                                     # the list of requests, no key needed
curl -s -H "Authorization: Bearer $KEY" http://127.0.0.1:4330/state
```

## How to run a session

1. The user says what they want. Ask at most one question, or none.
2. `GET /guide` once. It explains the song format and what makes a song good.
3. Write the song yourself and send it with `POST /song {"text": "title: ..."}`. If the answer is `"ok": false`, fix every problem in the list and send it again. Or let the model connected in the app write it: `POST /write {"prompt": "..."}`.
4. `POST /play`, with `{"record": "video"}` if the user wants a recording. The music starts before the answer comes. Do not start it before the user is ready if they want to record it themselves.
5. For changes, take the text from `GET /song`, edit it and send it back. This needs `POST /stop` first if a show is running.

Errors come as `{"error": "..."}` with a sentence you can act on. `GET /state` shows the last lines of the app's log.
