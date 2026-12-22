// vendored from code-kit@0.131.0, src/ts/pure/audio-quality.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-02), shaped by its first consumer protocol-droid (live recording warnings).
// Pure measurement logic for a running recording: level, noise floor, speech gate with hysteresis and
// the findings "silent / too-quiet / noisy / clipping / no-speech". No DOM, no Node, no clock: the caller
// delivers one `FrameStats` (from `frameStats`) roughly every 100 ms plus the time that really passed
// (`dtMs`). Browsers throttle timers in the background, so everything is time-based, never frame-counting.

/** Floor for every dB value; also the value of digital silence. */
const DB_FLOOR = -120;
/** The noise floor never drops below this, however quiet the input is. */
const NOISE_FLOOR_MIN_DB = -90;
/** Non-speech time needed in the floor window before the percentile is trusted. */
const MIN_FLOOR_MS = 1000;
/** A sample counts as clipped from this magnitude. */
const CLIP_SAMPLE = 0.999;

export interface FrameStats {
  /** RMS level in dBFS, lower bound -120. */
  rmsDb: number;
  /** Peak level in dBFS, lower bound -120. */
  peakDb: number;
  /** Share of samples with |x| >= 0.999, 0..1. */
  clippedRatio: number;
  /** Optional verdict of an external speech detector (a VAD) for this frame. Set: it replaces the energy hysteresis for this
   *  frame, the noise floor learns only from frames with `speech === false`, and the SNR is speech level minus floor. Absent:
   *  the energy gate as before, with the SNR taken from the spread (p90 - p10) of all frames in the speech window. */
  speech?: boolean;
}

function toDb(linear: number): number {
  return linear <= 0 ? DB_FLOOR : Math.max(DB_FLOOR, 20 * Math.log10(linear));
}

/** Level statistics of one block of mono Float32 samples in [-1, 1]. */
export function frameStats(samples: Float32Array): FrameStats {
  const n = samples.length;
  if (n === 0) return { rmsDb: DB_FLOOR, peakDb: DB_FLOOR, clippedRatio: 0 };
  let sumSq = 0;
  let peak = 0;
  let clipped = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(samples[i] ?? 0);
    sumSq += a * a;
    if (a > peak) peak = a;
    if (a >= CLIP_SAMPLE) clipped++;
  }
  return { rmsDb: toDb(Math.sqrt(sumSq / n)), peakDb: toDb(peak), clippedRatio: clipped / n };
}

export type QualityKind = "silent" | "too-quiet" | "noisy" | "clipping" | "no-speech";

export interface QualityThresholds {
  /** A frame is silent below this peak. */
  silentPeakDb: number;
  /** Continuous silence needed before `silent` is reported. */
  silentMs: number;
  /** A frame this far above the noise floor starts the speech gate ... */
  speechOnAboveFloorDb: number;
  /** ... if it lasts this long. */
  speechOnMs: number;
  /** While speaking, a frame below floor + this counts towards ending speech ... */
  speechOffAboveFloorDb: number;
  /** ... after this long. */
  speechOffMs: number;
  /** Window of non-speech frames the noise floor is taken from. */
  floorWindowMs: number;
  /** Percentile (0..1) of their `rmsDb` that is the noise floor. */
  floorPercentile: number;
  /** Window of speech frames the speech level is taken from. */
  speechWindowMs: number;
  /** Speech needed in that window before speech level and SNR exist. */
  minSpeechMs: number;
  /** `too-quiet` when the speech level is below this. */
  tooQuietSpeechDb: number;
  /** `noisy` when the SNR is below this. */
  noisySnrDb: number;
  /** `noisy` is reported only after the condition has held this long without a break (no flicker on a short dip). */
  noisyOnMs: number;
  /** A frame with at least this `clippedRatio` is a clipping hit ... */
  clippingRatio: number;
  /** ... and this many hits ... */
  clippingHits: number;
  /** ... within this window report `clipping`. */
  clippingWindowMs: number;
  /** Signal without speech for this long reports `no-speech`. */
  noSpeechMs: number;
  /** A finding ends only after its condition has been false this long. */
  clearMs: number;
  /** Speech without a pause for this long is checked for being steady noise (start value, calibrate). */
  maxSpeechRunMs: number;
  /** A run that long counts as steady noise when its level spread (p90 - p10 of `rmsDb`) is below this (start value, calibrate). */
  steadyNoiseSpreadDb: number;
}

