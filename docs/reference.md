# Reference

Facts to look up. The English and German labels are the plugin's own; the plugin shows the language of your Obsidian. For tasks see [How-to guides](how-to.md), for reasons [Explanation](explanation.md).

- [Commands](#commands)
- [Settings](#settings)
- [Model sets](#model-sets)
- [Files and formats](#files-and-formats)
- [Quality findings](#quality-findings)
- [States and labels](#states-and-labels)
- [Limits and fixed values](#limits-and-fixed-values)

## Commands

The command palette shows them with the prefix "Protocol Droid:". The ribbon icon (`mic`, tooltip "Open Protocol Droid") and the status bar item open the view.

| English | Deutsch | When offered | Does |
|---|---|---|---|
| Start or stop recording | Aufnahme starten oder stoppen | always | In *Ready*, *Saved* or *Failed*: starts with the title and announcement typed in the panel and opens the view. While recording, paused or interrupted: stops and saves. During *Starting …* and *Saving …* it does nothing |
| Pause or resume recording | Aufnahme pausieren oder fortsetzen | only while recording, paused or interrupted | Pauses a running recording; resumes a paused or interrupted one |
| Open meeting recorder | Besprechungsrekorder öffnen | always | Opens or reveals the meeting recorder view |
| Import audio from the vault | Audio aus dem Vault importieren | always | Pick an audio file of the vault |
| Import audio file | Audiodatei importieren | always | Pick an audio file from the device |
| Transcribe meeting | Besprechung transkribieren | desktop only, with a Markdown note open | Transcribes the open note if its `type` is `meeting`; otherwise "Open a meeting note first." If a transcription already runs: "Another transcription is running." |
| Recover unfinished recordings | Unfertige Aufnahmen wiederherstellen | only while an unfinished recording is known | Assembles the left-over pieces |

## Settings

*Settings* → *Protocol Droid*. Groups: *Recording*, *Transcription*, *While recording* (*Während der Aufnahme*), *Models* (*Modelle*). On the iPhone only *Recording* and a one-line *Transcription* note exist. The first row is **Help** (*Hilfe*) with **Open documentation** and **Report an issue**.

| Setting (English / Deutsch) | Key in `data.json` | Values | Default |
|---|---|---|---|
| Recordings folder / Aufnahmeordner | `rootFolder` | vault folder; empty input is ignored | `Protocol Droid` |
| Microphone / Mikrofon | `deviceId` | an input device, or *System default* (*Systemstandard*) | system default |
| Keep the screen on while recording / Bildschirm während der Aufnahme wach halten | `keepScreenOn` | on, off | on |
| Microphone processing / Mikrofon-Verarbeitung | `micProcessing` | *Browser default* (*Vorgabe des Browsers*), *Off (raw signal)* (*Aus (Rohsignal)*) | off (raw signal) |
| Meeting language / Sprache der Besprechungen | `meetingLanguage` | German (*Deutsch*) `de`, English (*Englisch*) `en`, *Detect automatically* (*Automatisch erkennen*) `auto` | `de` |
| Transcribe automatically / Automatisch transkribieren | `autoTranscribe` | on, off | on |
| Speech recognition model / Modell für die Spracherkennung | `asrModel` | `asr-base` *Base (small, fast)*, `asr-small` *Small*, `asr-small-webgpu` *Small (graphics card)*, `asr-large-v3-turbo` *Large v3 turbo (graphics card)* | `asr-large-v3-turbo` if `navigator.gpu` exists at first start, else `asr-base` |
| Detect speech with a model while recording / Sprache während der Aufnahme per Modell erkennen | `modelVad` | on, off | on |
| Live text while recording / Live-Text während der Aufnahme | `liveText` | on, off | off |
| Status bar / Statusleiste | `showStatusBar` | on, off | on |
| Models for transcription / Modelle für die Transkription | — | one button, see [Model sets](#model-sets) | — |

Behaviour worth knowing:

- **Microphone processing** *Off* takes effect only while the speech detection runs (desktop, speech detection model downloaded). Otherwise the browser's processing stays on.
- **Transcribe automatically** fires after a recording is saved and after an import; it does nothing on the iPhone. Without models, during a recording, or while another transcription runs it does not start and a notice says why; start the transcription from the list later.
- **Live text** needs the desktop, the setting, the speech detection set and the `Base` model downloaded. The live model is fixed to `asr-base` (`liveModel` in `data.json`, no row in the settings).
- Not in the settings: `knownRoots` (folders in which recordings began, so an unfinished one is found after a folder change; pruned after a recovery) and `assetBaseUrl` (development and measurement only; honoured for the loopback address only).

## Model sets

Downloaded once after confirmation into the Cache API of Obsidian (cache name `protocol-droid-engines`), outside the vault, never synced. Each file is checked against a SHA-256 embedded in the plugin. Sizes are counted in units of 1000, as the settings rows show them, and come from the plugin's manifest.

| Set | Row in the settings | Size | Licence ids shown |
|---|---|---|---|
| `runtime` | Runtime | 27.4 MB | AGPL-3.0-or-later, MIT |
| `diarization` | Speaker separation | 32.5 MB | MIT, CC-BY-4.0 |
| `vad` | Speech detection | 2.2 MB | MIT |
| `asr-base` | Speech recognition: Base (small, fast) | 79.7 MB | MIT |
| `asr-small` | Speech recognition: Small | 251.8 MB | MIT |
| `asr-small-webgpu` | Speech recognition: Small (graphics card) | 588.7 MB | MIT |
| `asr-large-v3-turbo` | Speech recognition: Large v3 turbo (graphics card) | 566.2 MB | MIT |

The row **Models for transcription** downloads `runtime`, `diarization`, `vad` and the set of your chosen model, whichever are missing. A row offers **Download** (missing), **Resume** and **Remove** (partly downloaded), **Remove** (ready), **Cancel** (while it downloads, with a progress bar) and **Retry** (after a failure). Statuses: *Not downloaded*, *Partly downloaded*, *Ready*, *Downloading*, *Failed*. While a transcription or a recording runs, **Remove** is locked and its tooltip says why.

Models come from the release assets of this repository on `git.jkaindl.de`; nothing is fetched from Hugging Face or a CDN at run time. Licence details and the attribution are in the [README](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/README.md#models-and-licences).

## Files and formats

A meeting is a folder under the recordings folder, named `<date> <HHMM> <title>` in local time, for example `2026-11-02 1430 Weekly`. Characters a file name cannot hold become spaces; an empty title becomes `Besprechung`; a name that exists gets ` 2`, ` 3` …

| File | Written by | Content |
|---|---|---|
| `<folder name>.md` | recording, import | The meeting note |
| `aufnahme.m4a`, `aufnahme-2.m4a`, … | recording, recovery | The audio, one file per piece after an interruption; extension follows the recorded format (`m4a`, or `webm` as fallback) |
| `aufnahme.<ext>` | import | The imported audio, `ext` one of `m4a`, `mp3`, `wav`, `webm`, `ogg` |
| `aufnahme.json` | recording, import, recovery | The recording log, see below |
| `.recording-parts/` | recording | The journal while a recording runs: `manifest.json` and parts named `<segment>-<sequence>.part`; removed after a successful assembly |
| `transkript.json`, `transkript-2.json`, … | transcription | The transcript; never overwritten, the note links the newest |

### Note frontmatter

| Property | Meaning |
|---|---|
| `type` | `meeting`; identifies the note for the *Meetings* tab and for the command |
| `date`, `start`, `end` | local date `YYYY-MM-DD`; start and end time `HH:MM` (`end` is `null` until the recording ends) |
| `duration_min` | wall-clock minutes from start to end, pauses included; `null` while running |
| `location`, `participants`, `agenda`, `speakers` | empty fields for your own use; the plugin does not fill them |
| `recording_announced` | the **Recording announced** tick |
| `audio` | links to the audio files, in order, as full vault paths |
| `source` | `recording` or `import`; notes without it count as `recording` |
| `pd_stage` | `recorded`, then `transcribed` after a transcription |
| `pd_version` | `1` |
| `transcript` | link to the newest transcript, set by the transcription |
| `language` | the meeting language used, set by the transcription |
| `speaker_count` | optional, set by you: a whole number ≥ 1 that fixes the number of speakers |

The note body is a `base` block showing these properties, and an empty zone between the comments `%% protocol-droid:begin %%` and `%% protocol-droid:end %%` that later writes go into without touching the text outside.

### `aufnahme.json`

Schema `protocol-droid/recording`, version `1`. A file with another schema, version or form is treated as missing.

| Field | Content |
|---|---|
| `schema`, `version` | `"protocol-droid/recording"`, `1` |
| `startedAt` | ISO timestamp of the start (for imports: the modification time of the file) |
| `source` | `recording` or `import` |
| `segments` | in order: `file` (name inside the folder, no path), `mime`, `bytes` |
| `events` | `at` (ISO timestamp), `kind`, optional `segment` (counted from 1) |

Event kinds: `start`, `pause`, `resume`, `interrupted`, `segment` (a new piece begins), `stop`, `recovered`. Imports have no events.

### `transkript.json`

Schema `protocol-droid/transcript`, version `1`. Times are seconds on one axis: the audio files of the meeting joined in order.

| Field | Content |
|---|---|
| `schema`, `version` | `"protocol-droid/transcript"`, `1` |
| `meeting` | vault path of the note |
| `createdAt`, `pluginVersion` | when and by which version |
| `source`, `language` | `recording` or `import`; `de`, `en` or `auto` |
| `audio` | per file: `file`, `offsetSec`, `durationSec`, `wallStart` (ISO or `null`) |
| `engine` | `kind` (`renderer`), `asr` (`model`, `revision`, `device`), `diarization` (`segmentation`, `embedding`, `stepSec`, `clustering`), `vad` (`model`, or `null` if the speech detection was not available), `timingsMs` |
| `speakers` | `id` (`person-1` … numbered by first appearance), `firstStart`, `speechSec` |
| `segments` | `id` (`s-0001` …), `start`, `end`, `speaker` (`person-N` or `null`), `text`, optional `words` (`text`, `start`, `end`) |
| `events` | `t`, `kind`, optional `speaker`, and `end` for pauses; kinds: `meeting-start`, `meeting-end`, `turn-start`, `turn-end`, `pause`, `interrupted`, `resumed` |
| `quality` | spans `kind`, `start`, `end`; kinds as in [Quality findings](#quality-findings) |

A `pause` event is a gap in the speech of 2 seconds or more. `interrupted` and `resumed` come from the recording log. Without the speech detection model there are no `pause` events.

The readable view in the *Meetings* tab lists segments with text as `mm:ss` (`h:mm:ss` from one hour), *Person N* (or *Not assigned*) and the text.

## Quality findings

Shown in the *Recording* tab under *Recording quality*, and written to the transcript (`quality`) afterwards. A finding appears once its condition has held for the stated time and disappears two seconds after it stops. The thresholds are starting values of the measuring component.

| Finding | Shown text starts with | Condition |
|---|---|---|
| `silent` | "No signal." | peak below −60 dBFS for 4 seconds |
| `too-quiet` | "Speech is very quiet." | speech level below −40 dBFS (needs 3 seconds of speech) |
| `noisy` | "Lots of background noise." | speech less than 12 dB above the noise floor, held for 1 second; in steady loud runs also by level spread |
| `clipping` | "Overdriven." | at least 3 frames within 5 seconds with 0.1 % or more of the samples at full scale |
| `no-speech` | "Signal, but no speech detected." | signal without speech for 30 seconds |

The level bar spans −60 dBFS (empty) to 0 dBFS (full) and reads "Level {n} dBFS". With the speech model, speech is decided by the Silero model; without it by an energy gate. A speech model verdict older than 300 ms is not used.

## States and labels

Recording states, always with icon and word: *Ready* (`mic`), *Starting …* and *Saving …* (`loader`), *Recording* (`circle-check`, or `alert-triangle` while a finding is active), *Paused* and *Interrupted* (`alert-triangle`), *Saved* (`circle-check`), *Failed* (`circle-x`). The status bar item shows "Recording", "Paused" or "Interrupted" with the elapsed time and is hidden otherwise.

Meeting stages in the list: *Recorded*, *Transcribed*; the facts line reads `date time · {n} min · Imported`. A transcription shows these steps: "Reading the audio …", "Finding speech …", "Telling the speakers apart … {done}/{total}", "Transcribing … {done}/{total}" (one step per window of 30 seconds, counted, not estimated; the first message reads "Transcribing …" without numbers), "Saving the transcript …".

## Limits and fixed values

| What | Value |
|---|---|
| Recorded format | `audio/mp4` (`.m4a`) first, WebM as fallback; 48 kbit/s, about 22 MB per hour |
| Piece length written to disk | 5 seconds |
| Longest transcribed recording | 90 minutes (the longest measured); a note with `duration_min` above 180 is refused before the audio is read |
| Audio for transcription | decoded to mono, 16 kHz |
| Import formats | `m4a`, `mp3`, `wav`, `webm`, `ogg` |
| Import limits (desktop measured, iPhone provisional) | on the desktop 120 minutes and 500 MB, on the iPhone 30 minutes and 250 MB; the length is read from the file header (WAV, M4A with a duration); where the format does not state it, the size stands in for it (desktop 120 MB, iPhone 30 MB, about 128 kbit/s); a larger file is refused before it is decoded (and, over the hard size limit, before it is read). Decoding needs about 55 MB per minute of audio (desktop: 30 min 1.6 GB, 90 min 4.9 GB, 180 min 10 GB) |
| Speaker separation | step 2.5 s, embeddings on the graphics card; about 15 seconds of one voice (recordings up to roughly nine minutes) or 30 seconds (longer ones) are needed to count as a speaker |
| Download timeout | 15 minutes per file |
| Live text shown | the last 1200 characters |
| Minimum Obsidian | 1.15.1 |

Defaults after measurement, on one machine (M5): `asr-large-v3-turbo` with WebGPU, else `asr-base`; a 60-minute recording took about 9 minutes in all, a 90-minute one about 14, peak memory about 4 GB. The M1 is not measured yet, so all defaults are provisional.
