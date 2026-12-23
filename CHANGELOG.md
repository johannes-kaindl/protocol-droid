# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) (without a `v` prefix).

## [Unreleased]

## [0.10.1] — 2026-12-23

### Changed

- Requires Obsidian 1.16.2 or later.

### Fixed

- Docs: the README names where the models are downloaded from (this plugin's releases on git.jkaindl.de).

## [0.10.0] — 2026-12-22

### Added

- Command line action `protocol-droid:recover` (with dry run).
- A warning in the settings overview while models are missing.

## [0.9.2] — 2026-12-13

### Fixed

- Percent-encoded links in a meeting note (`audio`, `transcript`) and Markdown links in `audio` are found.

## [0.9.1] — 2026-12-10

### Changed

- A wrong `stage=` of the CLI command `protocol-droid:meetings` is answered with the allowed choices.
- Internal cleanup in the model worker and updated shared building blocks (obsidian-kit 0.146.0, code-kit 0.121.0). Because the worker changed, the model files are downloaded from the 0.9.1 release.

## [0.9.0] — 2026-12-06

### Changed

- The settings page is now an overview with sections (Recording, Transcription, While recording, Models, Storage, Appearance) and a help line on top; the model settings sit in one area instead of separate sub-pages. Stored values keep working; no keys change.
- Internal: the code of the plugin now lives in the shared library obsidian-kit and is copied into this repository at a pinned version (obsidian-kit 0.128.0, code-kit 0.106.1). Nothing changes in how the plugin behaves.

## [0.8.0] — 2026-12-05

### Added
- Commands for Obsidian's command line, all of them reading: `protocol-droid:status`, `protocol-droid:meetings`, `protocol-droid:unfinished` and `protocol-droid:transcript`. Recording, recovering, importing, transcribing and model downloads stay in the app.

### Changed

- Updated the shared building blocks (obsidian-kit 0.126.0, code-kit 0.105.0).

## [0.7.0] — 2026-12-02

### Changed
- Obsidian 1.15.1 or newer is now required (was 1.11.4).
- The model rows in the settings use the shared model row: status with icon and word, a progress bar while downloading, “Retry” after a failure; while a recording or transcription runs, “Remove” stays in place but is locked and says why (it used to disappear).

## [0.6.0] — 2026-12-01

### Changed
- The view is now titled “Meeting recorder” (German “Besprechungsrekorder”), and the command “Open view” is now “Open meeting recorder”, so the command names what it opens.

### Fixed
- Two meeting notes created at the same moment under the same name no longer silently overwrite each other: the note path is now reserved while it is being written (obsidian-kit 0.115.0).

## [0.5.0] — 2026-11-25

### Fixed
- The import message for a file whose container does not state its duration is now in the language of the interface (it was always German).
- The meetings list now refreshes on new, deleted or changed notes when the root folder is the vault root or ends with a slash.

### Changed
- A new meeting folder whose name is taken now gets ` 2`, ` 3` … like the other plugins of the family (was `-2`, `-3`); folder and note are created through the shared building block, so an installed Filename Sanitizer applies its rules to both names.
- File sizes in import messages use the shared size format (base 1000, decimal separator of the interface language); the import limits are 500 MB, 120 MB, 250 MB and 30 MB in that base, about 5 percent below the former binary megabytes.

## [0.4.1] — 2026-11-25

### Fixed
- A meeting folder in a freshly named root folder with a parallel start no longer fails when two recordings create the same missing folder at once (the shared building block `ensureDir` of code-kit 0.88.0 accepts a folder that appeared meanwhile).

### Changed
- The tab bar and live-text styles in `styles.css` are the shared library's (obsidian-kit 0.108.0) word for word, and a test now fails if a vendored library stylesheet is missing. No visible change.
- Kit pins move to obsidian-kit 0.108.0 and code-kit 0.88.0. A time such as `14:55` in the properties (`end`) is now quoted by the kit's own writer, so the plugin's own quoting rule is gone; the written text is the same as before.
- A recording started from the panel now uses the title typed last in any panel: with the side bar and a tab open at once, the title typed in the other one is no longer replaced by the stale one of the panel you press Start in.
- On the phone, the recording panel says that a recording made there reaches your other devices only if your sync also transfers audio files (with Obsidian Sync: “Sync audio” in Selective sync, on both devices).
- Kit pins move to obsidian-kit 0.106.0 and code-kit 0.87.0. No visible change: the properties this plugin writes (language, links, times, audio list) never carry a line break; a value that did is now written quoted on one line instead of being refused.

## [0.4.0] — 2026-11-18

### Added

- Settings: a new "Status bar" switch (on by default) shows or hides the recording entry in the status bar. Your current setup does not change.

### Changed

- Notes whose properties Obsidian itself cannot read ("Invalid properties") are no longer rewritten by the plugin; it leaves them untouched instead of writing into a block that stays broken.

## [0.3.2] — 2026-11-15

### Fixed

- Transcribing a long meeting with the base model no longer fails at the very end with "token_ids must be a non-empty array of integers": a window that held timestamps but no words stopped the whole transcript (found on a 60-minute meeting).

### Changed

- Live text: the speech model is warmed up when the panel opens or the switch is turned on, so the first phrase of a recording no longer waits for it.

## [0.3.1] — 2026-11-14

### Changed

- The recording follows the meeting folder when it is renamed or moved while recording (before, the recording ended as failed after about five seconds and what came after the rename was missing).
- Import limits follow the measured memory of decoding (about 55 MB per minute of audio): desktop 120 minutes (was 180), iPhone 30 minutes (was 90, provisional); where a format does not state its length, a smaller size limit stands in for it.

### Added

- The transcript folds a repeated run of words that the model got stuck in (a loop) into one occurrence, as the live text already did.
- A button "Recover unfinished recordings" appears next to the error message after a failed recording.

## [0.3.0] — 2026-11-12

### Added

- The progress of the transcription counts the 30-second windows ("Transcribing … 3/7") and fills the bar; before, the step showed no progress.
- A notice says why automatic transcription did not start (recording running, another transcription running, models missing).
- Import refuses a file that is too large or too long before reading or decoding it (provisional limits: desktop 180 minutes and 500 MB, iPhone 90 minutes and 250 MB).

### Changed

- The speaker separation finds the second person in short recordings: below about nine minutes a group needs 6 instead of 12 voice samples (60-second recordings with two people were shown with one speaker before).
- The live text folds a loop of the speech model (the same sentence twenty times) into one occurrence.
- The live text stays when a recording continues after an interruption.
- The transcript file is written under a temporary name and renamed, so an interrupted write leaves no half file.
- The model rows in the settings no longer announce a status to screen readers on every redraw.

### Fixed

- Stopping while the microphone permission prompt is open after an interruption no longer waits for the answer.
- A recording folder that is being created is no longer offered as an unfinished recording.
- A 16 kHz audio context that the browser refuses falls back to the default one instead of stopping the recording.

## [0.2.1] — 2026-11-11

### Changed

- The size labels of the model rows come from the shared `format-bytes` module (one decimal below 100, for example "1.0 MB"; decimal separator by language).
- The recording view reads `activeDocument` instead of `document`, so visibility changes are seen in pop-out windows too (store scanner 0.5.1, `prefer-active-doc`).

### Fixed

- The title of a meeting in the list looks like a link again (link colour, underline on hover) instead of an Obsidian button.

### Documentation

- README with the hero picture and pictures of the Meetings tab and the transcript (`docs/images/`, reproducible with `npm run shots`), a "Getting help" link to the issue trackers.

## [0.2.0] — 2026-11-03

### Added

- Recording: crash-safe pieces to disk, a recovery manifest (`aufnahme.json`), `audio/mp4` (`.m4a`, 48 kbit/s) with WebM as fallback, live quality display, import of audio files.
- Transcription on the desktop: local speech recognition (Whisper), speaker separation (pyannote segmentation, WeSpeaker), `transkript.json`, a Meetings tab with a readable view, automatic start after recording or import.
- Silero VAD for pauses, a filter against invented text, and the speech input of the quality display.
- Live text during recording on the desktop (optional, off by default, volatile, never saved).
- Models are downloaded on demand into the Obsidian cache, checked against SHA-256 in the manifest; the worker has no network access.
- Settings: model sets with size, licence, load, cancel, remove; meeting language; microphone processing (default off when the speech detection model runs, so the noise warning can work; on the iPhone the browser processing stays on).
- Starting a recording cancels a running transcription; removing a model that is not in use no longer ends a running transcription.

### Changed

- Defaults after measurement (M5): speech recognition `large-v3-turbo` on WebGPU, `base` without; longest transcribed recording 90 minutes.
