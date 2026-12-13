// vendored from code-kit@0.124.0, src/ts/pure/diarization.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-03), shaped by its first consumer protocol-droid (Plan 2: speaker diarization in the renderer).
// The pure parts of a pyannote-3.1-style pipeline: windowing, powerset decoding of the segmentation model, the choice of
// speech ranges to embed, agglomerative clustering with centroid linkage, reconstruction of speaker turns from overlapping
// windows, and attribution of ASR text to speakers. The models themselves (segmentation, embedding) are the caller's:
// this module neither runs ONNX nor touches audio. Times are seconds unless a name ends in `Samples`.
//
// Origin of the numbers: pyannote.audio 3.1 `SpeakerDiarization` (powerset 3 speakers / 2 simultaneous, clustering
// threshold 0.7045654963945799, min cluster size 12, embeddings only from non-overlapped speech). The clustering is
// the same method (centroid linkage on L2-normalised embeddings, Euclidean) written without SciPy; the
// `maxEmbeddings` subsample mirrors pyannote's `max_num_embeddings` (pyannote: 1000, here 3000 by default).
//
// Deviation from pyannote for a forced speaker count (`numSpeakers`): pyannote dissolves small clusters first, then
// cuts the dendrogram at exactly k clusters if there are too few large ones (small clusters then count as slots), or
// re-links the large clusters' centroids if there are too many. Here the same centroid-linkage tree keeps merging
// nearest pairs while more than k large clusters remain, and with fewer than k large clusters the threshold is lowered
// (x0.7 per step) and the tree cut again, so outliers never take a speaker slot; with too little data the k largest
// clusters fill the slots. Measured reason: Protocol Droid 2026-11-03, a first version that kept small clusters when
// forcing k merged two real speakers and gave the outliers a slot (accuracy 0.30-0.45 instead of 0.94-0.98).

/** The seven classes of the 3-speaker / at most 2 simultaneous powerset output, in the model's order. */
export const POWERSET_3x2: readonly (readonly number[])[] = [[], [0], [1], [2], [0, 1], [0, 2], [1, 2]];

/** Argmax over the seven powerset logits of each frame → per-frame activity of the three local speakers (frames × 3). */
export function powersetToMultilabel(logits: Float32Array, frames: number): Uint8Array {
  const classes = POWERSET_3x2.length;
  if (logits.length !== frames * classes) {
    throw new Error(`powersetToMultilabel: logits length ${logits.length} does not match ${frames} frames x ${classes} classes`);
  }
  const out = new Uint8Array(frames * 3);
  for (let f = 0; f < frames; f++) {
    let best = 0;
    let bestV = -Infinity;
    for (let c = 0; c < classes; c++) {
      const v = logits[f * classes + c] ?? -Infinity;
      if (v > bestV) {
        bestV = v;
        best = c;
      }
    }
    for (const s of POWERSET_3x2[best] ?? []) out[f * 3 + s] = 1;
  }
  return out;
}

/** Start samples of the sliding windows over a file. Every window has `windowSamples`; the last one ends exactly at
 *  the end of the file (so the tail is covered without padding). A file shorter than one window gets one window at 0
 *  (the caller pads it). */
export function windowStarts(totalSamples: number, windowSamples: number, stepSamples: number): number[] {
  if (!(windowSamples > 0) || !(stepSamples > 0)) throw new Error("windowStarts: window and step must be positive");
  const out: number[] = [];
  for (let s = 0; s + windowSamples <= totalSamples; s += stepSamples) out.push(s);
  if (out.length === 0) return [0];
  const last = out[out.length - 1] ?? 0;
  if (last + windowSamples < totalSamples) out.push(totalSamples - windowSamples);
  return out;
}

export interface SegmentationWindow {
  startSample: number;
  frames: number;
  /** frames × 3, 1 = local speaker active. */
  activity: Uint8Array;
}

export interface EmbeddingRequest {
  /** Index into the windows array. */
  window: number;
  localSpeaker: number;
  /** Absolute sample ranges [from, to) in which this speaker is active and alone. */
  ranges: readonly (readonly [number, number])[];
}

/** For every window and local speaker: the ranges where that speaker is the only one active (overlap is excluded because
 *  a mixed voice would blur the embedding). A speaker with less than `minSpeechSec` of such speech gets no request. */