/** Starting values (spec decision [C], calibrated later). */
export const DEFAULT_QUALITY_THRESHOLDS: QualityThresholds = {
  silentPeakDb: -60,
  silentMs: 4000,
  speechOnAboveFloorDb: 12,
  speechOnMs: 100,
  speechOffAboveFloorDb: 6,
  speechOffMs: 700,
  floorWindowMs: 30000,
  floorPercentile: 0.1,
  speechWindowMs: 10000,
  minSpeechMs: 3000,
  tooQuietSpeechDb: -40,
  noisySnrDb: 12, // calibration 2026-11-03, corpus v1: kept (speech path: 0 % at 20/30 dB on the C series, 5.2 % K2 and 2.9 % K4 at 20 dB (quieter speakers), 98 to 100 % at 10 dB; see the calibration test)
  noisyOnMs: 1000,
  clippingRatio: 0.001,
  clippingHits: 3,
  clippingWindowMs: 5000,
  noSpeechMs: 30000,
  clearMs: 2000,
  maxSpeechRunMs: 20000,
  steadyNoiseSpreadDb: 8,
};

interface Entry {
  dtMs: number;
  rmsDb: number;
  clippedRatio: number;
  speech: boolean;
  /** True when `speech` came from the caller (a detector), not from the energy gate. */
  external: boolean;
}

interface Hold {
  /** Time the condition has been continuously true. */
  onMs: number;
  /** Time the condition has been continuously false. */
  offMs: number;
  active: boolean;
}

const HOLD_START: Hold = { onMs: 0, offMs: 0, active: false };

/**
 * Running measurement state. Opaque: callers only go through `updateQuality` and `qualitySnapshot`.
 * Treated as immutable, `updateQuality` returns a new state. The ring is bounded by the time windows.
 */
export interface QualityState {
  readonly ring: readonly Entry[];
  /** Time the speech gate has been open without a pause. */
  readonly runMs: number;
  readonly speaking: boolean;
  readonly aboveMs: number;
  readonly belowMs: number;
  readonly levelDb: number;
  readonly peakDb: number;
  readonly noiseFloorDb: number;
  readonly speechLevelDb: number | null;
  /** SNR as the findings use it: speech level minus floor with an external verdict, spread of the speech window without. */
  readonly snrDb: number | null;
  readonly silent: Hold;
  readonly tooQuiet: Hold;
  readonly noisy: Hold;
  readonly clipping: Hold;
  readonly noSpeech: Hold;
}

export function createQualityState(): QualityState {
  return {
    ring: [],
    runMs: 0,
    speaking: false,
    aboveMs: 0,
    belowMs: 0,
    levelDb: DB_FLOOR,
    peakDb: DB_FLOOR,
    noiseFloorDb: NOISE_FLOOR_MIN_DB,
    speechLevelDb: null,
    snrDb: null,
    silent: HOLD_START,
    tooQuiet: HOLD_START,
    noisy: HOLD_START,
    clipping: HOLD_START,
    noSpeech: HOLD_START,
  };
}

/** Index of the oldest entry still inside the last `windowMs` (the entry crossing the border is kept). */
function windowStart(ring: readonly Entry[], windowMs: number): number {
  let acc = 0;
  for (let i = ring.length - 1; i >= 0; i--) {
    acc += ring[i]?.dtMs ?? 0;
    if (acc >= windowMs) return i;
  }
  return 0;
}

/** Time-weighted percentile (0..1) of `rmsDb`; null for an empty list. */
function weightedPercentile(items: readonly Entry[], p: number): number | null {
  if (items.length === 0) return null;
  const sorted = [...items].sort((a, b) => a.rmsDb - b.rmsDb);
  const total = sorted.reduce((s, e) => s + e.dtMs, 0);
  const target = p * total;
  let acc = 0;
  for (const e of sorted) {
    acc += e.dtMs;
    if (acc >= target) return e.rmsDb;
  }
  return sorted[sorted.length - 1]?.rmsDb ?? null;
}

/**
 * Noise floor: percentile of the non-speech frames in the floor window. Until enough of them exist, the
 * minimum `rmsDb` of the frames in that window (plus `extraRmsDb`, the frame not yet in the ring), so a
 * single digital-zero frame cannot pin the floor once it has left the window.
 */
function noiseFloor(ring: readonly Entry[], t: QualityThresholds, extraRmsDb?: number, previousDb: number = NOISE_FLOOR_MIN_DB): number {
  const win = ring.slice(windowStart(ring, t.floorWindowMs));
  const quiet = win.filter((e) => !e.speech);
  const quietMs = quiet.reduce((s, e) => s + e.dtMs, 0);
  let raw = quietMs >= MIN_FLOOR_MS ? weightedPercentile(quiet, t.floorPercentile) : null;
  if (raw === null) {
    raw = win.reduce((m, e) => (e.external && e.speech ? m : Math.min(m, e.rmsDb)), extraRmsDb ?? Infinity);
    // Nothing but externally flagged speech in the window (a long monologue): keep what was learned from the pauses before.
    if (!Number.isFinite(raw)) raw = previousDb;
  }
  return Math.max(NOISE_FLOOR_MIN_DB, raw);
}

