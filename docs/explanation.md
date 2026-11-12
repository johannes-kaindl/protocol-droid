# Explanation

Why Protocol Droid works the way it does. For tasks see [How-to guides](how-to.md), for facts [Reference](reference.md). Numbers below were measured on one computer (an M5 Mac), with a synthetic test corpus; where that matters it is said.

- [Why recording is crash-safe](#why-recording-is-crash-safe)
- [Why the format is `.m4a`](#why-the-format-is-m4a)
- [Quality display without a cloud](#quality-display-without-a-cloud)
- [Transcription: a separate step](#transcription-a-separate-step)
- [What stays on your computer and what goes over the network](#what-stays-on-your-computer-and-what-goes-over-the-network)
- [Why live text is off by default](#why-live-text-is-off-by-default)
- [Why microphone processing is off](#why-microphone-processing-is-off)
- [Why the defaults are provisional](#why-the-defaults-are-provisional)
- [Licences](#licences)

## Why recording is crash-safe

A recording in one piece is written at the end; if Obsidian or the phone dies before, everything is gone. Protocol Droid therefore writes the audio every five seconds as a small part into a hidden journal folder (`.recording-parts`) inside the meeting folder, together with a manifest of what happened (start, pause, interruption, new piece). Only when you press **Stop and save** are the parts put together into the audio file, read back and checked for the right length; parts and journal are removed only after that. If anything fails on the way, the parts stay and **Recover unfinished recordings** assembles them later. What can be lost in a crash is at most the last few seconds that had not been written yet.

The same idea covers interruptions on the iPhone. When you switch apps or take a call, iOS silences the microphone without telling the plugin that the recording ended; the plugin notices it when you return, closes the piece, and marks the recording as *Interrupted* instead of pretending it still runs. **Continue recording** starts a new piece (`aufnahme-2.m4a`) and needs your tap, because iOS only opens the microphone after one. The gap is recorded as an event and shows up in the transcript.

`aufnahme.json` is written next to the audio so that later steps do not depend on the note: you can rename the note without losing the link between the meeting and its audio files.

## Why the format is `.m4a`

The recorder prefers `audio/mp4` (`.m4a`, 48 kbit/s, about 22 MB per hour, plenty for speech) and falls back to WebM only if the device cannot do otherwise. The reason is Obsidian: it files `.webm` under video, and Obsidian Sync transfers videos only if they are switched on. A first version recorded WebM on the iPhone, and the recording arrived on the Mac without its audio file. An `.m4a` also carries a duration, which WebM from a recorder does not. Whether Sync now carries the `.m4a` has not yet been confirmed by a repeat recording on the iPhone.

## Quality display without a cloud

The warnings during a recording ("No signal", "Speech is very quiet", "Lots of background noise", "Overdriven", "Signal, but no speech detected") come from a small measuring component that runs on your device. Every 100 ms it computes level and peak of the incoming audio, keeps a running estimate of the background noise, and decides what is speech. On the desktop the speech decision comes from a small voice-activity model (Silero) that is part of the models you download; without it an energy gate decides, which is cruder. Findings need to hold for a time before they appear and for two seconds to disappear, so they do not flicker.

Every finding is shown with an icon and a word, never by colour alone, because a warning that only differs in colour is invisible to many people.

## Transcription: a separate step

Recording and transcription are two steps on purpose. Recording must not fail and must not be slowed down: transcription is heavy work, so it never runs during a recording, and starting a recording cancels a running transcription. The transcript is made afterwards, from the audio files, on the desktop; the iPhone only records, imports and recovers.

The transcription itself is "stage 1" in the plugin's own words (`pd_stage` in the note goes from `recorded` to `transcribed`). It finds speech, tells the speakers apart, writes down what was said, and puts the result into `transkript.json`: segments with time, person and text, plus pauses, interruptions and quality spans. The speakers are numbered `person-1`, `person-2` … in order of first appearance; the plugin does not know their names. A later stage that turns the transcript into minutes is intended, but this version does not do it; the note keeps an empty zone between two comment markers where later steps can write without touching your own text.

A transcript is never overwritten. Transcribing again writes `transkript-2.json` and moves the note's link to it, so you can compare, and a wrong run costs nothing.

If no speech is found at all, the speech recognition is skipped: it would only produce invented sentences, which is a known habit of Whisper on silence. The transcript then has no segments and a `no-speech` finding.

## What stays on your computer and what goes over the network

Your audio, your notes and your transcripts never leave your computer through this plugin. There is no account, no telemetry and no cloud service.

The only network use is the **one-time download of the models**, after you press the button. The plugin fetches the model files from the release assets of its own repository on `git.jkaindl.de` (Obsidian's own request function; no Hugging Face, no CDN), checks every file against a SHA-256 checksum that is built into the plugin, and stores them in Obsidian's cache outside your vault, where Sync does not see them. The models are not part of `main.js` because the community store limits its size to 5 MB.

The recognition itself runs in a worker without network access. Its first act is to replace `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `WebTransport`, `Worker`, `SharedWorker` and `importScripts` with errors and to block the Node access Obsidian's worker would otherwise have. That this holds was not only tested in code but measured in the real Chromium of Obsidian with a network log: no request to Hugging Face, jsDelivr or unpkg, and the worker's own requests are visible to the measuring tool (so silence means something). One gap is documented: Obsidian's request function can be neither cancelled nor limited, so a cancel takes effect between files; the file in flight (up to 27 MB) finishes in the background.

If you use Obsidian Sync or another sync for your vault, the notes and the audio files are synced like any other vault file, by that service and under its terms. That is separate from the plugin.

## Why live text is off by default

The plugin can show rough text while a meeting runs. It is volatile, never saved, and the transcript stays the truth. The test was whether it keeps up: the delay at the 90th percentile had to stay within 3 seconds without disturbing the recording. On the M5 no model met it. With the processor models `Base` reached 4.93 s and `Small` 14.69 s. With the graphics-card models the delay was fine (2.18 to 2.43 s), but the quality updates of the recording stalled while the graphics card worked (934 and 949 ms between updates against 500 ms). So live text is off, and the setting says why. For live captions the audio-ui plugin is the better tool.

A first measurement had reported 0.74 s and "processor models carry it". A reviewer found the error: the worker's own clock stands still while it is blocked, so the delay looked tiny. The delay is now measured on the recording's clock (samples delivered to the worker), which sees the backlog.

## Why microphone processing is off

Browsers switch on noise suppression and level control for microphones by default. For a meeting recording that is a trap for the quality display: the suppression lifts the measured distance between speech and noise from 10 dB to 28 dB, so the noise warning can never fire. With the processing off, the warning fired in 96 % of the speech time on a deliberately noisy test signal and in 0 % on the processed one. Transcription stays robust against noise either way (word error rates of 0.146 and 0.132 at 20 and 15 dB on the long test recordings). Hence the default *Off (raw signal)*, valid only while the speech detection model runs, because that is the only combination that was measured; on the iPhone the browser processing stays on.

## Why the defaults are provisional

The defaults were chosen by measurement, not by taste: speaker separation at a step of 2.5 s with the embeddings on the graphics card (the fastest setting that met all thresholds: speaking-time accuracy 0.94 to 0.98 against a trigger of 0.85), and the speech recognition model `large-v3-turbo` with WebGPU (lowest word error rate of the matrix, 0.106 on the first test recording, and a real-time factor of 0.12), `base` without WebGPU. A one-hour recording took about 9 minutes in all, a 90-minute one about 14, peak memory about 4 GB.

Three caveats are why the plugin says "provisional". Only one machine was measured; the M1 Mac is still to do, and a recording of 90 minutes is the longest length that ran without a crash, which is why longer ones are refused. The test corpus is synthetic, assembled from single utterances (VoxPopuli, CC0) with little overlap between speakers and steady noise, so real meetings, with people talking over each other, will score worse. And each number is a single run, without spread for the time. Raising the 90-minute limit needs a run of 120 minutes on both machines first.

One more measured limit: the speaker separation needs about 15 seconds of one voice in recordings up to roughly nine minutes (about 30 seconds in longer ones) before it counts another person, so a person who says only a few sentences is not separated.

## Licences

The code is licensed **AGPL-3.0-or-later**, with a commercial licence on request for uses the AGPL does not fit (see [`LICENSING.md`](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/LICENSING.md)); contributions come under the [CLA](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/CLA.md). The documentation is **CC BY-SA 4.0**. The models are separate works with their own licences, listed in the [README](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/README.md#models-and-licences): ONNX runtime (MIT, bundled in the worker, which is AGPL-3.0-or-later with Apache-2.0 and MIT parts), pyannote segmentation 3.0 (MIT), Silero VAD (MIT), Whisper (MIT). The speaker model WeSpeaker ResNet34-LM is **CC BY 4.0**, which requires attribution: the plugin names it next to the model in the settings, and the README does too.