export function embeddingRequests(
  windows: readonly SegmentationWindow[],
  o: { windowSamples: number; sampleRate: number; minSpeechSec: number },
): EmbeddingRequest[] {
  const out: EmbeddingRequest[] = [];
  windows.forEach((w, wi) => {
    const frameSamples = o.windowSamples / w.frames;
    for (let s = 0; s < 3; s++) {
      const ranges: [number, number][] = [];
      let runStart = -1;
      for (let f = 0; f <= w.frames; f++) {
        let alone = false;
        if (f < w.frames) {
          const a0 = w.activity[f * 3] ?? 0;
          const a1 = w.activity[f * 3 + 1] ?? 0;
          const a2 = w.activity[f * 3 + 2] ?? 0;
          alone = (w.activity[f * 3 + s] ?? 0) === 1 && a0 + a1 + a2 === 1;
        }
        if (alone && runStart < 0) runStart = f;
        if (!alone && runStart >= 0) {
          ranges.push([w.startSample + Math.round(runStart * frameSamples), w.startSample + Math.round(f * frameSamples)]);
          runStart = -1;
        }
      }
      const total = ranges.reduce((n, r) => n + (r[1] - r[0]), 0);
      if (ranges.length > 0 && total / o.sampleRate >= o.minSpeechSec) out.push({ window: wi, localSpeaker: s, ranges });
    }
  });
  return out;
}

export interface ClusterOptions {
  /** Merge while the closest pair of centroids is at most this far apart (Euclidean, L2-normalised embeddings). */
  threshold: number;
  /** Clusters with fewer embeddings are dissolved into the nearest large cluster. */
  minClusterSize: number;
  /** Force this many speakers: small clusters are dissolved first, then the cut is moved until this many large clusters remain. */
  numSpeakers?: number;
  /** Upper bound of embeddings that enter the agglomeration (evenly subsampled); the rest is assigned to the nearest
   *  centroid afterwards. Default 3000 (a 3000² float32 distance matrix is 36 MB). */
  maxEmbeddings?: number;
  /** With fewer embeddings than this, `shortMinClusterSize` replaces `minClusterSize` (never raises it). Both must be set. Short recordings have few
   *  embeddings per person: protocol-droid measured (2026-11-12, K1 to K3, step 2.5 s, 58 excerpts of 60 to 900 s) that 12 loses the second person
   *  in 60 s excerpts (4 of 4) and one of three or four speakers up to 300 s, while 6 was never worse than 12 and 4 split a speaker over 900 s. */
  shortBelow?: number;
  shortMinClusterSize?: number;
}

export const PYANNOTE_31_CLUSTERING: ClusterOptions = { threshold: 0.7045654963945799, minClusterSize: 12 };

function sqDist(a: Float32Array, b: Float32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    const x = (a[i] ?? 0) - (b[i] ?? 0);
    d += x * x;
  }
  return d;
}

function normalised(v: Float32Array): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += (v[i] ?? 0) * (v[i] ?? 0);
  const out = new Float32Array(v.length);
  if (n === 0) return out;
  const inv = 1 / Math.sqrt(n);
  for (let i = 0; i < v.length; i++) out[i] = (v[i] ?? 0) * inv;
  return out;
}

