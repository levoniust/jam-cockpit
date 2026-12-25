# Changelog

## 0.2.2
Parts are 4 or 8 bars. Models are told so, and a longer part they write is split, with a layer coming in halfway. "Shorten long parts" in the Songs window does the same for a copy of a song you have.

## 0.2.1
Claude Code and Codex: the app searches the usual install folders, checks that the program is there and signed in before it says "Connected", and explains what to do if not.
The instruments of a song you open are loaded in the background too.

## 0.2.0
New: the narrator has emotions. Models give every line a mood that fits, each narrator style has its own, and the option "Narrator emotion" sets one for the whole show, also for songs you already have. "Hear the narrator" lets you try it.
Perform starts right away: the narrator is recorded while a song is written or opened, not after you press Perform. Spoken lines are kept, so songs you had before start at once too.
New Songs window: save a copy, rename, add from a file or from text, remove, and remove or bring back the examples. The app opens with your last song.
Songs no longer start with a long stretch of only drums: models are told so, and an opening that is too bare is shortened and gets notes sooner.
A model that sends an empty answer is asked once more.

## 0.1.1
Fixed: video and small sound recordings stayed empty on computers whose sound output runs at 96 kHz. The app now always works at 48 kHz.
If an encoder refuses anyway, another one takes over; if none works, the app says so at once and leaves no empty file.

## 0.1.0
First version: song writer with silent check and repair, live performer, narrator, recorder (sound, music only, video), spectrum and waterfall, mixer, radio, quick WAV, and four model connections (OpenAI-compatible, Goblin, Claude API, Claude Code or Codex).
Every layer of a new song is measured, and one that is far too quiet or too loud is corrected. Broken instrument recordings are replaced by the nearest working one.
Control for AI agents on the same computer (off until turned on in Settings).
