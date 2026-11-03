// vendored from code-kit@0.49.0, src/ts/pure/asr-chunks.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-03), lifted out of protocol-droid's worker (`chunkCount`, `chunksToSegments`): the pure arithmetic around Whisper's
// long-form mode of transformers.js (`chunk_length_s` / `stride_length_s` and `return_timestamps: true`). The pipeline itself stays with the caller.
import type { TimedText } from "./diarization";

/** One piece of Whisper output as transformers.js returns it with `return_timestamps: true`; the last piece often has no end (`null`). */
export interface AsrChunk {
  text: string;
  timestamp: [number | null, number | null];
}

/** How many pieces `chunk_callback` will report for `durationSec` of audio cut into windows of `chunkSec` with `strideSec` of overlap on each
 *  side (fresh audio per window is `chunkSec − 2 · strideSec`). At least 1, so a progress bar never divides by zero. */
export function asrChunkCount(durationSec: number, chunkSec: number, strideSec: number): number {
  const step = chunkSec - 2 * strideSec;
  return step > 0 ? Math.max(1, Math.ceil(durationSec / step)) : 1;
}

/** Whisper pieces as timed text on the axis of the whole audio: times are clamped into `[0, durationSec]`, a missing start is 0, a missing end the
 *  end of the audio (and never before the start); empty and whitespace-only texts are dropped, the rest is trimmed. */
export function asrChunksToSegments(chunks: readonly AsrChunk[], durationSec: number): TimedText[] {
  const out: TimedText[] = [];
  for (const c of chunks) {
    const text = c.text.trim();
    if (text === "") continue;
    const start = Math.min(durationSec, Math.max(0, c.timestamp[0] ?? 0));
    const end = Math.min(durationSec, Math.max(start, c.timestamp[1] ?? durationSec));
    out.push({ start, end, text });
  }
  return out;
}
