# BotLens plugins

Optional plugins for [BotLens](https://github.com/bearCzYT/botlens). BotLens itself ships only the core;
everything here is downloaded **on demand** from the *Plugins* tab. Nothing is bundled in advance.

| Plugin | What it adds |
|---|---|
| `transcribe` | Per-speaker transcription via any OpenAI-compatible Whisper endpoint (chunking, silence skipping, hallucination filter) |
| `report` | LLM meeting report (15 vendor presets incl. local models); long meetings are summarised in parts |
| `whisper-local` | One-click local Whisper server (whisper.cpp), SHA-256 verified, lives with the app |
| `captions` | Near-live captions in the voice room |
| `export-pdf` | PDF exporter |
| `export-email` | SMTP e-mail exporter |
| `export-webhook` | Slack / Teams / Discord webhook exporter |
| `action-items` | Extracts action items and decisions (JSON → Markdown), optional embed to a channel |
| `meeting-chat` | A chosen Discord channel where the bot answers questions from your transcripts and reports |
| `audio-post` | Mix-down of all speakers into one normalised WAV, optional silence shortening |

## How installation stays safe
`registry.json` lists every file of every plugin with its SHA-256. BotLens verifies each hash before writing
anything and again on every start; a mismatch refuses to load the plugin. Plugins run with full permissions of the app,
so only install plugins you trust. Source is plain CommonJS (no build step): what you read here is what runs.

## Writing a plugin
A plugin is a folder `plugins/<id>/` with `plugin.json` and `index.js` exporting `activate(ctx)` (and optionally `deactivate`).
See the existing plugins and the core repo's `docs/PLUGINS.md`. After changes run `npm run registry`, then `npm test`.

## License
[MIT](LICENSE)
