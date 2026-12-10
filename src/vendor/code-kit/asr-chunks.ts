// vendored from code-kit@0.121.0, src/ts/pure/asr-chunks.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-03), lifted out of protocol-droid's worker (`chunkCount`, `chunksToSegments`): the pure arithmetic around Whisper's
// long-form mode of transformers.js (`chunk_length_s` / `stride_length_s` and `return_timestamps: true`). The pipeline itself stays with the caller.
import type { TimedText } from "./diarization";

/** One piece of Whisper output as transformers.js returns it with `return_timestamps: true`; the last piece often has no end (`null`). */
export interface AsrChunk {
  text: string;
  timestamp: [number | null, number | null];
}

/** How many windows transformers.js cuts `durationSec` of audio into with windows of `chunkSec` and `strideSec` of overlap on each side (fresh audio per
 *  window is `chunkSec − 2 · strideSec`; the last window is the first whose end reaches the end of the audio). It calls `model.generate` once per window
 *  (see {@link trackGenerateWindows}); `chunk_callback` does not exist in transformers.js 4.3.2 (0 calls, measured 2026-11-12). Before 0.64.0 this counted
 *  `ceil(duration / step)`, one window too many for most lengths, so a progress bar stopped at n−1 of n. At least 1. */
export function asrChunkCount(durationSec: number, chunkSec: number, strideSec: number): number {
  const step = chunkSec - 2 * strideSec;
  if (!(step > 0) || durationSec <= chunkSec) return 1;
  return Math.ceil((durationSec - chunkSec) / step) + 1;
}

/** Anything with a `generate` method, such as `pipeline.model` of transformers.js. */
export interface GenerateLike {
  generate(args: unknown): Promise<unknown>;
}

/** Hooks `model.generate`: calls `onProgress(done, total)` after each window and checks `isCancelled` before each (throwing what `makeCancelError`
 *  returns). Returns the undo function, or `null` when the model has no `generate` (library changed: no progress, nothing broken). Measured 2026-11-12
 *  (transformers.js 4.3.2, whisper-base, 63 s of audio, 3 windows): `chunk_callback` 0 calls, `streamer.end()` 5 calls (once per seek pass of the
 *  timestamp loop), `model.generate` 3 calls. */
export function trackGenerateWindows(
  model: Partial<GenerateLike> | undefined,
  total: number,
  onProgress: (done: number, total: number) => void,
  isCancelled: () => boolean,
  makeCancelError: () => Error,
): (() => void) | null {
  if (model === undefined || typeof model.generate !== "function") return null;
  const original = model.generate;
  let done = 0;
  model.generate = async (args: unknown): Promise<unknown> => {
    if (isCancelled()) throw makeCancelError();
    const out = await original.call(model, args);
    done = Math.min(total, done + 1);
    onProgress(done, total);
    return out;
  };
  return () => {
    model.generate = original;
  };
}

/** Anything with a `decode` method, such as `pipeline.tokenizer` of transformers.js. */
export interface DecodeLike {
  decode(ids: unknown, args?: unknown): string;
}

/** Hooks `tokenizer.decode`: an EMPTY ARRAY of token ids decodes to `""` instead of reaching the original; everything else is passed through
 *  unchanged (same `this`, same arguments). Returns the undo function, or `null` when the tokenizer has no `decode` (library changed: no guard,
 *  nothing broken) — the same shape as {@link trackGenerateWindows}. Why (reported by protocol-droid, 2026-11-15, reproduced there in Node with
 *  the real tokenizer, not measured in code-kit): transformers.js 4.3.2 calls `decode([])` in `_decode_asr` (`tokenization_whisper.js:200`) when a
 *  Whisper window holds a pair of timestamps without text between them (tokens `[50364, 50374]`), and `decode` throws "token_ids must be a
 *  non-empty array of integers"; a 60-minute recording then failed as a whole. A typed array or a tensor is not an array and is passed through. */
export function tolerateEmptyDecode(tokenizer: Partial<DecodeLike> | undefined): (() => void) | null {
  if (tokenizer === undefined || typeof tokenizer.decode !== "function") return null;
  const original = tokenizer.decode;
  tokenizer.decode = (ids: unknown, args?: unknown): string => (Array.isArray(ids) && ids.length === 0 ? "" : original.call(tokenizer, ids, args));
  return () => {
    tokenizer.decode = original;
  };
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
