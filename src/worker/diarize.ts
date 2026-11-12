// Sprechertrennung im Worker (Plan 2, Aufgabe 4): Fenster → Segmentierung (pyannote-segmentation-3.0) → Embeddings
// (WeSpeaker ResNet34) → Clustering → Turns. Die reinen Teile liegen im Kit (`diarization`); dieses Modul verdrahtet sie mit den
// Modellen von transformers.js. Die Eingabenamen der Modelle werden zur Laufzeit aus den Session-Metadaten gelesen, nicht fest
// eingetragen (REGISTRY „Feeds metadaten-adaptiv“).
import { AutoModel, AutoModelForAudioFrameClassification, AutoProcessor, type PreTrainedModel } from "@huggingface/transformers";
import type { DiarizeOptions, ProgressStage } from "../core/worker-protocol";
import {
  clusterEmbeddings,
  embeddingRequests,
  powersetToMultilabel,
  reconstructTurns,
  windowStarts,
  type SegmentationWindow,
  type SpeakerTurn,
} from "../vendor/code-kit/diarization";
import { clusteringFor } from "../core/diarize-clustering";

export const SEGMENTATION_MODEL = "onnx-community/pyannote-segmentation-3.0";
export const EMBEDDING_MODEL = "onnx-community/wespeaker-voxceleb-resnet34-LM";
const SAMPLE_RATE = 16000;
/** pyannote 3.x: Fenster von 10 s. */
const WINDOW_SAMPLES = 10 * SAMPLE_RATE;
/** Embeddings nur aus mindestens so viel sauberer Sprache (pyannote 3.1: 0,4 s). */
const MIN_SPEECH_SEC = 0.4;

type Processor = Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>;
type Tensors = Record<string, { data: Float32Array; dims: number[] }>;

/** Die Modelle von transformers.js sind aufrufbar; die Typen dort kennen nur `any` als Ergebnis. */
async function infer(model: PreTrainedModel, processor: Processor, audio: Float32Array): Promise<Tensors> {
  const inputs: unknown = await processor(audio);
  const out: unknown = await (model as unknown as (i: unknown) => Promise<unknown>)(inputs);
  return out as Tensors;
}

export type Progress = (stage: ProgressStage, done: number, total: number) => void;

export class Diarizer {
  private segProcessor: Processor | null = null;
  private segModel: PreTrainedModel | null = null;
  private embProcessor: Processor | null = null;
  private embModel: PreTrainedModel | null = null;
  private embDevice: string | null = null;

  private async segmentation(): Promise<{ processor: Processor; model: PreTrainedModel }> {
    if (!this.segProcessor || !this.segModel) {
      this.segProcessor = await AutoProcessor.from_pretrained(SEGMENTATION_MODEL);
      this.segModel = await AutoModelForAudioFrameClassification.from_pretrained(SEGMENTATION_MODEL, { device: "wasm", dtype: "fp32" });
    }
    return { processor: this.segProcessor, model: this.segModel };
  }

  private async embedding(device: "wasm" | "webgpu"): Promise<{ processor: Processor; model: PreTrainedModel }> {
    if (!this.embProcessor || !this.embModel || this.embDevice !== device) {
      await this.embModel?.dispose?.();
      this.embProcessor = await AutoProcessor.from_pretrained(EMBEDDING_MODEL);
      this.embModel = await AutoModel.from_pretrained(EMBEDDING_MODEL, { device, dtype: "fp32" });
      this.embDevice = device;
    }
    return { processor: this.embProcessor, model: this.embModel };
  }

  /** Ein Segmentierungsaufruf auf einem Fenster; liefert die Form der Ausgabe (Ladeprobe). */
  async probeSegmentation(pcm: Float32Array): Promise<number[]> {
    const { processor, model } = await this.segmentation();
    const out = await infer(model, processor, fit(pcm, WINDOW_SAMPLES));
    const logits = out.logits;
    if (!logits) throw new Error(`segmentation output without logits: ${Object.keys(out).join(",")}`);
    return logits.dims;
  }

