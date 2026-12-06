// vendored from obsidian-kit@0.136.0, src/apps/protocol-droid/worker/vad.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Sprachaktivität im Worker (Plan 2, Aufgabe 10): Silero VAD v5 (ONNX, MIT) über transformers.js. Das Modell nimmt 512 Samples je Schritt bei 16 kHz,
// dazu die letzten 64 Samples des vorigen Schritts als Kontext (Eingabe 576 Samples) und den Zustand [2, 1, 128]. Gemessen 2026-11-03 an K1 in onnxruntime-node:
// MIT Kontext 0,93 mittlere Wahrscheinlichkeit in Sprache und 0,000 in Pausen, ohne Kontext 0,90 und 0,26 — der Kontext gehört dazu.
import { AutoModel, Tensor, type PreTrainedModel } from "@huggingface/transformers";

export const VAD_MODEL = "onnx-community/silero-vad";
export const VAD_STEP = 512;
const CTX = 64;
const SAMPLE_RATE = 16000;
export const VAD_FRAME_SEC = VAD_STEP / SAMPLE_RATE;
/** Schalter mit Hysterese für den Strom: ein, wenn die Wahrscheinlichkeit 0,5 erreicht, aus, wenn sie unter 0,35 fällt. */
const ON = 0.5;
const OFF = 0.35;

type Out = { output: { data: Float32Array }; stateN: Tensor };

export class VadStream {
  private state: Tensor = new Tensor("float32", new Float32Array(2 * 128), [2, 1, 128]);
  private context = new Float32Array(CTX);
  private carry = new Float32Array(0);
  private speaking = false;
  /** Gefütterte Samples insgesamt (für die Audio-Uhr). */
  fed = 0;

  constructor(private readonly model: PreTrainedModel) {}

  private async step(chunk: Float32Array): Promise<number> {
    const input = new Float32Array(CTX + VAD_STEP);
    input.set(this.context, 0);
    input.set(chunk, CTX);
    const sr = new Tensor("int64", BigInt64Array.from([BigInt(SAMPLE_RATE)]), []);
    const out = (await (this.model as unknown as (i: unknown) => Promise<unknown>)({ input: new Tensor("float32", input, [1, CTX + VAD_STEP]), state: this.state, sr })) as Out;
    this.state = out.stateN;
    this.context = chunk.slice(VAD_STEP - CTX);
    return out.output.data[0] ?? 0;
  }

  /** Wahrscheinlichkeiten je vollem Schritt; ein Rest unter 512 Samples wartet auf den nächsten Aufruf. */
  async push(pcm: Float32Array): Promise<number[]> {
    this.fed += pcm.length;
    const all = new Float32Array(this.carry.length + pcm.length);
    all.set(this.carry, 0);
    all.set(pcm, this.carry.length);
    const probs: number[] = [];
    let i = 0;
    for (; i + VAD_STEP <= all.length; i += VAD_STEP) probs.push(await this.step(all.subarray(i, i + VAD_STEP)));
    this.carry = all.slice(i);
    return probs;
  }

  /** Letzter Rest, mit Nullen auf 512 aufgefüllt (Ende des Audios). */
  async flush(): Promise<number | null> {
    if (this.carry.length === 0) return null;
    const padded = new Float32Array(VAD_STEP);
    padded.set(this.carry, 0);
    this.carry = new Float32Array(0);
    return this.step(padded);
  }

  /** Urteil des Stroms nach einer Folge von Wahrscheinlichkeiten (mit Hysterese). */
  judge(probs: readonly number[]): boolean {
    for (const p of probs) this.speaking = this.speaking ? p >= OFF : p >= ON;
    return this.speaking;
  }
}

export class Vad {
  private model: PreTrainedModel | null = null;

  private async load(): Promise<PreTrainedModel> {
    this.model ??= await AutoModel.from_pretrained(VAD_MODEL, { config: { model_type: "custom" } as never, dtype: "fp32", device: "wasm" });
    return this.model;
  }

  async stream(): Promise<VadStream> {
    return new VadStream(await this.load());
  }

  /** Das ganze Audio: eine Wahrscheinlichkeit je 512-Samples-Schritt (32 ms). */
  async run(pcm: Float32Array, onProgress: (done: number, total: number) => void, isCancelled: () => boolean): Promise<{ probs: Float32Array; frameSec: number; timingsMs: Record<string, number> }> {
    const t0 = performance.now();
    const stream = await this.stream();
    const total = Math.ceil(pcm.length / VAD_STEP);
    const probs = new Float32Array(total);
    let n = 0;
    const BATCH = VAD_STEP * 256;
    for (let i = 0; i < pcm.length; i += BATCH) {
      if (isCancelled()) throw new Error("cancelled");
      for (const p of await stream.push(pcm.subarray(i, Math.min(pcm.length, i + BATCH)))) probs[n++] = p;
      onProgress(n, total);
    }
    const last = await stream.flush();
    if (last !== null && n < total) probs[n++] = last;
    return { probs: probs.subarray(0, n), frameSec: VAD_FRAME_SEC, timingsMs: { totalMs: performance.now() - t0 } };
  }
}
