# Changelog

## 0.1.1
Fixed: video and small sound recordings stayed empty on computers whose sound output runs at 96 kHz. The app now always works at 48 kHz.
If an encoder refuses anyway, another one takes over; if none works, the app says so at once and leaves no empty file.

## 0.1.0
First version: song writer with silent check and repair, live performer, narrator, recorder (sound, music only, video), spectrum and waterfall, mixer, radio, quick WAV, and four model connections (OpenAI-compatible, Goblin, Claude API, Claude Code or Codex).
Every layer of a new song is measured, and one that is far too quiet or too loud is corrected. Broken instrument recordings are replaced by the nearest working one.
Control for AI agents on the same computer (off until turned on in Settings).
