# Protocol Droid

> 🇬🇧 English · [🇩🇪 Deutsch](README.de.md)

**Record meetings in Obsidian, crash-safe, and turn them into a transcript with speakers — on your computer, with no cloud and no account.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE) [![Docs: CC BY-SA 4.0](https://img.shields.io/badge/docs-CC%20BY--SA%204.0-lightgrey.svg)](LICENSE-DOCS) [![Release](https://img.shields.io/gitea/v/release/jkaindl/protocol-droid?gitea_url=https%3A%2F%2Fgit.jkaindl.de&label=release)](https://git.jkaindl.de/jkaindl/protocol-droid/releases) ![Platform](https://img.shields.io/badge/platform-Obsidian%201.16.2%2B%20·%20desktop%20%26%20mobile-7c3aed)

Protocol Droid records a meeting in short pieces straight to disk, shows the recording quality live, and recovers the recording if Obsidian or the device crashes. On the desktop it can then transcribe the recording locally and label who spoke. It runs on desktop and on iOS (`isDesktopOnly: false`); the core recording needs no other plugin.

<img src="https://git.jkaindl.de/jkaindl/protocol-droid/raw/branch/main/docs/images/hero.png" alt="The Obsidian window during a recording: the file explorer on the left, a note in the middle and on the right the Protocol Droid panel with the meeting title, the running time, the level bar and the line No issues detected under Recording quality" width="600">

This is a development version; it is not in the community store yet.

## Features

- **Record.** One tap starts a meeting: a folder with a note, the audio in short pieces (`.m4a`, 48 kbit/s, `audio/mp4`), and a manifest (`aufnahme.json`) that lets an interrupted recording be recovered. Title, announcement and the recording folder are set in the panel and the settings; the command "Start or stop recording" uses the panel's draft.
- **See the quality while you record.** Level, noise, too-quiet speech and gaps are shown with icon and word, never by colour alone. Desktop: a small voice-activity model (Silero) decides what counts as speech.
- **Import** an existing audio file from the vault or from disk; it becomes a meeting like a recording.
- **Transcribe (desktop).** "Transcribe meeting" runs speech recognition and speaker separation locally and writes `transkript.json` next to the note; the Meetings tab shows it as time · person N · text. By default it starts by itself after a recording or import once the models are loaded.
- **Live text (desktop, optional, off by default).** While recording, a rough text can appear phrase by phrase. It is volatile and never saved; the transcript stays the truth. On the measured computer it lags by 5 seconds or more with the processor models and makes the recording display stutter with the graphics models, so it is off; for live captions use the audio-ui plugin.
- **iPhone.** Recording, import and recovery work; transcription is done on the desktop ("Transcription runs on the desktop").

<img src="https://git.jkaindl.de/jkaindl/protocol-droid/raw/branch/main/docs/images/meetings.png" alt="The Meetings tab with three meetings, newest first: Weekly sync with the stage Transcribed and the buttons Transcribe again and Read transcript, Design review and an imported Planning workshop with the stage Recorded and the button Transcribe" width="400">
<img src="https://git.jkaindl.de/jkaindl/protocol-droid/raw/branch/main/docs/images/transcript.png" alt="The transcript of the Weekly sync meeting: one line per passage with the time, Person 1 or Person 2 and the text" width="500">

## Requirements

- **Obsidian 1.16.2 or newer**, desktop or mobile (iOS). Recording, import and recovery work on both; transcription and live text are desktop-only.
- **A microphone** that Obsidian is allowed to use. The first recording asks for the permission.
- **Recording is measured on macOS and iPhone only.** The plugin records `audio/mp4` (`.m4a`) and falls back to WebM where the platform does not offer it; on Windows, Linux and Android neither the choice of format nor the duration of the file has been measured yet, and Obsidian treats a `.webm` file as a video (Obsidian Sync only transfers it if video sync is on).
- **For transcription (desktop):** a one-time download of the models you confirm in the settings. The default speech recognition model needs a graphics card (WebGPU) for speed; without one the plugin starts with the smaller `Base` model. How much space each model set takes is listed in the settings and in [Reference](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/reference.md).

## Install

Protocol Droid is not in the Obsidian community store yet: that is intentional, no submission has been made.

### Community plugins

Not available (see above). Use one of the two ways below.

### Manual

Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://git.jkaindl.de/jkaindl/protocol-droid/releases) and copy them into `<vault>/.obsidian/plugins/protocol-droid/`, then enable the plugin under *Settings* → *Community plugins*.

### From source

```bash
git clone https://git.jkaindl.de/jkaindl/protocol-droid
cd protocol-droid && npm install && npm run build
# main.js manifest.json styles.css → <vault>/.obsidian/plugins/protocol-droid/
```

## Usage

1. Click the **microphone icon** in the ribbon (tooltip "Open Protocol Droid") or run the command "Open meeting recorder". The view (*Meeting recorder*) has two tabs: *Recording* and *Meetings*.
2. In *Recording*, type a meeting title, tick **Recording announced** once everyone present knows about the recording, and press **Start recording**. Allow the microphone when Obsidian asks.
3. Watch the level bar and the *Recording quality* list. **Pause** and **Resume** pause the recording; **Stop and save** ends it. The status bar shows "Recording 12:34" while it runs; a click on it opens the view.
4. After saving, **Open note** opens the meeting note. It sits in a folder of its own under the recordings folder, next to `aufnahme.m4a` and `aufnahme.json`.
5. To import audio instead, use the commands "Import audio from the vault" and "Import audio file", or the buttons under *Import* in the *Meetings* tab.
6. On the desktop, download the models once (*Settings* → *Protocol Droid* → *Models* → **Download what is missing**), then press **Transcribe** in the *Meetings* tab or run "Transcribe meeting" from a meeting note. **Read transcript** shows the result.
7. After a crash, run "Recover unfinished recordings"; Obsidian also reminds you with a notice when it finds one at start.

Commands, as they appear in the command palette (prefixed with "Protocol Droid:"):

| Command | What it does |
|---|---|
| Start or stop recording | Starts a recording with the title and announcement of the panel; stops a running one |
| Pause or resume recording | Only offered while a recording runs, is paused or is interrupted |
| Open meeting recorder | Opens the meeting recorder view |
| Import audio from the vault | Pick an audio file in the vault and make a meeting of it |
| Import audio file | Pick an audio file from the device and make a meeting of it |
| Transcribe meeting | Transcribes the open meeting note (desktop only) |
| Recover unfinished recordings | Only offered while an unfinished recording exists |

### Configuration

Settings → Protocol Droid. The transcription groups and the model list exist on the desktop only; on the iPhone the *Transcription* group holds one note, "Transcription runs on the desktop".

<a href="https://git.jkaindl.de/jkaindl/protocol-droid/raw/branch/main/docs/images/settings.png"><img src="https://git.jkaindl.de/jkaindl/protocol-droid/raw/branch/main/docs/images/thumbs/settings.png" width="380" alt="The whole settings tab in one picture: the Help row first, then the groups Recording, Transcription and While recording and the model list with size, licence and status of each model set"></a><br><sub>The whole tab (click for full size)</sub>

| Setting | What it does | Default |
|---|---|---|
| Recordings folder | One subfolder per meeting is created here, with the audio and the note | `Protocol Droid` |
| Microphone | Which input to record from; names appear once the microphone has been allowed | System default |
| Keep the screen on while recording | Prevents the screen from locking, which would interrupt the recording on a phone | on |
| Microphone processing | *Off (raw signal)* keeps the recording raw so the noise warning can work; *Browser default* leaves noise suppression and level control of the system on. Off applies only while the speech detection runs (desktop, models downloaded), otherwise the browser processing stays on | Off (raw signal) |
| Meeting language | The language spoken in your meetings: German, English or *Detect automatically* (slower and less reliable) | German |
| Transcribe automatically | Starts the transcription by itself when a recording is saved or an audio file is imported, as soon as the models are downloaded; desktop only, never while a recording runs | on |
| Speech recognition model | *Base (small, fast)*, *Small*, *Small (graphics card)* or *Large v3 turbo (graphics card)*; larger models are more accurate but need more time and memory | *Large v3 turbo (graphics card)* if the computer reports WebGPU, otherwise *Base (small, fast)*; chosen on first start, saved settings stay |
| Detect speech with a model while recording | Makes the recording quality hints more reliable; needs the speech detection model | on |
| Live text while recording | Shows rough text during the meeting; not saved | off |
| Models for transcription | One button that downloads what transcription needs: runtime, speaker separation, speech detection and the chosen speech recognition model | not downloaded |
| Models (one row per set) | Size, licence, status, and **Download** / **Resume** / **Retry** / **Cancel** / **Remove** for each set | not downloaded |
| Status bar | Shows or hides the recording indicator in the status bar (desktop) | on |
| Help | Opens the documentation and the issue tracker | |

## Command line

The plugin adds commands to Obsidian's command line interface (it has to be switched on in Obsidian's general settings; the interface exists since Obsidian 1.12.2, and this plugin needs 1.16.2 anyway). They run as `obsidian <command>`, work against the running desktop app and answer in English. All of them **only read**, except `recover`.

| Command | Parameters | What it does |
|---|---|---|
| `protocol-droid:status` | | Lists the commands, what the plugin is doing (recording, transcription run, model download, models ready) and the settings that matter |
| `protocol-droid:meetings` | `stage=recorded` or `stage=transcribed`; `limit=` (default 20) | The meetings in the recordings folder, newest first |
| `protocol-droid:unfinished` | | Searches for interrupted recordings, in the recordings folder and in folders used before |
| `protocol-droid:recover` | `dry-run` | Puts interrupted recordings together, links the audio in the meeting note and removes the journal pieces; `dry-run` only shows what it would do |
| `protocol-droid:transcript` | `path=` or `file=` (one meeting note); `limit=` (default 50 segments) | The transcript of a meeting: time, speaker, text. It prints what was said, so mind where the output goes |

`path=` is an exact path from the vault root, `file=` is resolved like a wikilink. Add `format=json` for scripts and read `ok` in that answer: the exit code of the Obsidian command line is 0 even for an error (`obsidian-shell run` turns it into 20). In a vault that is not the default one, a plugin command is only found with `vault=<name>` **in front of** the command; without it the command line answers `Error: Command … not found`.

```text
$ obsidian protocol-droid:meetings
4 meetings in Protocol Droid.
2026-01-03 09:30 recorded 12 min Protocol Droid/Beta/Beta.md
2026-01-02 10:00 transcribed 12 min Protocol Droid/Alpha/Alpha.md
2026-01-01 14:00 transcribed 12 min Protocol Droid/Gamma/Gamma.md
2025-12-30 08:00 transcribed 12 min Protocol Droid/Delta/Delta.md

$ obsidian protocol-droid:transcript path="Protocol Droid/Alpha/Alpha.md"
Transcript of Protocol Droid/Alpha/Alpha.md (Protocol Droid/Alpha/transkript-2.json): 3 segments.
00:00 person-1: good morning everyone
00:05 person-1: the second line
00:10 person-1: the third line

$ obsidian protocol-droid:unfinished
2 unfinished recordings found.
Protocol Droid/Crash
Older/Lost
To recover them, run protocol-droid:recover (dry-run first) or the command "Recover unfinished recordings" in the app.

$ obsidian protocol-droid:transcript path="Protocol Droid/Beta/Beta.md" format=json
{"ok":false,"error":{"code":"not-found","message":"Protocol Droid/Beta/Beta.md has no transcript","hint":"Transcribe it in the app (command \"Transcribe meeting\", desktop only)."}, …}
```

Starting, pausing and stopping a recording, importing, transcribing and the model downloads stay in the app. A recording in particular is never started from the command line: the people in the room have to know about it.

## How it works

Recording writes the audio in pieces of five seconds into a hidden journal folder while you speak; stopping assembles the pieces into the audio file and removes the journal. If Obsidian or the device dies in between, the pieces are still on disk and "Recover unfinished recordings" assembles them. Transcription runs in a worker inside Obsidian: it finds speech (Silero), separates the speakers (pyannote segmentation and WeSpeaker embeddings) and recognises the words (Whisper), then writes `transkript.json` next to the note and adds a link and `pd_stage: transcribed` to the note. The reasoning and the details are in [Explanation](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/explanation.md); architecture notes for contributors are in [`AGENTS.md`](AGENTS.md).

### Models and licences

Models are downloaded once, after you confirm, from this plugin's releases on git.jkaindl.de into Obsidian's own cache outside the vault (never synced). Nothing else in the plugin touches the network; a network guard in the worker blocks everything else (measured in the real renderer).

| Set | Used for | Licence |
|---|---|---|
| runtime | ONNX runtime in a worker (`@huggingface/transformers`, `onnxruntime-web`) | AGPL-3.0-or-later (bundles Apache-2.0 and MIT parts) |
| diarization | speaker separation: `pyannote-segmentation-3.0` (MIT), WeSpeaker ResNet34-LM | MIT, **CC BY 4.0** |
| vad | Silero VAD v5 | MIT |
| asr-* | Whisper `base`, `small`, `large-v3-turbo` (ONNX conversions by `onnx-community`) | MIT (OpenAI Whisper) |

**Attribution:** includes the speaker model WeSpeaker ResNet34-LM (CC BY 4.0).

### Measured speed

Defaults (measured on one machine, M5; the M1 is still to be measured): with WebGPU `large-v3-turbo`, otherwise `base`. A 60-minute meeting took about 9 minutes, a 90-minute one about 14 minutes, peak memory about 4 GB. Longer recordings than 90 minutes are refused with a hint (the longest measured length). Quality of the transcript on real meetings will be worse than on the synthetic test corpus.

### Sync

Obsidian Sync only transfers audio files if you switch on "Sync audio" (Settings → Sync → Selective sync) on both devices. Recordings made on the iPhone arrive on the desktop as `.m4a` and can then be transcribed there. That the `.m4a` really arrives has not yet been confirmed by a repeat recording on the iPhone.

## Documentation

- [Documentation](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/README.md) — start here, organised after Diátaxis.
- [Getting started](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/README.md#getting-started) — from installation to your first recording and transcript.
- [Troubleshooting](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/README.md#troubleshooting) — something not working? The exact messages, causes and fixes; it ends with where to get help.

## Contributing

Issues and pull requests on [git.jkaindl.de](https://git.jkaindl.de/jkaindl/protocol-droid). `npm run gate` lints, type-checks, tests, builds and verifies the model manifest; run it before every commit. Measurements run in a second Obsidian instance (`npm run smoke:gui`, see `scripts/`). The test corpus for measurements is synthetic, assembled from single utterances of [VoxPopuli](https://huggingface.co/datasets/facebook/voxpopuli) (CC0); `tools/corpus/` rebuilds it. Contributions are made under the [CLA](CLA.md); see [`AGENTS.md`](AGENTS.md) for the working conventions.

## License

- **Code:** AGPL-3.0-or-later ([`LICENSE`](LICENSE); dual-license option in [`LICENSING.md`](LICENSING.md)).
- **Docs/Text:** CC BY-SA 4.0 ([`LICENSE-DOCS`](LICENSE-DOCS)).

Copyright © 2026 Johannes Kaindl.
