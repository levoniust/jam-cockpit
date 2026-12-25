# Jam Cockpit

Describe a song. A model on your own computer writes it, and then you watch it being **typed and played live** as [Strudel](https://strudel.cc) code, with a narrator and a waterfall. Record the show as sound or as video.

![A show in progress](docs/show.png)

## What it does

- **Writes songs** with the model you choose. Every layer is tested in silence first. Mistakes go back to the model until the song works.
- **Performs them**: each change is typed on screen and comes in exactly on the bar line. Click a part to jump to it, or move the mixer while it plays.
- **Speaks**: a narrator announces the parts, with your computer's own voice or any speech server with the OpenAI API. The music steps back while it talks. It has 15 moods, chosen by the model line by line or by you. Higgs speech models and models that take instructions act them out; other voices change speed, and pitch where they can.
- **Records** sound (WAV or a small file), music without the voice, or video with sound. The volume and mute buttons do not affect recordings.
- **Changes songs**: "make it faster and add an organ".
- **Radio**: song after song. The next one is written while this one plays.
- **Quick WAV**: renders a five-minute song in well under a minute.
- **Agents welcome**: Claude Code, Codex or any other agent on your computer can write songs and run the show. Off until you turn it on: [docs/AGENTS.md](docs/AGENTS.md).
- **Free play**: the editor is a normal Strudel editor. Type and press Ctrl+Enter.

It comes with three songs, so it also works without any model. Sounds are downloaded the first time they are used and work without internet after that.

## Connect a model

Click **Models**.

| Connection | For |
|---|---|
| OpenAI-compatible server | llama.cpp, Ollama, LM Studio, vLLM, OpenRouter, OpenAI. *Look for running model servers* finds the local ones |
| Goblin network | Every model on your own computers through [Goblin](https://github.com/levoniust/goblin). Run `goblin pair` and paste the link |
| Claude (Anthropic API) | An API key, billed per use |
| Claude Code or Codex on this computer | A program you are already signed in to. It uses that plan's limits |

A 30B local model writes a good song in about a minute. You can add your own kind of connection with one file: [docs/PLUGINS.md](docs/PLUGINS.md).

## Install

Download the installer or the zip for Windows, or the AppImage for Linux, from the releases page. The files are not signed, so Windows shows a warning the first time.

From source you need Node 22 or newer:

```
npm install
npm start
```

If npm says it blocked install scripts, run `node node_modules/electron/install.js` and `node node_modules/esbuild/install.js` once.

## Songs are text files

A `.jam` file has named layers, a list of parts and an ending. Songs live in `Music/Jam Cockpit/songs`, and every new one is saved there by itself. The **Songs** window opens, adds, copies, renames and removes them. See [docs/SONGS.md](docs/SONGS.md).

## Privacy and safety

- The app talks only to the models and speech server you connect, and to the servers that hold Strudel's sounds.
- Keys are stored encrypted by your operating system and never reach the window that runs the music.
- Strudel code is JavaScript. Songs from models and files are checked for anything that is not music, and the window that runs them has no access to files or keys. The code you type yourself is not checked.
- Pairing with Goblin gives this app the same rights as any other paired app. It only lists and uses models. Remove it in Goblin at any time.

## Development

`npm test` runs the quick tests. `npm run test:app` runs the real app, muted, from start to end. `node test/write.mjs --url=http://localhost:11434/v1` lets a real model write a song.

## License

[AGPL-3.0-or-later](LICENSE), like Strudel, which makes all the music.
