// vendored from code-kit@0.115.0, src/ts/pure/speech-regions.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-03), shaped by protocol-droid (speech/pause decisions from a VAD model's frame probabilities).

export interface SpeechRegion {
  /** Seconds from the start of the audio. */
  start: number;
  end: number;
}

export interface SpeechRegionOptions {
  /** A region opens when the probability reaches this. Default 0.5. */
  onThreshold?: number;
  /** An open region closes when the probability falls below this. Default 0.35. */
  offThreshold?: number;
  /** Regions shorter than this are dropped (after merging). Default 0.25 s. */
  minSpeechSec?: number;
  /** Gaps shorter than this between two regions are closed. Default 0.7 s. */
  minSilenceSec?: number;
}

/** Turns per-frame speech probabilities (one value per `frameSec`) into speech regions: hysteresis between `onThreshold` and
 *  `offThreshold`, then gaps shorter than `minSilenceSec` are merged, then regions shorter than `minSpeechSec` dropped. */
export function speechRegions(probs: Float32Array, frameSec: number, o: SpeechRegionOptions = {}): SpeechRegion[] {
  const on = o.onThreshold ?? 0.5;
  const off = o.offThreshold ?? 0.35;
  const minSpeech = o.minSpeechSec ?? 0.25;
  const minSilence = o.minSilenceSec ?? 0.7;
  const raw: SpeechRegion[] = [];
  let openAt = -1;
  for (let i = 0; i < probs.length; i++) {
    const raw0 = probs[i] ?? 0;
    const p = Number.isFinite(raw0) ? raw0 : 0; // NaN counts as silence (a comparison with NaN would keep a region open)
    if (openAt < 0) {
      if (p >= on) openAt = i;
    } else if (p < off) {
      raw.push({ start: openAt * frameSec, end: i * frameSec });
      openAt = -1;
    }
  }
  if (openAt >= 0) raw.push({ start: openAt * frameSec, end: probs.length * frameSec });

  const merged: SpeechRegion[] = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last !== undefined && r.start - last.end < minSilence) last.end = r.end;
    else merged.push({ ...r });
  }
  return merged.filter((r) => r.end - r.start >= minSpeech);
}

function speechShare(start: number, end: number, regions: readonly SpeechRegion[]): number {
  const dur = end - start;
  if (!(dur > 0)) return regions.some((r) => start >= r.start && start <= r.end) ? 1 : 0;
  let inside = 0;
  for (const r of regions) inside += Math.max(0, Math.min(end, r.end) - Math.max(start, r.start));
  return Math.min(1, inside / dur);
}

/** Drops timed segments (ASR output) that lie in speech for less than `minShare` (default 0.3) of their length: Whisper invents sentences for
 *  silence and noise. A segment without length counts as inside when its point lies in a region. `start`/`end` and the regions share one time axis. */
export function filterBySpeech<T extends { start: number; end: number }>(segments: readonly T[], regions: readonly SpeechRegion[], minShare = 0.3): T[] {
  return segments.filter((s) => speechShare(s.start, s.end, regions) >= minShare);
}
