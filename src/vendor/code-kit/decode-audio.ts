// vendored from code-kit@0.131.1, src/ts/web/decode-audio.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-03), shaped by its first consumer protocol-droid (Plan 2: decode a meeting file to mono 16 kHz).
// `decodeAudioData` on an `OfflineAudioContext` created at the target rate resamples while decoding, so the whole file
// never exists twice at the source rate (the "OfflineAudioContext with 16 kHz mono" pattern of the store neighbours,
// protocol-droid spec § 12). The context is injected: `decodeToMono(bytes, 16000, (c, n, r) => new OfflineAudioContext(c, n, r))`.
// Web Audio decodes a whole file into memory; very long files are the caller's concern (it checks the duration first).
import { errorMessage } from "./error-message";
import { mixToMono, resample, type PcmBuffer } from "./pcm";

export interface DecodedAudioLike {
  numberOfChannels: number;
  sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface OfflineContextLike {
  decodeAudioData(bytes: ArrayBuffer): Promise<DecodedAudioLike>;
}

/** Decodes an encoded audio file (m4a, mp3, wav, webm, ogg ...) to mono Float32 at `targetRate`.
 *  Rejects with the decoder's own message when the bytes cannot be decoded. */
export async function decodeToMono(
  bytes: ArrayBuffer,
  targetRate: number,
  createContext: (channels: number, length: number, sampleRate: number) => OfflineContextLike,
): Promise<PcmBuffer> {
  // Length 1 is enough: the context is only used for decoding, never rendered.
  const ctx = createContext(1, 1, targetRate);
  const decoded = await ctx.decodeAudioData(bytes);
  const channels: Float32Array[] = [];
  for (let i = 0; i < decoded.numberOfChannels; i++) channels.push(decoded.getChannelData(i));
  const mono = mixToMono(channels);
  if (mono.length === 0) throw new Error("decoded file contains no audio");
  const pcm: PcmBuffer = { samples: mono, sampleRate: decoded.sampleRate };
  return decoded.sampleRate === targetRate ? pcm : resample(pcm, targetRate);
}

/** Where one file lies on the common axis. */
export interface AxisSegment { file: string; offsetSec: number; durationSec: number }

export interface AudioTimeline { pcm: Float32Array; sampleRate: number; segments: AxisSegment[] }

export interface TimelineDeps {
  readBinary(file: string): Promise<ArrayBuffer>;
  createContext(channels: number, length: number, sampleRate: number): OfflineContextLike;
}

/** One file could not be read or decoded; carries the file so that a message can name it. */
export class AudioDecodeError extends Error {
  constructor(readonly file: string, readonly stage: "read" | "decode", reason: string) {
    super(`${file}: cannot ${stage} (${reason})`);
    this.name = "AudioDecodeError";
  }
}

/** Decodes the files one after another to mono at `targetRate` and joins them on one axis (protocol-droid: the parts of one
 *  meeting recording). The first file that fails rejects with an `AudioDecodeError`. All files are held in memory; check their
 *  size and duration first (`pure/decode-limit`). */
export async function decodeToTimeline(files: readonly string[], targetRate: number, deps: TimelineDeps): Promise<AudioTimeline> {
  const pieces: Float32Array[] = [];
  const segments: AxisSegment[] = [];
  let offset = 0;
  for (const file of files) {
    let bytes: ArrayBuffer;
    try {
      bytes = await deps.readBinary(file);
    } catch (e) {
      throw new AudioDecodeError(file, "read", errorMessage(e));
    }
    let samples: Float32Array;
    try {
      samples = (await decodeToMono(bytes, targetRate, (c, n, r) => deps.createContext(c, n, r))).samples;
    } catch (e) {
      throw new AudioDecodeError(file, "decode", errorMessage(e));
    }
    segments.push({ file, offsetSec: offset / targetRate, durationSec: samples.length / targetRate });
    pieces.push(samples);
    offset += samples.length;
  }
  const pcm = new Float32Array(offset);
  let pos = 0;
  for (const p of pieces) {
    pcm.set(p, pos);
    pos += p.length;
  }
  return { pcm, sampleRate: targetRate, segments };
}
