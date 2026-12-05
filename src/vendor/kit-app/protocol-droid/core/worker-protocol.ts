// vendored from obsidian-kit@0.126.0, src/apps/protocol-droid/core/worker-protocol.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Nachrichten zwischen Engine-Host (Hauptthread) und pd-worker (Plan 2, Aufgabe 3). Nur Typen und eine Konstante; kein Import
// von `obsidian`, damit der Worker-Bundle sie ohne Ballast einbindet.
import type { AssetSetId } from "./engine-manifest";
import type { ClusterOptions, SpeakerTurn, TimedText } from "../../../code-kit/diarization";

/** Fiktiver Host für den Speicher-Cache im Worker: kein DNS, kein Netz (`.invalid`). Der Worker setzt `env.remoteHost` darauf. */
export const MODEL_REMOTE_HOST = "https://protocol-droid.invalid/";

export type Device = "wasm" | "webgpu";
/** Datei-Variante eines ONNX-Teils (transformers.js `dtype`): q8 → `_quantized`, fp32 → ohne Suffix. */
export type Dtype = "fp32" | "fp16" | "q8" | "q4" | "q4f16";

export interface DiarizeOptions {
  /** Schritt der Segmentierungsfenster in Sekunden (pyannote-Vorgabe 1,0). */
  stepSec: 1 | 2.5;
  /** Gerät für das Embedding-Modell; die Segmentierung läuft immer auf `wasm`. */
  embeddingDevice: Device;
  clustering: ClusterOptions;
}

export interface TranscribeOptions {
  language: "de" | "en" | "auto";
  device: Device;
  /** Hugging-Face-Kennung des Modells (Schlüssel im Speicher-Cache des Workers) und die Datei-Variante je ONNX-Teil. */
  modelId: string;
  dtype: { encoder_model: Dtype; decoder_model_merged: Dtype };
}

/** Strom für die Aufnahme. Aufgabe 10: `vad` = Sprachurteil für die Qualitätsmessung. Aufgabe 11: mit `model` zusätzlich Live-Text (Phrasenschnitt auf der VAD-Wahrscheinlichkeit,
 *  je Phrase eine Spracherkennung). Der Worker kennt das Manifest nicht (seine Prüfsumme stünde sonst in ihm selbst), darum löst der Host `model` auf und schickt `modelId` und
 *  `dtype` mit. */
export interface LiveOptions {
  vad: boolean;
  /** Menge des Live-Modells (`asr-base`, `asr-small`); ohne sie gibt es keinen Live-Text. */
  model?: AssetSetId;
  device?: Device;
  /** `de`, `en` oder `auto`; anderes gilt als `auto`. */
  language?: string;
  /** Hugging-Face-Kennung und Datei-Varianten des Modells (wie `TranscribeOptions`). */
  modelId?: string;
  dtype?: TranscribeOptions["dtype"];
}

export type WorkerRequest =
  | { type: "init"; wasm: ArrayBuffer }
  | { type: "load"; set: string; files: { requestUrl: string; data: ArrayBuffer }[] }
  | { type: "diarize"; id: number; pcm: Float32Array; options: DiarizeOptions }
  | { type: "probe-segmentation"; id: number; pcm: Float32Array }
  | { type: "vad"; id: number; pcm: Float32Array }
  | { type: "transcribe"; id: number; pcm: Float32Array; options: TranscribeOptions }
  | { type: "live-start"; options: LiveOptions }
  /** Lädt das Live-Modell vor, ohne einen Strom zu starten (Panel geöffnet, Schalter eingeschaltet): die erste Phrase wartet dann nicht auf das Aufwärmen. */
  | { type: "live-warm"; options: LiveOptions }
  | { type: "live-feed"; pcm: Float32Array }
  | { type: "live-stop" }
  | { type: "cancel"; id: number };

export type ProgressStage = "segmentation" | "embeddings" | "clustering" | "vad" | "asr";

export type WorkerResponse =
  | { type: "ready" }
  | { type: "loaded"; set: string }
  | { type: "progress"; id: number; stage: ProgressStage; done: number; total: number }
  | { type: "diarized"; id: number; turns: SpeakerTurn[]; timingsMs: Record<string, number> }
  | { type: "probed"; id: number; shape: number[]; timingsMs: Record<string, number> }
  | { type: "vad-result"; id: number; probs: Float32Array; frameSec: number }
  | { type: "transcribed"; id: number; segments: TimedText[]; timingsMs: Record<string, number> }
  /** `pending`: eine Phrase ist offen oder noch in der Spracherkennung (nur mit Live-Text). */
  | { type: "live-speech"; audioSec: number; speech: boolean; pending?: boolean }
  /** Alle Zeiten auf der Audio-Uhr des Workers (gefütterte Samples / 16000). Leerer `text`: die Phrase ergab nichts, nur `pending` ändert sich.
   *  `skipped`: Phrasen, die der Worker seit Beginn des Stroms verworfen hat, weil die Spracherkennung nicht mitkam. */
  | { type: "live-text"; text: string; phraseStartSec: number; phraseEndSec: number; readyAudioSec: number; pending?: boolean; skipped?: number }
  /** Die Spracherkennung des Live-Textes ist ausgefallen; der Strom (Sprachurteil) läuft weiter. */
  | { type: "live-error"; message: string }
  | { type: "error"; id?: number; message: string };

export type WorkerProgress = Extract<WorkerResponse, { type: "progress" }>;