/** Cluster labels (0, 1, 2 ... in order of first occurrence) for the embeddings, same length and order as the input. */
export function clusterEmbeddings(embeddings: readonly Float32Array[], o: ClusterOptions): number[] {
  const n = embeddings.length;
  if (n === 0) return [];
  if (n === 1) return [0];
  const X = embeddings.map(normalised);
  const dim = X[0]?.length ?? 0;
  const maxEmb = Math.max(2, o.maxEmbeddings ?? 3000);
  const m = Math.min(n, maxEmb);
  const sample: number[] = [];
  for (let i = 0; i < m; i++) sample.push(m === n ? i : Math.floor((i * n) / m));

  // --- agglomeration over the sample (centroid linkage, squared Euclidean distances) ---
  const forced = o.numSpeakers !== undefined ? Math.max(1, Math.floor(o.numSpeakers)) : undefined;
  const short = o.shortBelow !== undefined && o.shortMinClusterSize !== undefined && n < o.shortBelow;
  const minSize = Math.max(1, short ? Math.min(o.minClusterSize, o.shortMinClusterSize ?? o.minClusterSize) : o.minClusterSize);
  const agglomerate = (thr2: number): { lab: Int32Array; size: Int32Array; active: Uint8Array } => {
    const cent: Float32Array[] = sample.map((i) => Float32Array.from(X[i] ?? new Float32Array(dim)));
    const size = new Int32Array(m).fill(1);
    const active = new Uint8Array(m).fill(1);
    const lab = new Int32Array(m);
    for (let i = 0; i < m; i++) lab[i] = i;
    const D = new Float32Array(m * m);
    for (let i = 0; i < m; i++) {
      for (let j = i + 1; j < m; j++) {
        const d = sqDist(cent[i] ?? new Float32Array(dim), cent[j] ?? new Float32Array(dim));
        D[i * m + j] = d;
        D[j * m + i] = d;
      }
    }
    const nnIdx = new Int32Array(m).fill(-1);
    const nnDist = new Float32Array(m).fill(Infinity);
    const rescan = (i: number): void => {
      let best = -1;
      let bestD = Infinity;
      for (let j = 0; j < m; j++) {
        if (j === i || !active[j]) continue;
        const d = D[i * m + j] ?? Infinity;
        if (d < bestD) {
          bestD = d;
          best = j;
        }
      }
      nnIdx[i] = best;
      nnDist[i] = bestD;
    };
    for (let i = 0; i < m; i++) rescan(i);

    const largeCount = (): number => {
      let c = 0;
      for (let i = 0; i < m; i++) if (active[i] && (size[i] ?? 0) >= minSize) c++;
      return c;
    };
    let clusters = m;
    while (clusters > 1) {
      let a = -1;
      let best = Infinity;
      for (let i = 0; i < m; i++) {
        if (active[i] && (nnDist[i] ?? Infinity) < best) {
          best = nnDist[i] ?? Infinity;
          a = i;
        }
      }
      if (a < 0) break;
      // Beyond the threshold only a forced count keeps merging, and only while more large clusters than speakers remain.
      if (best > thr2 && (forced === undefined || largeCount() <= forced)) break;
      const b = nnIdx[a] ?? -1;
      if (b < 0) break;
      // merge b into a
      const ca = cent[a] ?? new Float32Array(dim);
      const cb = cent[b] ?? new Float32Array(dim);
      const sa = size[a] ?? 1;
      const sb = size[b] ?? 1;
      for (let k = 0; k < dim; k++) ca[k] = ((ca[k] ?? 0) * sa + (cb[k] ?? 0) * sb) / (sa + sb);
      size[a] = sa + sb;
      active[b] = 0;
      for (let i = 0; i < m; i++) if (lab[i] === b) lab[i] = a;
      for (let j = 0; j < m; j++) {
        if (!active[j] || j === a) continue;
        const d = sqDist(ca, cent[j] ?? new Float32Array(dim));
        D[a * m + j] = d;
        D[j * m + a] = d;
      }
      rescan(a);
      for (let j = 0; j < m; j++) {
        if (!active[j] || j === a) continue;
        if (nnIdx[j] === a || nnIdx[j] === b) rescan(j);
        else if ((D[j * m + a] ?? Infinity) < (nnDist[j] ?? Infinity)) {
          nnIdx[j] = a;
          nnDist[j] = D[j * m + a] ?? Infinity;
        }
      }
      clusters--;
    }
    return { lab, size, active };
  };
  // A forced count with fewer large clusters than speakers means the threshold merged speakers: lower it and cut again.
  let thr = o.threshold;
  let cut = agglomerate(thr * thr);
  const countLarge = (c: { size: Int32Array; active: Uint8Array }): number => {
    let k = 0;
    for (let i = 0; i < m; i++) if (c.active[i] && (c.size[i] ?? 0) >= minSize) k++;
    return k;
  };
  while (forced !== undefined && countLarge(cut) < forced && thr > 1e-3) {
    thr *= 0.7;
    cut = agglomerate(thr * thr);
  }
  const { lab } = cut;

  // --- small clusters dissolve into the nearest large one (also when the count is forced: outliers never take a speaker slot) ---
  const finalLabel = new Int32Array(n).fill(-1);
  const groups = new Map<number, number[]>(); // cluster id → positions in the sample
  for (let i = 0; i < m; i++) {
    const g = groups.get(lab[i] ?? 0);
    if (g) g.push(i);
    else groups.set(lab[i] ?? 0, [i]);
  }
  const bySize = [...groups.keys()].sort((x, y) => (groups.get(y)?.length ?? 0) - (groups.get(x)?.length ?? 0));
  let keep = bySize.filter((g) => (groups.get(g)?.length ?? 0) >= minSize);
  // Too few large clusters (little data): the largest ones fill the speaker slots; without any, the largest alone stays.
  if (keep.length < (forced ?? 1)) keep = bySize.slice(0, Math.min(bySize.length, forced ?? 1));
  // centroids of the kept clusters from their own members
  const keptCentroid = new Map<number, Float32Array>();
  const keptCount = new Map<number, number>();
  for (const g of keep) {
    const c = new Float32Array(dim);
    const members = groups.get(g) ?? [];
    for (const pos of members) {
      const v = X[sample[pos] ?? 0] ?? new Float32Array(dim);
      for (let k = 0; k < dim; k++) c[k] = (c[k] ?? 0) + (v[k] ?? 0);
    }
    for (let k = 0; k < dim; k++) c[k] = (c[k] ?? 0) / Math.max(1, members.length);
    keptCentroid.set(g, c);
    keptCount.set(g, members.length);
  }
  const nearest = (v: Float32Array): number => {
    let bestG = keep[0] ?? 0;
    let bestD = Infinity;
    for (const g of keep) {
      const d = sqDist(v, keptCentroid.get(g) ?? new Float32Array(dim));
      if (d < bestD) {
        bestD = d;
        bestG = g;
      }
    }
    return bestG;
  };
  const keptSet = new Set(keep);
  for (let i = 0; i < m; i++) {
    const g = lab[i] ?? 0;
    finalLabel[sample[i] ?? 0] = keptSet.has(g) ? g : nearest(X[sample[i] ?? 0] ?? new Float32Array(dim));
  }
  for (let i = 0; i < n; i++) if ((finalLabel[i] ?? -1) < 0) finalLabel[i] = nearest(X[i] ?? new Float32Array(dim));

  // --- relabel by first occurrence ---
  const map = new Map<number, number>();
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const g = finalLabel[i] ?? 0;
    let id = map.get(g);
    if (id === undefined) {
      id = map.size;
      map.set(g, id);
    }
    out.push(id);
  }
  return out;
}

