# Protocol Droid

**Record meetings in Obsidian, crash-safe, and turn them into a transcript with speakers — on your computer, with no cloud and no account.**

Protocol Droid records a meeting in short pieces straight to disk, shows the recording quality live, and recovers the recording if Obsidian or the device crashes. On the desktop it can then transcribe the recording locally and label who spoke. It runs on desktop and on iOS (`isDesktopOnly: false`); the core recording needs no other plugin.

This is a development version (0.2.0 in preparation): it is not yet in the community store.

## What it does

- **Record.** One tap starts a meeting: a folder with a note, the audio in short pieces (`.m4a`, 48 kbit/s, `audio/mp4`), and a manifest (`aufnahme.json`) that lets an interrupted recording be recovered. Title, announcement and the recording folder are set in the panel; the command "Start/stop" uses the panel's draft.
- **See the quality while you record.** Level, noise, too-quiet speech and gaps are shown with icon and word, never by colour alone. Desktop: a small voice-activity model (Silero) decides what counts as speech.
- **Import** an existing audio file from the vault or from disk; it becomes a meeting like a recording.
- **Transcribe (desktop).** "Transcribe meeting" runs speech recognition and speaker separation locally and writes `transkript.json` next to the note; the Meetings tab shows it as time · person N · text. By default it starts by itself after a recording or import once the models are loaded.
- **Live text (desktop, optional, off by default).** While recording, a rough text can appear phrase by phrase. It is volatile and never saved; the transcript stays the truth. On the measured computer it lags by 5 seconds or more with the processor models and makes the recording display stutter with the graphics models, so it is off; for live captions use the audio-ui plugin.
- **iPhone.** Recording, import and recovery work; transcription is done on the desktop ("Transcription runs on the desktop").

## Models and licences

Models are downloaded once, after you confirm, into Obsidian's own cache outside the vault (never synced). Nothing else in the plugin touches the network; a network guard in the worker blocks everything else (measured in the real renderer).

| Set | Used for | Licence |
|---|---|---|
| runtime | ONNX runtime in a worker (`@huggingface/transformers`, `onnxruntime-web`) | AGPL-3.0-or-later (bundles Apache-2.0 and MIT parts) |
| diarization | speaker separation: `pyannote-segmentation-3.0` (MIT), WeSpeaker ResNet34-LM | MIT, **CC BY 4.0** |
| vad | Silero VAD v5 | MIT |
| asr-* | Whisper `base`, `small`, `large-v3-turbo` (ONNX conversions by `onnx-community`) | MIT (OpenAI Whisper) |

**Attribution:** includes the speaker model WeSpeaker ResNet34-LM (CC BY 4.0).

Defaults (measured on one machine, M5; the M1 is still to be measured): with WebGPU `large-v3-turbo`, otherwise `base`. A 60-minute meeting took about 9 minutes, a 90-minute one about 14 minutes, peak memory about 4 GB. Longer recordings than 90 minutes are refused with a hint (the longest measured length). Quality of the transcript on real meetings will be worse than on the synthetic test corpus.

## Sync

Obsidian Sync only transfers audio files if you switch on "Sync audio" (Settings → Sync → Selective sync) on both devices. Recordings made on the iPhone arrive on the desktop as `.m4a` and can then be transcribed there.

## Install (development)

Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/protocol-droid/`. Needs Obsidian 1.11.4 or newer.

## Development

`npm run gate` lints, type-checks, tests, builds and verifies the model manifest. Measurements run in a second Obsidian instance (`npm run smoke:gui`, see `scripts/`). The test corpus for measurements is synthetic, assembled from single utterances of [VoxPopuli](https://huggingface.co/datasets/facebook/voxpopuli) (CC0); `tools/corpus/` rebuilds it.

## Licence

[AGPL-3.0-or-later](LICENSE), documentation under [CC BY-SA 4.0](LICENSE-DOCS).