  async run(pcm: Float32Array, o: DiarizeOptions, progress: Progress, cancelled: () => boolean): Promise<{ turns: SpeakerTurn[]; timingsMs: Record<string, number> }> {
    const t0 = performance.now();
    const timings: Record<string, number> = {};
    const stepSamples = Math.round(o.stepSec * SAMPLE_RATE);
    const starts = windowStarts(pcm.length, WINDOW_SAMPLES, stepSamples);

    // 1. Segmentierung je Fenster
    const seg = await this.segmentation();
    timings.loadSegmentationMs = performance.now() - t0;
    const tSeg = performance.now();
    const windows: SegmentationWindow[] = [];
    for (let i = 0; i < starts.length; i++) {
      if (cancelled()) throw new Error("cancelled");
      const start = starts[i] ?? 0;
      const slice = fit(pcm.subarray(start, start + WINDOW_SAMPLES), WINDOW_SAMPLES);
      const out = await infer(seg.model, seg.processor, slice);
      const logits = out.logits;
      if (!logits) throw new Error(`segmentation output without logits: ${Object.keys(out).join(",")}`);
      const frames = logits.dims[1] ?? 0;
      windows.push({ startSample: start, frames, activity: powersetToMultilabel(logits.data, frames) });
      if (i % 20 === 0 || i === starts.length - 1) progress("segmentation", i + 1, starts.length);
    }
    timings.segmentationMs = performance.now() - tSeg;

    // 2. Embeddings aus sauberer Sprache
    const requests = embeddingRequests(windows, { windowSamples: WINDOW_SAMPLES, sampleRate: SAMPLE_RATE, minSpeechSec: MIN_SPEECH_SEC });
    const tLoadEmb = performance.now();
    const emb = await this.embedding(o.embeddingDevice);
    timings.loadEmbeddingMs = performance.now() - tLoadEmb;
    const tEmb = performance.now();
    const embeddings: Float32Array[] = [];
    for (let i = 0; i < requests.length; i++) {
      if (cancelled()) throw new Error("cancelled");
      const r = requests[i];
      if (!r) continue;
      const clip = concatRanges(pcm, r.ranges);
      const out = await infer(emb.model, emb.processor, clip);
      const first = out.embeddings ?? Object.values(out)[0];
      if (!first) throw new Error("embedding output is empty");
      embeddings.push(Float32Array.from(first.data));
      if (i % 20 === 0 || i === requests.length - 1) progress("embeddings", i + 1, requests.length);
    }
    timings.embeddingsMs = performance.now() - tEmb;

    // 3. Clustering und Rekonstruktion
    const tCl = performance.now();
    progress("clustering", 0, 1);
    // Kurze Aufnahmen haben zu wenige Einbettungen für die Mindestgröße 12 (Task „Sprechertrennung bei kurzen Aufnahmen“, gemessen in `diarize-clustering.ts`).
    const clusterLabels = clusterEmbeddings(embeddings, clusteringFor(o.clustering, embeddings.length));
    const labels: (number | null)[][] = windows.map(() => [null, null, null]);
    requests.forEach((r, i) => {
      const row = labels[r.window];
      if (row) row[r.localSpeaker] = clusterLabels[i] ?? null;
    });
    const turns = reconstructTurns(windows, labels, { windowSamples: WINDOW_SAMPLES, sampleRate: SAMPLE_RATE, totalSamples: pcm.length });
    progress("clustering", 1, 1);
    timings.clusteringMs = performance.now() - tCl;
    timings.windows = windows.length;
    timings.embeddings = embeddings.length;
    timings.totalMs = performance.now() - t0;
    return { turns, timingsMs: timings };
  }

  async dispose(): Promise<void> {
    await this.segModel?.dispose?.();
    await this.embModel?.dispose?.();
    this.segModel = this.embModel = this.segProcessor = this.embProcessor = null;
    this.embDevice = null;
  }
}

/** Auf genau `n` Samples bringen: kürzer wird mit Stille aufgefüllt. */
function fit(a: Float32Array, n: number): Float32Array {
  if (a.length === n) return a;
  const out = new Float32Array(n);
  out.set(a.subarray(0, n));
  return out;
}

function concatRanges(pcm: Float32Array, ranges: readonly (readonly [number, number])[]): Float32Array {
  let total = 0;
  for (const [a, b] of ranges) total += Math.max(0, Math.min(b, pcm.length) - a);
  const out = new Float32Array(total);
  let pos = 0;
  for (const [a, b] of ranges) {
    const part = pcm.subarray(a, Math.min(b, pcm.length));
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}