/** p90 - p10 of `rmsDb` over all frames of the last `windowMs`, speech or not: what the signal itself says about speech against its pauses. */
function spreadDb(ring: readonly Entry[], windowMs: number): number | null {
  const win = ring.slice(windowStart(ring, windowMs));
  const lo = weightedPercentile(win, 0.1);
  const hi = weightedPercentile(win, 0.9);
  return lo === null || hi === null ? null : hi - lo;
}

function speechLevel(ring: readonly Entry[], t: QualityThresholds): number | null {
  const speech = ring.slice(windowStart(ring, t.speechWindowMs)).filter((e) => e.speech);
  const speechMs = speech.reduce((s, e) => s + e.dtMs, 0);
  if (speechMs < t.minSpeechMs) return null;
  return weightedPercentile(speech, 0.5);
}

/**
 * A finding qualifies when its condition has held for `needMs` without a break. Once active it stays
 * active while a qualifying run is going on and ends `clearMs` after that run ended: a short break that
 * is itself too short to qualify (a speech pause in a quiet room) must not restart the clear timer.
 */
function stepHold(h: Hold, cond: boolean, dtMs: number, needMs: number, clearMs: number): Hold {
  const onMs = cond ? h.onMs + dtMs : 0;
  const qualifying = cond && onMs >= needMs;
  const offMs = qualifying ? 0 : h.offMs + dtMs;
  const active = h.active ? offMs < clearMs : qualifying;
  return { onMs, offMs, active };
}

/**
 * Take one frame into account. `dtMs` is the time that really passed since the previous frame
 * (not the nominal interval). Returns a new state; the argument is not modified.
 */
export function updateQuality(
  state: QualityState,
  frame: FrameStats,
  dtMs: number,
  t: QualityThresholds = DEFAULT_QUALITY_THRESHOLDS,
): QualityState {
  if (!Number.isFinite(dtMs) || dtMs <= 0) return state;

  // Speech gate. An external verdict (`frame.speech`) decides by itself; otherwise the energy hysteresis runs, relative to the
  // floor as it stood before this frame.
  const external = frame.speech !== undefined;
  let { speaking, aboveMs, belowMs } = state;
  let isSpeech: boolean;
  if (external) {
    speaking = frame.speech === true;
    aboveMs = 0;
    belowMs = 0;
    isSpeech = speaking;
  } else {
    const floorBefore = noiseFloor(state.ring, t, frame.rmsDb, state.noiseFloorDb);
    if (!speaking) {
      belowMs = 0;
      aboveMs = frame.rmsDb >= floorBefore + t.speechOnAboveFloorDb ? aboveMs + dtMs : 0;
      if (aboveMs >= t.speechOnMs) {
        speaking = true;
        aboveMs = 0;
      }
    } else {
      aboveMs = 0;
      belowMs = frame.rmsDb < floorBefore + t.speechOffAboveFloorDb ? belowMs + dtMs : 0;
      if (belowMs >= t.speechOffMs) {
        speaking = false;
        belowMs = 0;
      }
    }
    isSpeech = speaking && frame.rmsDb >= floorBefore + t.speechOffAboveFloorDb;
  }

  let full: Entry[] = [...state.ring, { dtMs, rmsDb: frame.rmsDb, clippedRatio: frame.clippedRatio, speech: isSpeech, external }];
  let runMs = speaking ? state.runMs + dtMs : 0;
  let noSpeech = state.noSpeech;

  // A gate that never closes while the level barely moves is steady noise (fan, music, a louder room), not
  // speech. The floor evidence from before the run is stale then: re-base on the run, count it as no speech.
  if (!external && speaking && runMs >= t.maxSpeechRunMs) {
    const run = full.slice(windowStart(full, runMs));
    const lo = weightedPercentile(run, 0.1);
    const hi = weightedPercentile(run, 0.9);
    if (lo !== null && hi !== null && hi - lo < t.steadyNoiseSpreadDb) {
      full = run.map((e) => ({ ...e, speech: false, external: false }));
      speaking = false;
      aboveMs = 0;
      belowMs = 0;
      runMs = 0;
      noSpeech = { ...noSpeech, onMs: Math.max(noSpeech.onMs, run.reduce((n, e) => n + e.dtMs, 0)) };
    }
  }
  const keep = windowStart(full, Math.max(t.floorWindowMs, t.speechWindowMs, t.clippingWindowMs));
  const ring = keep > 0 ? full.slice(keep) : full;

  const noiseFloorDb = noiseFloor(ring, t, undefined, state.noiseFloorDb);
  const speechLevelDb = speechLevel(ring, t);
  const snr = speechLevelDb === null ? null : external ? speechLevelDb - noiseFloorDb : spreadDb(ring, t.speechWindowMs);

  const clipHits = ring.slice(windowStart(ring, t.clippingWindowMs)).filter((e) => e.clippedRatio >= t.clippingRatio).length;
  const isSilent = frame.peakDb < t.silentPeakDb;

  return {
    ring,
    runMs,
    speaking,
    aboveMs,
    belowMs,
    levelDb: frame.rmsDb,
    peakDb: frame.peakDb,
    noiseFloorDb,
    speechLevelDb,
    snrDb: snr,
    silent: stepHold(state.silent, isSilent, dtMs, t.silentMs, t.clearMs),
    tooQuiet: stepHold(state.tooQuiet, speechLevelDb !== null && speechLevelDb < t.tooQuietSpeechDb, dtMs, 0, t.clearMs),
    noisy: stepHold(state.noisy, snr !== null && snr < t.noisySnrDb, dtMs, t.noisyOnMs, t.clearMs),
    clipping: stepHold(state.clipping, clipHits >= t.clippingHits, dtMs, 0, t.clearMs),
    noSpeech: stepHold(noSpeech, !speaking && !isSilent, dtMs, t.noSpeechMs, t.clearMs),
  };
}

