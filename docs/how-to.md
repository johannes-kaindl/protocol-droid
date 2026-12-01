# How-to guides

Short recipes for one task each. Names in **bold** are the plugin's own labels in English; a German Obsidian shows the German ones, listed in [Reference](reference.md#commands). If something goes wrong, see [Troubleshooting](README.md#troubleshooting).

- [Record and end a meeting](#record-and-end-a-meeting)
- [Recover a recording after a crash](#recover-a-recording-after-a-crash)
- [Import an audio file](#import-an-audio-file)
- [Download or remove models](#download-or-remove-models)
- [Transcribe a meeting](#transcribe-a-meeting)
- [Change the recordings folder](#change-the-recordings-folder)
- [Get an iPhone recording to the desktop](#get-an-iphone-recording-to-the-desktop)

## Record and end a meeting

1. Open the view with the microphone icon in the ribbon, or run **Open meeting recorder**. Stay on the *Recording* tab.
2. Type a **Meeting title**. Leave it empty and the folder and note are named "Besprechung" (the fixed fallback, whatever the language). Tick **Recording announced** when everyone present knows about the recording; it blocks nothing and is stored in the note as `recording_announced`.
3. Press **Start recording**. Alternatively run **Start or stop recording** from the command palette: it starts with the title and the tick you typed in the panel and opens the view.
4. To pause, press **Pause**; **Resume** continues in the same piece of audio. The command **Pause or resume recording** does the same and is offered only during a recording.
5. To end, press **Stop and save** (or run **Start or stop recording** again). The state goes through *Saving …* to *Saved*; **Open note** appears.

Characters in the title that a file name cannot hold become spaces. If a folder of the same name exists, ` 2`, ` 3` … is appended (the shared numbering of the plugin family); an existing folder is never written into. With the Filename Sanitizer plugin installed, its rules shape the folder and note name.

If the recording is interrupted (iPhone app switch, a call), press **Continue recording**; a new piece is started and everything is saved into the same meeting.

## Recover a recording after a crash

1. Reopen Obsidian. If the plugin finds an unfinished recording it shows: "Unfinished recording found. Run “Recover unfinished recordings” to save it."
2. Run **Recover unfinished recordings** from the command palette. The command is offered only while something unfinished exists.
3. A notice says "Recovered {n} recording(s)." The audio files are in the meeting folder, the note's `audio` property links them, and `aufnahme.json` is written (an existing valid one stays unchanged).

The plugin looks in the recordings folder and in the folders in which it started recordings earlier, so a recording stays findable after you change the folder. A recording that is running right now is never touched.

## Import an audio file

1. Run **Import audio from the vault** to pick a file that is already in the vault, or **Import audio file** to pick one from the device. The same two actions are the buttons under *Import* in the *Meetings* tab ("Audio from the vault …" and "Audio file from this device …").
2. Allowed are `m4a`, `mp3`, `wav`, `webm` and `ogg`. The file is test-decoded first; if it cannot be read, nothing is created.
3. A notice says "Imported. The note is ready: …" and the note opens. The meeting gets the file's modification time as its start and the file name as its title; the audio is copied as `aufnahme.<extension>` into a new meeting folder. The original is never moved or deleted.
4. On the desktop with the models downloaded and **Transcribe automatically** on, the transcription starts by itself.

## Download or remove models

1. Open *Settings* → *Protocol Droid* → *Models* (desktop only).
2. For everything transcription needs, press **Download what is missing**. The button names the size. It fetches the runtime, the speaker separation, the speech detection and the speech recognition model you chose under **Speech recognition model**.
3. For a single set, use its row: **Download**, or **Resume** after a cancel or an error, or **Cancel** while it runs. Only one download runs at a time.
4. To free the space, press **Remove** on the row and confirm. The files can be downloaded again at any time. **Remove** is not offered while a transcription or a recording is running.
5. For live text, download the row *Speech recognition: Base (small, fast)* too, even if you use a larger model for transcripts; live text always uses `Base`.

## Transcribe a meeting

1. Make sure the models are ready (see above) and no recording is running.
2. In the *Meetings* tab press **Transcribe** on the meeting, or open its note and run **Transcribe meeting**. The progress shows as a card with **Cancel** and as a notice: reading the audio, finding speech, telling the speakers apart, transcribing, saving.
3. Done: "Transcript saved: …". The row shows *Transcribed*, and the note carries `transcript`, `language` and `pd_stage: transcribed`.
4. **Read transcript** shows time, person and text. **Transcribe again** makes a new transcript; the old file stays (`transkript-2.json`, …) and the note links the newest.

If you know how many people took part, add `speaker_count: 3` (a whole number of at least 1) to the note's properties before transcribing; the plugin then looks for exactly that many speakers.

To change the language, pick it under **Meeting language** first. To transcribe automatically after every recording or import, keep **Transcribe automatically** on.

## Change the recordings folder

1. Open *Settings* → *Protocol Droid* → **Recordings folder** and type or pick a vault folder. An empty field is ignored, the old value stays.
2. New meetings go to the new folder. Existing meetings stay where they are; the *Meetings* tab lists only meetings under the current folder.
3. Unfinished recordings in the old folder are still found by **Recover unfinished recordings**.

## Get an iPhone recording to the desktop

1. Record on the iPhone. Transcription is not available there ("Transcription runs on the desktop").
2. Make sure Obsidian Sync (or whatever syncs your vault) also transfers audio files. For Obsidian Sync switch on the option for audio in *Settings* → *Sync* → *Selective sync* on both devices; without it the note arrives but not the `.m4a`.
3. Open the vault on the desktop. The meeting appears in the *Meetings* tab; press **Transcribe**.

The plugin records `audio/mp4` (`.m4a`) because Obsidian treats `.webm` as video, which Obsidian Sync only transfers when videos are on. That the `.m4a` really arrives has not yet been confirmed by a repeat recording on the iPhone.