export interface SpeakerTurn {
  start: number;
  end: number;
  /** 0, 1, 2 ... in order of first appearance. */
  speaker: number;
}

/** Turns of the global speakers from overlapping windows. `labels[w][s]` is the global (cluster) label of local speaker
 *  `s` in window `w`, or `null` when that speaker got no embedding (too little clean speech): such speech is dropped,
 *  as pyannote does. Per frame the activity of each global speaker is averaged over all windows that cover the frame,
 *  and as many speakers are set active as the rounded mean number of labelled active local speakers says (the ones with
 *  the highest scores). */
export function reconstructTurns(
  windows: readonly SegmentationWindow[],
  labels: readonly (readonly (number | null)[])[],
  o: { windowSamples: number; sampleRate: number; totalSamples: number },
): SpeakerTurn[] {
  const first = windows[0];
  if (!first) return [];
  const frameSamples = o.windowSamples / first.frames;
  const totalFrames = Math.ceil(o.totalSamples / frameSamples);
  const ids = [...new Set(labels.flatMap((l) => l.filter((x): x is number => x !== null)))].sort((a, b) => a - b);
  if (ids.length === 0) return [];
  const index = new Map(ids.map((id, i) => [id, i]));
  const K = ids.length;
  const score = new Float32Array(K * totalFrames);
  const countSum = new Float32Array(totalFrames);
  const cover = new Float32Array(totalFrames);
  windows.forEach((w, wi) => {
    const offset = Math.round(w.startSample / frameSamples);
    const lw = labels[wi] ?? [];
    for (let f = 0; f < w.frames; f++) {
      const g = offset + f;
      if (g < 0 || g >= totalFrames) continue;
      cover[g] = (cover[g] ?? 0) + 1;
      const seen = new Set<number>();
      let active = 0;
      for (let s = 0; s < 3; s++) {
        const label = lw[s];
        if (label === null || label === undefined) continue;
        if ((w.activity[f * 3 + s] ?? 0) !== 1) continue;
        const k = index.get(label);
        if (k === undefined) continue;
        active++;
        if (!seen.has(k)) {
          seen.add(k);
          score[k * totalFrames + g] = (score[k * totalFrames + g] ?? 0) + 1;
        }
      }
      countSum[g] = (countSum[g] ?? 0) + active;
    }
  });

  const activeGrid = new Uint8Array(K * totalFrames);
  for (let g = 0; g < totalFrames; g++) {
    const c = cover[g] ?? 0;
    if (c === 0) continue;
    const want = Math.min(K, Math.round((countSum[g] ?? 0) / c));
    if (want <= 0) continue;
    const order: number[] = [];
    for (let k = 0; k < K; k++) if ((score[k * totalFrames + g] ?? 0) > 0) order.push(k);
    order.sort((a, b) => (score[b * totalFrames + g] ?? 0) - (score[a * totalFrames + g] ?? 0) || a - b);
    for (const k of order.slice(0, want)) activeGrid[k * totalFrames + g] = 1;
  }

  const endLimit = o.totalSamples / o.sampleRate;
  const raw: { start: number; end: number; k: number }[] = [];
  for (let k = 0; k < K; k++) {
    let runStart = -1;
    for (let g = 0; g <= totalFrames; g++) {
      const on = g < totalFrames && activeGrid[k * totalFrames + g] === 1;
      if (on && runStart < 0) runStart = g;
      if (!on && runStart >= 0) {
        raw.push({ start: (runStart * frameSamples) / o.sampleRate, end: Math.min(endLimit, (g * frameSamples) / o.sampleRate), k });
        runStart = -1;
      }
    }
  }
  // number the speakers in order of first appearance
  const firstSeen = new Map<number, number>();
  for (const t of [...raw].sort((a, b) => a.start - b.start || a.k - b.k)) if (!firstSeen.has(t.k)) firstSeen.set(t.k, firstSeen.size);
  return raw
    .map((t) => ({ start: t.start, end: t.end, speaker: firstSeen.get(t.k) ?? 0 }))
    .sort((a, b) => a.start - b.start || a.speaker - b.speaker);
}

