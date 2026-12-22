// vendored from code-kit@0.131.0, src/ts/pure/decode-limit.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Origin: obsidian-plugins protocol-droid `core/import-limit.ts` (Welle 48, F33). "May this audio file be decoded?", asked before
// anything is decoded: Web Audio decodes a whole file into memory (protocol-droid measured about 55 MB per minute of stereo on a
// Mac, whatever the file size). The limits are the caller's, this module holds none.
import { audioDurationHint } from "./audio-duration";
import { formatBytes, type FormatBytesOptions } from "./format-bytes";

export interface DecodeLimit {
  /** Longest duration in minutes, where the container tells it without decoding (WAV, MP4/M4A with a duration). */
  maxMin: number;
  /** Largest file in bytes. Always applies, before reading. */
  maxBytes: number;
  /** Largest file in bytes when the container names no duration (mp3, ogg, webm, fragmented MP4): size stands in for duration. */
  maxBytesNoDuration: number;
}

/** `null` means: may be decoded. `durationUnknown`: the size stood in for the duration (the wording is the caller's). */
export type LimitVerdict = { error: "too-large" | "too-long"; detail: string; durationUnknown?: true } | null;

function tooLarge(byteLength: number, max: number, fmt: FormatBytesOptions): NonNullable<LimitVerdict> {
  return { error: "too-large", detail: `${formatBytes(byteLength, fmt)} > ${formatBytes(max, fmt)}` };
}

/** By size alone, for when `stat` or `File.size` is known before the file is read. */
export function sizeVerdict(byteLength: number, limit: DecodeLimit, fmt: FormatBytesOptions = {}): LimitVerdict {
  return byteLength <= limit.maxBytes ? null : tooLarge(byteLength, limit.maxBytes, fmt);
}

/** Size and, where the container names it, duration. */
export function decodeVerdict(bytes: ArrayBuffer, limit: DecodeLimit, fmt: FormatBytesOptions = {}): LimitVerdict {
  const bySize = sizeVerdict(bytes.byteLength, limit, fmt);
  if (bySize !== null) return bySize;
  const sec = audioDurationHint(bytes);
  if (sec === null) {
    if (bytes.byteLength <= limit.maxBytesNoDuration) return null;
    return { ...tooLarge(bytes.byteLength, limit.maxBytesNoDuration, fmt), durationUnknown: true };
  }
  return sec / 60 > limit.maxMin ? { error: "too-long", detail: `${Math.round(sec / 60)} min > ${limit.maxMin} min` } : null;
}
