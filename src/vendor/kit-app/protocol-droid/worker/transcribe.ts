// vendored from obsidian-kit@0.146.0, src/apps/protocol-droid/worker/transcribe.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Spracherkennung im Worker (Plan 2, Aufgabe 9): Whisper über die Pipeline `automatic-speech-recognition` von transformers.js. Die Modelldateien kommen aus dem
// Speicher-Cache des Workers (vom Host nach der Prüfsumme geschickt), nie aus dem Netz. Das Audio wird in Stücken von 30 s mit 5 s Überlappung je Seite
// gelesen (`chunk_length_s`, `stride_length_s`); die Zeiten liegen danach auf der Achse des ganzen Audios.
import { pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import type { TranscribeOptions } from "../core/worker-protocol";
import { asrChunkCount, asrChunksToSegments, tolerateEmptyDecode, trackGenerateWindows, type AsrChunk } from "../../../code-kit/asr-chunks";
import type { TimedText } from "../../../code-kit/diarization";

const SAMPLE_RATE = 16000;
export const CHUNK_SEC = 30;
export const STRIDE_SEC = 5;
/** Neues Audio je Stück: 30 s minus der Überlappung auf beiden Seiten. */
export const CHUNK_STEP_SEC = CHUNK_SEC - 2 * STRIDE_SEC;

const LANGUAGE_NAME = { de: "german", en: "english" } as const;

export class Transcriber {
  private pipe: AutomaticSpeechRecognitionPipeline | null = null;
  private key = "";

  private async load(o: TranscribeOptions): Promise<AutomaticSpeechRecognitionPipeline> {
    const key = `${o.modelId}|${o.device}|${o.dtype.encoder_model}|${o.dtype.decoder_model_merged}`;
    if (this.pipe === null || this.key !== key) {
      await this.pipe?.dispose();
      this.pipe = null;
      const pipe = await pipeline("automatic-speech-recognition", o.modelId, { device: o.device, dtype: o.dtype });
      // Ein Fenster mit Zeitstempel-Paar ohne Text lässt `_decode_asr` an `decode([])` scheitern (K5 mit asr-base): leeres Token-Array = leerer Text (code-kit `tolerateEmptyDecode`).
      tolerateEmptyDecode((pipe as unknown as { tokenizer?: Parameters<typeof tolerateEmptyDecode>[0] }).tokenizer);
      this.pipe = pipe;
      this.key = key;
    }
    return this.pipe;
  }

  /** Lädt das Modell, ohne zu erkennen (Live-Text: die erste Phrase soll nicht auf das Laden warten). */
  async warm(o: TranscribeOptions): Promise<void> {
    await this.load(o);
  }

  async run(
    pcm: Float32Array,
    o: TranscribeOptions,
    onProgress: (done: number, total: number) => void,
    isCancelled: () => boolean,
  ): Promise<{ segments: TimedText[]; timingsMs: Record<string, number> }> {
    const t0 = performance.now();
    const pipe = await this.load(o);
    const t1 = performance.now();
    const durationSec = pcm.length / SAMPLE_RATE;
    const total = asrChunkCount(durationSec, CHUNK_SEC, STRIDE_SEC);
    const options: Record<string, unknown> = {
      chunk_length_s: CHUNK_SEC,
      stride_length_s: STRIDE_SEC,
      return_timestamps: true,
      task: "transcribe",
    };
    if (o.language !== "auto") options["language"] = LANGUAGE_NAME[o.language];
    // `chunk_callback` feuert in transformers.js 4.3.2 nie; gezählt werden die Aufrufe von `model.generate`, einer je Fenster (code-kit `trackGenerateWindows`).
    onProgress(0, total);
    const untrack = trackGenerateWindows((pipe as unknown as { model?: { generate(a: unknown): Promise<unknown> } }).model, total, onProgress, isCancelled, () => new Error("cancelled"));
    let result: unknown;
    try {
      result = await (pipe as unknown as (a: Float32Array, opts: Record<string, unknown>) => Promise<unknown>)(pcm, options);
    } finally {
      untrack?.();
    }
    const r = (Array.isArray(result) ? result[0] : result) as { chunks?: AsrChunk[] } | undefined;
    const t2 = performance.now();
    return {
      segments: asrChunksToSegments(r?.chunks ?? [], durationSec),
      timingsMs: { loadMs: t1 - t0, asrMs: t2 - t1, totalMs: t2 - t0 },
    };
  }
}
