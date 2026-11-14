# Protocol Droid — documentation

Organised after [Diátaxis](https://diataxis.fr/): learning, doing, looking up and understanding are four different needs, so they get four kinds of pages.

**New here?** → [Getting started](#getting-started) — from installation to your first recording and transcript.

**Something not working?** → [Troubleshooting](#troubleshooting) — symptoms, causes, fixes, and where to get help.

| | |
|---|---|
| **[How-to guides](how-to.md)** | Task-oriented. How do I record and stop a meeting, recover a recording after a crash, import an audio file, manage the models, transcribe, change the recordings folder, get a recording from the iPhone to the Mac? |
| **[Reference](reference.md)** | Information-oriented. Commands, settings with defaults, the files and their fields (`aufnahme.json`, `transkript.json`, the note's frontmatter), quality findings and their thresholds, limits. |
| **[Explanation](explanation.md)** | Understanding-oriented. Why recording is crash-safe, how the quality display works without a cloud, the two stages of transcription, what stays local and what goes over the network, licences, why live text is off. |

The [README](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/README.md) gives the short version: what the plugin does, how to install it, the settings, the models and their licences.

## Getting started

This walks you from the install to a recording with a note, and then — on the desktop — to a transcript. Recording needs nothing but the plugin. Transcription needs a one-time download of the models; the sizes are in [Reference](reference.md#model-sets).

1. **Install** the plugin. It is not in the community store; follow the [Install section of the README](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/README.md#install) (Manual or From source), then enable it under *Settings* → *Community plugins*.
2. **Open the view.** Click the microphone icon in the ribbon (tooltip "Open Protocol Droid"). The view has two tabs, *Recording* and *Meetings*.
3. **Record.** In *Recording*, type a meeting title and press **Start recording**. Allow the microphone when Obsidian asks. The time runs, the level bar moves, and under *Recording quality* it says "No issues detected." as long as nothing is wrong.
4. **Save.** Press **Stop and save**. The state changes to *Saved*, and **Open note** opens the meeting note. In your recordings folder (default `Protocol Droid`) you now find a folder named like `2026-11-02 1430 Meeting title` with the note, `aufnahme.m4a` and `aufnahme.json`.
5. **Transcribe (desktop).** Open *Settings* → *Protocol Droid* → *Models* and press **Download what is missing**. Wait until the row says "All required models are ready". Then open the *Meetings* tab and press **Transcribe** on your meeting. A notice shows the stage; at the end it says "Transcript saved: …". With **Transcribe automatically** on (the default), this starts by itself after every recording or import once the models are there.
6. **Read.** Press **Read transcript** in the *Meetings* tab. You see one line per passage: time, *Person 1*, *Person 2* … and the text.

You should now see a meeting in the *Meetings* tab with the stage *Transcribed*, and `transkript.json` next to the note. On the iPhone you stop after step 4 and transcribe on the desktop; see [how to get a recording from the iPhone to the Mac](how-to.md#get-an-iphone-recording-to-the-desktop).

## Troubleshooting

Each entry starts with what you see — the wording is the plugin's own English text (a German Obsidian shows the German equivalents) — then the cause and what to do. If yours is not here, see [Getting help](#getting-help).

### Microphone access was denied

> Microphone access was denied. Allow Obsidian to use the microphone and try again.

**Cause:** the operating system or Obsidian has not been given access to the microphone.

**Fix:** allow Obsidian to use the microphone in the system settings (on a phone: in the app's settings), then press **Start recording** again.

### No microphone found

> No microphone found. Connect one or pick another in the settings.

**Cause:** no input device is available, or the one chosen under **Microphone** is gone.

**Fix:** connect a microphone, or choose another entry (or *System default*) under *Settings* → *Protocol Droid* → **Microphone**.

### This device cannot record audio in a supported format

> This device cannot record audio in a supported format.

**Cause:** the recorder of the system supports none of the formats the plugin can use (`audio/mp4` first, WebM as fallback).

**Fix:** try Obsidian on another device. Nothing was recorded, so nothing is lost.

### The recording could not be started

> The recording could not be started.

**Cause:** the recorder failed to open; a detail in brackets may follow the sentence.

**Fix:** press **Start recording** again. If it persists, restart Obsidian and include the detail when you [ask for help](#getting-help).

### Writing the recording failed

> Writing the recording failed. What was recorded so far is kept: saved as a file or, if not, as parts that can be recovered.

**Cause:** a piece of the recording could not be written to disk (disk full, folder not writable), or the meeting folder was renamed or moved while recording. In a measurement the recording stopped about five seconds after the rename; the pieces up to then were kept and recovery put them into the renamed folder, but what was recorded after the rename is lost.

**Fix:** free some space or fix the folder (do not rename the meeting folder while recording), then run **Recover unfinished recordings** from the command palette if parts are left over (see the entry "Unfinished recording found").

### The recording contained no audio

> The recording contained no audio.

**Cause:** the recording was stopped before a single piece had been written, or the recovery found no parts.

**Fix:** record again. There is nothing to recover.

### Saving the recording failed

> Saving the recording failed. The parts are kept and can be recovered.

**Cause:** putting the pieces together into the audio file failed. The pieces stay in the hidden folder `.recording-parts` inside the meeting folder.

**Fix:** run **Recover unfinished recordings**. A notice also reminds you: "Run “Recover unfinished recordings” from the command palette if parts are left over."

### The audio was saved, but the note could not be updated

> The audio was saved, but the note could not be updated.

**Cause:** the meeting note could not be changed after saving (renamed, moved or locked while saving).

**Fix:** the audio file is in the meeting folder. Add a link to it in the note's `audio` property by hand. For the recovery path the message reads "note-update-failed: …" with the file names.

### "Announced" could not be saved

> The “announced” setting could not be saved in the note.

**Cause:** you changed **Recording announced** during the recording and the note could not be written.

**Fix:** set `recording_announced` in the note's properties by hand.

### The recording log could not be written

> The recording log (aufnahme.json) could not be written. The audio is saved.

**Cause:** writing `aufnahme.json` failed. The audio is complete.

**Fix:** nothing is lost. Without the log, transcription finds the audio through the `audio` links of the note instead.

### The previous recording is still being saved

> The previous recording is still being saved. Try again in a moment.

**Cause:** you pressed **Start recording** while the pieces of the last recording were still being assembled.

**Fix:** wait a moment and press again.

### Recording interrupted

> Recording interrupted: nothing is being recorded. Open Protocol Droid and tap “Continue recording”.

**Cause:** the microphone was taken away: an app switch or a call on the iPhone, or the device stopped the recorder. The audio so far is safe.

**Fix:** open the view and press **Continue recording**. It starts a new piece (`aufnahme-2.m4a`, …) and the transcript later marks the break. The tap is needed because iOS only opens the microphone after a tap. You can also press **Stop and save** to end the meeting here.

### Unfinished recording found

> Unfinished recording found. Run “Recover unfinished recordings” to save it.

**Cause:** Obsidian or the device ended while a recording ran. The pieces are in `.recording-parts` in the meeting folder.

**Fix:** run **Recover unfinished recordings** from the command palette. It says "Recovered {n} recording(s)." on success; the command is offered only while something unfinished exists. If it says "Could not recover {n} recording(s): …", the text after the colon names the reason; see the entries above.

### Quality hints during a recording

The *Recording quality* list shows what is wrong right now, in the plugin's words:

- "No signal. Check the selected microphone and whether Obsidian may use it." — the input is silent; check **Microphone** and the permission.
- "Speech is very quiet. Move the device closer to the speakers or raise the input level." — move the device closer.
- "Lots of background noise. Close windows, find a quieter spot or move the device closer to the speakers." — the noise warning only works with **Microphone processing** on *Off (raw signal)* and the speech model downloaded; see [Reference](reference.md#quality-findings).
- "Overdriven. Lower the input level or move the device further away."
- "Signal, but no speech detected. Is the conversation still going, and is the right microphone selected?"

### Transcribe is greyed out, or a message appears

The button carries the reason as a tooltip, and a line above the list shows it:

- "Transcription runs on the desktop." — you are on the iPhone; open the vault on a computer.
- "A recording is running. Transcribe after it has ended." — transcription never runs during a recording (it would disturb it). Starting a recording also cancels a running transcription: "Transcription cancelled, the recording takes priority."
- "Models missing: …. Download them in the settings under “Models”." — press **Download what is missing** in the settings.
- "Another transcription is running." — only one runs at a time.

### The models are not downloaded yet

> The models are not downloaded yet ({set}). Download them in the settings first.

**Cause:** the runtime, the speaker separation or the chosen speech recognition model is missing.

**Fix:** *Settings* → *Protocol Droid* → *Models* → **Download what is missing**.

### Model download failed

> Download failed: …

**Cause:** the download from the release page of this repository did not finish (no network, server not reachable, a file took longer than 15 minutes, or the downloaded file did not match its checksum).

**Fix:** press **Resume** on the row; files already downloaded are kept and only the rest is fetched. A file that fails its checksum is removed and fetched again.

### Open a meeting note first

> Open a meeting note first.

**Cause:** you ran "Transcribe meeting" with a note open that is not a meeting note (its `type` property is not `meeting`).

**Fix:** open the note of a meeting, or press **Transcribe** in the *Meetings* tab.

### The audio file was not found

> The audio file was not found: …

**Cause:** the audio file named in `aufnahme.json` or in the note's `audio` link is gone or was moved without Obsidian updating the link.

**Fix:** put the file back into the meeting folder, or fix the link in the `audio` property.

### The audio could not be read

> The audio could not be read: …

**Cause:** the file is damaged or in a format this device cannot decode.

**Fix:** try another copy of the file. For imports see "This file type is not supported" below.

### The recording is too long for this device

> The recording is too long for this device (…). Use a shorter recording or a dedicated transcription tool.

**Cause:** the audio is longer than 90 minutes, the longest length measured. Notes whose `duration_min` is above twice that are refused even before the audio is read.

**Fix:** transcribe a shorter recording. Longer ones are not supported yet.

### The transcription failed

> The transcription failed: …

**Cause:** the worker reported an error, for example the graphics card was not available for the model you chose.

**Fix:** choose *Base (small, fast)* under **Speech recognition model** and try again; include the text after the colon when you [ask for help](#getting-help).

### The transcript could not be saved

> The transcript could not be saved: …

**Cause:** writing `transkript.json`, or adding the link to the note, failed. When the text says "note not updated", the transcript file exists in the meeting folder and only the note was not changed.

**Fix:** check the folder and run **Transcribe again** if needed. Earlier transcripts are never overwritten (`transkript-2.json`, …).

### The transcript shows only one person

**Cause:** the speaker separation only counts a person who speaks long enough: about 15 seconds in total in recordings up to roughly nine minutes, about 30 seconds in longer ones. In measurements with synthetic recordings (two people, 27 to 29 seconds each) it found both people in 60-second excerpts; a person who says only a few sentences stays unseparated.

**Fix:** none needed for normal meetings; for a very short test, let each person speak for at least 20 seconds. If you know the number of speakers, set `speaker_count` in the note's front matter.

### "No speech was recognised in this recording." or "The transcript could not be read."

**Cause:** the first means the speech detection found no speech; the recording is silent or very quiet. The second means `transkript.json` is damaged or not a transcript of this plugin.

**Fix:** check the level during the next recording. For a damaged file press **Transcribe again**; it writes a new file and leaves the old one.

### This file type is not supported

> This file type is not supported (…). Audio files only: m4a, mp3, wav, webm, ogg.

**Cause:** you picked a file with another extension (video such as `.mov` or `.mp4` is not imported).

**Fix:** convert the file to one of the five formats, or extract its audio first.

### The file could not be read as audio

> The file could not be read as audio, nothing was created. …

**Cause:** the file could not be decoded. Nothing was created in your vault.

**Fix:** try another copy or convert it.

### The file is too large or too long to import

> The file is too large to import safely, nothing was created and the file was not touched. … / The recording is too long to import safely, …

**Cause:** decoding a long recording needs a lot of memory (about 55 MB per minute of audio, measured on the desktop: 10 GB for 180 minutes) and could make the app quit. The plugin reads the length from the file header (WAV, M4A with a duration) or, if the format does not state it, uses the size as a stand-in, and refuses before decoding. The limits are 120 minutes (and 500 MB; 120 MB where the length is unknown) on the desktop, 30 minutes (250 MB; 30 MB) on the iPhone. The desktop figure is measured, the iPhone figure is provisional.

**Fix:** split the recording or convert it to a smaller file (for example M4A at 48 kbit/s) and import again. The original is never changed.

### The import failed while writing

> The import failed while writing, nothing was kept. …

**Cause:** the meeting folder or the audio file could not be written. The folder that was started is removed again.

**Fix:** check the recordings folder and the free space, then import again. The source file is never changed or moved.

### An iPhone recording has no audio on the Mac

**Cause:** Obsidian Sync transfers audio files only if the option for audio is switched on in selective sync on both devices.

**Fix:** switch it on on both devices; see [the how-to](how-to.md#get-an-iphone-recording-to-the-desktop). Whether the `.m4a` of an iPhone recording arrives has not been confirmed by a repeat recording yet.

## Getting help

Still stuck? [Open an issue](https://github.com/johannes-kaindl/protocol-droid/issues) (or on [Forgejo](https://git.jkaindl.de/jkaindl/protocol-droid/issues)) with your Obsidian version, the plugin version (Settings → Community plugins) and what you expected to happen. The plugin's settings also carry a **Report an issue** button.
