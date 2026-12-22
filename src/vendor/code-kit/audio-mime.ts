// vendored from code-kit@0.131.1, src/ts/pure/audio-mime.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-03): moved out of `web/recorder.ts` (where it was born for protocol-droid) so the pure chunk-journal can
// sniff the container of a recovered recording without importing browser code. `web/recorder` re-exports both functions.
// The same mime question comes back with every recording (also video), hence a module of its own.

/** Dateiendung zu einem Mime-Typ (Parameter nach „;“ und Groß-/Kleinschreibung egal). */
export function extensionForMime(mime: string): string | null {
  const base = (mime.split(";")[0] ?? "").trim().toLowerCase();
  switch (base) {
    case "audio/mp4": return "m4a";
    case "video/mp4": return "mp4";
    case "audio/webm":
    case "video/webm": return "webm";
    case "audio/ogg": return "ogg";
    case "audio/flac": return "flac";
    case "audio/3gpp": return "3gp";
    case "audio/mpeg": return "mp3";
    case "audio/wav":
    case "audio/wave":
    case "audio/x-wav": return "wav";
    default: return null;
  }
}

const MIME_BY_EXTENSION = {
  "3gp": "audio/3gpp", flac: "audio/flac", m4a: "audio/mp4", mp3: "audio/mpeg", oga: "audio/ogg", ogg: "audio/ogg", opus: "audio/ogg", wav: "audio/wav", webm: "audio/webm",
} as const;

export type AudioExtension = keyof typeof MIME_BY_EXTENSION;

/** The file extensions (lower case, without dot) that count as audio. `webm` and `m4a` are in it on purpose: Obsidian's recorder writes
 *  them. `mp4` and `mov` are not (mostly video). An app that reads fewer passes its own list to {@link isAudioPath}. */
export const AUDIO_EXTENSIONS: readonly AudioExtension[] = ["3gp", "flac", "m4a", "mp3", "oga", "ogg", "opus", "wav", "webm"];

/** Whether the path ends in one of `extensions` (case-insensitive). Origin (Welle 48, F34): audio-interface `isTranscribableAudio`. */
export function isAudioPath(path: string, extensions: readonly string[] = AUDIO_EXTENSIONS): boolean {
  const dot = path.lastIndexOf(".");
  return dot >= 0 && extensions.includes(path.slice(dot + 1).toLowerCase());
}

/** Mime type of an audio file by its extension (case-insensitive); `null` for an unknown or missing one. The inverse of {@link extensionForMime}
 *  for audio containers (`.webm` is `audio/webm`, never `video/webm`; `.mp4` is not listed because it is mostly video). */
export function mimeForFileName(fileName: string): string | null {
  const dot = fileName.lastIndexOf(".");
  if (dot === -1) return null;
  const ext = fileName.slice(dot + 1).toLowerCase();
  return Object.hasOwn(MIME_BY_EXTENSION, ext) ? MIME_BY_EXTENSION[ext as AudioExtension] : null;
}

/** Container aus den ersten Bytes erkennen (für Dateien, deren Mime verloren ging). */
export function sniffMime(head: Uint8Array): string | null {
  const at = (i: number, s: string): boolean => {
    if (head.length < i + s.length) return false;
    for (let k = 0; k < s.length; k++) if (head[i + k] !== s.charCodeAt(k)) return false;
    return true;
  };
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "audio/webm";
  if (at(4, "ftyp")) return "audio/mp4";
  if (at(0, "OggS")) return "audio/ogg";
  if (at(0, "RIFF") && at(8, "WAVE")) return "audio/wav";
  return null;
}
