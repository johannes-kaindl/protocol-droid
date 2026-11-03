# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html) (without a `v` prefix).

## [Unreleased]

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
