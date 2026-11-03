// Nachrichten zwischen Engine-Host (Hauptthread) und pd-worker (Plan 2, Aufgabe 3). Nur Typen und eine Konstante; kein Import
// von `obsidian`, damit der Worker-Bundle sie ohne Ballast einbindet.
import type { ClusterOptions, SpeakerTurn, TimedText } from "../vendor/code-kit/diarization";

/** Fiktiver Host für den Speicher-Cache im Worker: kein DNS, kein Netz (`.invalid`). Der Worker setzt `env.remoteHost` darauf. */
export const MODEL_REMOTE_HOST = "https://protocol-droid.invalid/";

export type Device = "wasm" | "webgpu";

export interface DiarizeOptions {
  /** Schritt der Segmentierungsfenster in Sekunden (pyannote-Vorgabe 1,0). */
  stepSec: 1 | 2.5;
  /** Gerät für das Embedding-Modell; die Segmentierung läuft immer auf `wasm`. */
  embeddingDevice: Device;
  clustering: ClusterOptions;
}

// Aufgaben 9 und 11 ergänzen diese Optionen.
export type TranscribeOptions = Record<string, never>;
export type LiveOptions = Record<string, never>;

export type WorkerRequest =
  | { type: "init"; wasm: ArrayBuffer }
  | { type: "load"; set: string; files: { requestUrl: string; data: ArrayBuffer }[] }
  | { type: "diarize"; id: number; pcm: Float32Array; options: DiarizeOptions }
  | { type: "probe-segmentation"; id: number; pcm: Float32Array }
  | { type: "vad"; id: number; pcm: Float32Array }
  | { type: "transcribe"; id: number; pcm: Float32Array; options: TranscribeOptions }
  | { type: "live-start"; options: LiveOptions }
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
  | { type: "live-speech"; audioSec: number; speech: boolean }
  | { type: "live-text"; text: string; phraseStartSec: number; phraseEndSec: number; readyAudioSec: number }
  | { type: "error"; id?: number; message: string };

export type WorkerProgress = Extract<WorkerResponse, { type: "progress" }>;
