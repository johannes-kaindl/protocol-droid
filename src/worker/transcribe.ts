// Spracherkennung im Worker (Plan 2, Aufgabe 9): Whisper über die Pipeline `automatic-speech-recognition` von transformers.js. Die Modelldateien kommen aus dem
// Speicher-Cache des Workers (vom Host nach der Prüfsumme geschickt), nie aus dem Netz. Das Audio wird in Stücken von 30 s mit 5 s Überlappung je Seite
// gelesen (`chunk_length_s`, `stride_length_s`); die Zeiten liegen danach auf der Achse des ganzen Audios.
import { pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import type { TranscribeOptions } from "../core/worker-protocol";
import type { TimedText } from "../vendor/code-kit/diarization";

const SAMPLE_RATE = 16000;
export const CHUNK_SEC = 30;
export const STRIDE_SEC = 5;
/** Neues Audio je Stück: 30 s minus der Überlappung auf beiden Seiten. */
export const CHUNK_STEP_SEC = CHUNK_SEC - 2 * STRIDE_SEC;

/** Zahl der Stücke, die `chunk_callback` meldet (für die Fortschrittsanzeige). */
export function chunkCount(durationSec: number): number {
  return Math.max(1, Math.ceil(durationSec / CHUNK_STEP_SEC));
}

const LANGUAGE_NAME = { de: "german", en: "english" } as const;

interface AsrChunk { text: string; timestamp: [number | null, number | null] }

/** Whisper meldet Zeitstempel je Stück; das letzte hat oft kein Ende (`null`). Leere und reine Leerzeichen-Texte entfallen. */
export function chunksToSegments(chunks: readonly AsrChunk[], durationSec: number): TimedText[] {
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

export class Transcriber {
  private pipe: AutomaticSpeechRecognitionPipeline | null = null;
  private key = "";

  private async load(o: TranscribeOptions): Promise<AutomaticSpeechRecognitionPipeline> {
    const key = `${o.modelId}|${o.device}|${o.dtype.encoder_model}|${o.dtype.decoder_model_merged}`;
    if (this.pipe === null || this.key !== key) {
      await this.pipe?.dispose();
      this.pipe = null;
      this.pipe = await pipeline("automatic-speech-recognition", o.modelId, { device: o.device, dtype: o.dtype });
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
    const total = chunkCount(durationSec);
    let done = 0;
    const options: Record<string, unknown> = {
      chunk_length_s: CHUNK_SEC,
      stride_length_s: STRIDE_SEC,
      return_timestamps: true,
      task: "transcribe",
      chunk_callback: (): void => {
        if (isCancelled()) throw new Error("cancelled");
        done = Math.min(total, done + 1);
        onProgress(done, total);
      },
    };
    if (o.language !== "auto") options["language"] = LANGUAGE_NAME[o.language];
    const result = await (pipe as unknown as (a: Float32Array, opts: Record<string, unknown>) => Promise<unknown>)(pcm, options);
    const r = (Array.isArray(result) ? result[0] : result) as { chunks?: AsrChunk[] } | undefined;
    const t2 = performance.now();
    return {
      segments: chunksToSegments(r?.chunks ?? [], durationSec),
      timingsMs: { loadMs: t1 - t0, asrMs: t2 - t1, totalMs: t2 - t0 },
    };
  }
}