export interface TimedText {
  start: number;
  end: number;
  text: string;
  words?: readonly { text: string; start: number; end: number }[];
}

export interface AttributedText extends TimedText {
  speaker: number | null;
}

const SPLIT_SHARE = 0.3;

function overlapPerSpeaker(start: number, end: number, turns: readonly SpeakerTurn[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const t of turns) {
    const ov = Math.min(end, t.end) - Math.max(start, t.start);
    if (ov > 0) m.set(t.speaker, (m.get(t.speaker) ?? 0) + ov);
  }
  return m;
}

function attributeOne(seg: TimedText, turns: readonly SpeakerTurn[], depth: number): AttributedText[] {
  const dur = seg.end - seg.start;
  const per = overlapPerSpeaker(seg.start, seg.end, turns);
  if (per.size === 0) return [{ ...seg, speaker: null }];
  const ranked = [...per.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const [top, second] = ranked;
  const words = seg.words;
  if (top && second && words && words.length >= 2 && dur > 0 && depth < 4 && top[1] / dur > SPLIT_SHARE && second[1] / dur > SPLIT_SHARE) {
    // time of the change: start of the first turn inside the segment that belongs to the other of the two speakers
    const inside = turns
      .filter((t) => (t.speaker === top[0] || t.speaker === second[0]) && Math.min(seg.end, t.end) > Math.max(seg.start, t.start))
      .sort((a, b) => a.start - b.start);
    const firstSpeaker = inside[0]?.speaker;
    const changeTurn = inside.find((t) => t.speaker !== firstSpeaker);
    if (changeTurn) {
      const change = Math.min(seg.end, Math.max(seg.start, changeTurn.start));
      let bestIdx = -1;
      let bestGap = Infinity;
      for (let i = 0; i < words.length - 1; i++) {
        const boundary = ((words[i]?.end ?? 0) + (words[i + 1]?.start ?? 0)) / 2;
        const gap = Math.abs(boundary - change);
        if (gap < bestGap) {
          bestGap = gap;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        const left = words.slice(0, bestIdx + 1);
        const right = words.slice(bestIdx + 1);
        const mk = (ws: typeof words): TimedText => ({
          start: ws[0]?.start ?? seg.start,
          end: ws[ws.length - 1]?.end ?? seg.end,
          text: ws.map((w) => w.text.trim()).join(" "),
          words: ws,
        });
        return [...attributeOne(mk(left), turns, depth + 1), ...attributeOne(mk(right), turns, depth + 1)];
      }
    }
  }
  return [{ ...seg, speaker: top ? top[0] : null }];
}

/** Gives each ASR segment the speaker with the largest overlap in time. When two speakers each cover more than 30 % of
 *  a segment that has word times, the segment is split at the word boundary closest to the change of speaker. A segment
 *  that no turn touches gets `speaker: null`. */
export function attributeSpeakers(asr: readonly TimedText[], turns: readonly SpeakerTurn[]): AttributedText[] {
  return asr.flatMap((seg) => attributeOne(seg, turns, 0));
}
