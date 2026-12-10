// vendored from code-kit@0.121.0, src/ts/web/decode-audio.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-03), shaped by its first consumer protocol-droid (Plan 2: decode a meeting file to mono 16 kHz).
// `decodeAudioData` on an `OfflineAudioContext` created at the target rate resamples while decoding, so the whole file
// never exists twice at the source rate (the "OfflineAudioContext with 16 kHz mono" pattern of the store neighbours,
// protocol-droid spec § 12). The context is injected: `decodeToMono(bytes, 16000, (c, n, r) => new OfflineAudioContext(c, n, r))`.
// Web Audio decodes a whole file into memory; very long files are the caller's concern (it checks the duration first).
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