export interface QualitySnapshot {
  /** RMS of the latest frame. */
  levelDb: number;
  /** Peak of the latest frame. */
  peakDb: number;
  noiseFloorDb: number;
  /** Median RMS of speech frames; null until `minSpeechMs` of speech lie in the window. */
  speechLevelDb: number | null;
  /** With an external speech verdict: speech level minus noise floor; without: the spread (p90 - p10) of the speech window. Null together with `speechLevelDb`. */
  snrDb: number | null;
  speaking: boolean;
  /** Active findings by severity: silent, clipping, too-quiet, noisy, no-speech. */
  active: readonly QualityKind[];
}

export function qualitySnapshot(state: QualityState): QualitySnapshot {
  const silent = state.silent.active;
  const active: QualityKind[] = [];
  if (silent) active.push("silent");
  if (state.clipping.active) active.push("clipping");
  if (state.tooQuiet.active) active.push("too-quiet");
  if (state.noisy.active) active.push("noisy");
  if (state.noSpeech.active && !silent) active.push("no-speech");
  return {
    levelDb: state.levelDb,
    peakDb: state.peakDb,
    noiseFloorDb: state.noiseFloorDb,
    speechLevelDb: state.speechLevelDb,
    snrDb: state.snrDb,
    speaking: state.speaking,
    active,
  };
}

/** A finding over a span of a recording, in seconds. */
export interface QualityInterval { kind: QualityKind; start: number; end: number }

export const QUALITY_FRAME_MS = 100;

export interface QualityTimelineOptions {
  /** Length of one measured frame, default `QUALITY_FRAME_MS`. */
  frameMs?: number;
  /** Overrides single values of `DEFAULT_QUALITY_THRESHOLDS`. */
  thresholds?: Partial<QualityThresholds>;
}

/** The findings over a whole decoded recording, by the same path as the live display (`frameStats`, `updateQuality`), so that a
 *  recording and an import are judged alike. `speech` is an optional verdict per point in time (a VAD); without it the energy
 *  hysteresis decides. A rest shorter than one frame is not measured; a rate that gives no whole sample per frame gives `[]`.
 *  Origin: protocol-droid `core/quality-timeline.ts` (Welle 48, F32). */
export function qualityTimeline(
  pcm: Float32Array,
  sampleRate: number,
  speech?: (tSec: number) => boolean,
  opts: QualityTimelineOptions = {},
): QualityInterval[] {
  const frameMs = opts.frameMs ?? QUALITY_FRAME_MS;
  const frame = Math.round((sampleRate * frameMs) / 1000);
  if (!(frame >= 1)) return [];
  const thresholds = { ...DEFAULT_QUALITY_THRESHOLDS, ...opts.thresholds };
  let state = createQualityState();
  const open = new Map<QualityKind, number>();
  const out: QualityInterval[] = [];
  const frames = Math.floor(pcm.length / frame);
  for (let i = 0; i < frames; i++) {
    const t = (i * frame) / sampleRate;
    const stats = frameStats(pcm.subarray(i * frame, (i + 1) * frame));
    state = updateQuality(state, speech ? { ...stats, speech: speech(t) } : stats, frameMs, thresholds);
    const active = new Set(qualitySnapshot(state).active);
    for (const kind of active) if (!open.has(kind)) open.set(kind, t);
    for (const [kind, start] of [...open]) {
      if (!active.has(kind)) {
        out.push({ kind, start, end: t });
        open.delete(kind);
      }
    }
  }
  const end = (frames * frame) / sampleRate;
  for (const [kind, start] of open) out.push({ kind, start, end });
  return out.sort((a, b) => a.start - b.start || a.kind.localeCompare(b.kind));
}
