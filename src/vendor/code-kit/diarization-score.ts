// vendored from code-kit@0.106.0, src/ts/pure/diarization-score.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-03), shaped by its first consumer protocol-droid (Plan 2: measuring speaker diarization).
// Pure scoring of a speaker-diarization hypothesis against a reference, by speaking time on a fixed raster.
// No I/O, no clock. Contract (protocol-droid Plan 2, "Sprechzeit-Trefferquote"):
//  - raster of `stepSec` (default 10 ms); a raster cell belongs to a turn when its centre lies inside it;
//  - reference speaking time = cells where at least one reference speaker is active, minus a collar of
//    `collarSec` (default 250 ms) on both sides of every reference turn boundary;
//  - hypothesis speakers are mapped one-to-one onto reference speakers so that the correctly assigned
//    time is maximal (Hungarian method, O(n^3), speaker counts are small);
//  - a cell is correct when some active hypothesis speaker is mapped to a reference speaker that is
//    active there; missed = no hypothesis speaker active; confused = active, but none of them correct.

export interface ScoredTurn {
  /** Seconds. */
  start: number;
  /** Seconds. */
  end: number;
  speaker: string;
}

export interface SpeakerTimeScore {
  /** correctSec / referenceSec, 0 when there is no reference speech. */
  accuracy: number;
  referenceSec: number;
  correctSec: number;
  missedSec: number;
  confusedSec: number;
  /** Hypothesis speaker → reference speaker; unmapped hypothesis speakers are absent. */
  mapping: Record<string, string>;
}

export interface SpeakerTimeOptions {
  /** Raster step in seconds. Default 0.01. */
  stepSec?: number;
  /** Collar on both sides of every reference boundary in seconds. Default 0.25. */
  collarSec?: number;
}

/** Element access that is the same under `noUncheckedIndexedAccess` and without it. */
function at(a: ArrayLike<number>, i: number): number {
  return a[i] ?? 0;
}

/** Maximum-weight one-to-one assignment on a rectangular matrix; returns row → column or -1. */
function assignMax(weights: readonly (readonly number[])[], rows: number, cols: number): number[] {
  const n = Math.max(rows, cols);
  if (n === 0) return [];
  let maxW = 0;
  for (const row of weights) for (const w of row) if (w > maxW) maxW = w;
  // Minimisation form: cost = maxW - weight, padded cells cost maxW (weight 0).
  const cost = (i: number, j: number): number => maxW - (weights[i]?.[j] ?? 0);
  const INF = Number.POSITIVE_INFINITY;
  const u = new Float64Array(n + 1);
  const v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(n + 1).fill(INF);
    const used = new Uint8Array(n + 1);
    do {
      used[j0] = 1;
      const i0 = at(p, j0);
      let delta = INF;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost(i0 - 1, j - 1) - at(u, i0) - at(v, j);
        if (cur < at(minv, j)) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (at(minv, j) < delta) {
          delta = at(minv, j);
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          const pj = at(p, j);
          u[pj] = at(u, pj) + delta;
          v[j] = at(v, j) - delta;
        } else {
          minv[j] = at(minv, j) - delta;
        }
      }
      j0 = j1;
    } while (at(p, j0) !== 0);
    do {
      const j1 = at(way, j0);
      p[j0] = at(p, j1);
      j0 = j1;
    } while (j0 !== 0);
  }
  const result = new Array<number>(rows).fill(-1);
  for (let j = 1; j <= n; j++) {
    const i = at(p, j) - 1;
    if (i >= 0 && i < rows && j - 1 < cols) result[i] = j - 1;
  }
  return result;
}

function rasterise(turns: readonly ScoredTurn[], cells: number, step: number): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const turn of turns) {
    let grid = out.get(turn.speaker);
    if (!grid) {
      grid = new Uint8Array(cells);
      out.set(turn.speaker, grid);
    }
    if (!(turn.end > turn.start)) continue;
    const from = Math.max(0, Math.ceil(turn.start / step - 0.5));
    const to = Math.min(cells, Math.ceil(turn.end / step - 0.5));
    for (let i = from; i < to; i++) grid[i] = 1;
  }
  return out;
}

export function speakerTimeAccuracy(
  reference: readonly ScoredTurn[],
  hypothesis: readonly ScoredTurn[],
  opts: SpeakerTimeOptions = {},
): SpeakerTimeScore {
  const step = opts.stepSec ?? 0.01;
  const collar = opts.collarSec ?? 0.25;
  let duration = 0;
  for (const turn of reference) duration = Math.max(duration, turn.end);
  for (const turn of hypothesis) duration = Math.max(duration, turn.end);
  const cells = Math.max(0, Math.ceil(duration / step));

  const ref = rasterise(reference, cells, step);
  const hyp = rasterise(hypothesis, cells, step);
  const refNames = [...ref.keys()];
  const hypNames = [...hyp.keys()];
  const refGrids = [...ref.values()];
  const hypGrids = [...hyp.values()];

  // Collar mask around every reference turn boundary.
  const excluded = new Uint8Array(cells);
  if (collar > 0) {
    for (const turn of reference) {
      if (!(turn.end > turn.start)) continue;
      for (const boundary of [turn.start, turn.end]) {
        const from = Math.max(0, Math.ceil((boundary - collar) / step - 0.5));
        const to = Math.min(cells, Math.floor((boundary + collar) / step - 0.5) + 1);
        for (let i = from; i < to; i++) excluded[i] = 1;
      }
    }
  }

  // Scored cells: some reference speaker is active and the cell is not in a collar.
  const scored = new Uint8Array(cells);
  let scoredCount = 0;
  for (let i = 0; i < cells; i++) {
    if (excluded[i]) continue;
    for (const grid of ref.values()) {
      if (grid[i]) {
        scored[i] = 1;
        scoredCount++;
        break;
      }
    }
  }

  // Shared scored time per (hypothesis speaker, reference speaker).
  const shared: number[][] = hypGrids.map((hg) =>
    refGrids.map((rg) => {
      let count = 0;
      for (let i = 0; i < cells; i++) if (scored[i] && hg[i] && rg[i]) count++;
      return count;
    }),
  );
  const assignment = assignMax(shared, hypNames.length, refNames.length);
  const mapping: Record<string, string> = {};
  const mappedRef: number[] = new Array<number>(hypNames.length).fill(-1);
  hypNames.forEach((hypName, h) => {
    const r = assignment[h] ?? -1;
    const refName = refNames[r];
    if (r >= 0 && refName !== undefined && at(shared[h] ?? [], r) > 0) {
      mapping[hypName] = refName;
      mappedRef[h] = r;
    }
  });

  let correct = 0;
  let missed = 0;
  let confused = 0;
  for (let i = 0; i < cells; i++) {
    if (!scored[i]) continue;
    let anyHyp = false;
    let ok = false;
    for (let h = 0; h < hypGrids.length; h++) {
      if (!hypGrids[h]?.[i]) continue;
      anyHyp = true;
      const r = at(mappedRef, h);
      if (r >= 0 && refGrids[r]?.[i]) {
        ok = true;
        break;
      }
    }
    if (ok) correct++;
    else if (anyHyp) confused++;
    else missed++;
  }

  const toSec = (n: number): number => n * step;
  return {
    accuracy: scoredCount === 0 ? 0 : correct / scoredCount,
    referenceSec: toSec(scoredCount),
    correctSec: toSec(correct),
    missedSec: toSec(missed),
    confusedSec: toSec(confused),
    mapping,
  };
}
