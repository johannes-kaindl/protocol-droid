// vendored from obsidian-kit@0.128.0, src/apps/protocol-droid/core/engine-manifest.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Redaktionelle Seite des Engine-Manifests (Plan 2, Aufgabe 3). Prüfsummen und Größen schreibt `npm run assets` im Plugin nach dessen
// `src/core/engine-manifest.generated.ts` (nie von Hand); die Release-Basis und `ASSET_RELEASE` stehen in `src/core/engine-manifest.ts` des Plugins
// (das Release-Werkzeug des Dachs liest sie dort). `mountProtocolDroid` setzt beides mit `setEngineAssets` ein. Muster: App audio-interface.
import type { AssetFile, AssetSet } from "../../../code-kit/asset-store";
import { PYANNOTE_31_CLUSTERING } from "../../../code-kit/diarization";
import { MODEL_REMOTE_HOST, type Device, type DiarizeOptions, type Dtype } from "./worker-protocol";

/** Was der Build des Plugins liefert: wo die Release-Assets liegen (Spec §9: Forgejo-Release, nie GitHub, nie Hugging Face zur Laufzeit), an welchem Release
 *  (`assetRelease` wandert nur, wenn sich Assets ändern, nicht mit jeder Plugin-Version) und je Menge die Dateien mit Größe und SHA-256. */
export interface EngineAssets {
  releaseBaseUrl: string;
  assetRelease: string;
  sets: Record<string, ModelFile[]>;
}

let engineAssets: EngineAssets = { releaseBaseUrl: "", assetRelease: "", sets: {} };

/** Setzt die Assets des laufenden Plugins ein. Aufrufort: `mountProtocolDroid`, vor jedem Zugriff. */
export function setEngineAssets(assets: EngineAssets): void {
  engineAssets = assets;
}

export const ASSET_NAMESPACE = "protocol-droid";
export const ENGINE_CACHE_NAME = "protocol-droid-engines";

/** Vorgabe der Sprechertrennung nach der Messung (Plan 2, Aufgabe 4; Bericht im Cockpit-Log, Urteil in docs/internal/decisions.md).
 *  Schnellste Konfiguration, die auf dem M5 alle Auslöser erfüllt (Quote ≥ 0,85, K5 ≤ 60 min, K6 ohne Absturz): Schritt 2,5 s,
 *  Embeddings auf webgpu. VORLÄUFIG: der M1 ist nicht gemessen; Messung und Bestätigung stehen als offene Task im Cockpit. */
/** Unter `SHORT_CLUSTER_BELOW` Einbettungen (rund 9 Minuten) gilt `SHORT_MIN_CLUSTER_SIZE` statt der 12 aus `PYANNOTE_31_CLUSTERING`: mit 12 verliert eine Aufnahme von 60 s ihre zweite Person (Messreihe 2026-11-12, `docs/internal/decisions.md`). */
export const SHORT_CLUSTER_BELOW = 300;
export const SHORT_MIN_CLUSTER_SIZE = 6;
export const DEFAULT_DIARIZE: DiarizeOptions = {
  stepSec: 2.5,
  embeddingDevice: "webgpu",
  clustering: { ...PYANNOTE_31_CLUSTERING, shortBelow: SHORT_CLUSTER_BELOW, shortMinClusterSize: SHORT_MIN_CLUSTER_SIZE },
};

/** Ein Spracherkennungsmodell, wie es die Oberfläche und der Stufe-1-Lauf kennen. `dtype` je ONNX-Teil bestimmt, welche Datei transformers.js lädt
 *  (`q8` → `_quantized`, `q4`, `q4f16`, `fp32` → ohne Suffix) und muss zu den Dateien der Menge in `scripts/build-assets.mjs` passen. */
export interface AsrModel {
  id: AssetSetId;
  modelId: string;
  /** Commit auf Hugging Face, aus dem die Dateien stammen (steht auch in `scripts/build-assets.mjs`; `engine-manifest.test.ts` hält beide gleich). */
  revision: string;
  dtype: { encoder_model: Dtype; decoder_model_merged: Dtype };
  /** Geräte, für die die Dateien gedacht sind (q8 läuft auf webgpu nicht sinnvoll, fp16-Anteile nicht auf wasm). */
  devices: readonly Device[];
}

export const ASR_MODELS: readonly AsrModel[] = [
  { id: "asr-base", modelId: "onnx-community/whisper-base", revision: "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c", dtype: { encoder_model: "q8", decoder_model_merged: "q8" }, devices: ["wasm"] },
  { id: "asr-small", modelId: "onnx-community/whisper-small", revision: "36050c46d777d46dc4b5f43f6d90574fc38f8732", dtype: { encoder_model: "q8", decoder_model_merged: "q8" }, devices: ["wasm"] },
  { id: "asr-small-webgpu", modelId: "onnx-community/whisper-small", revision: "36050c46d777d46dc4b5f43f6d90574fc38f8732", dtype: { encoder_model: "fp32", decoder_model_merged: "q4" }, devices: ["webgpu"] },
  { id: "asr-large-v3-turbo", modelId: "onnx-community/whisper-large-v3-turbo", revision: "360ebcde2559d60bb474678be3c1de9ef347d01a", dtype: { encoder_model: "q4f16", decoder_model_merged: "q4f16" }, devices: ["webgpu"] },
];

/** Vorgabe der Spracherkennung mit webgpu: niedrigste WER der Matrix (K1: 0,106, Echtzeitfaktor 0,12; volle Stufe 1 K5 9,0 min, K6 13,7 min, M5).
 *  VORLÄUFIG: nur auf dem M5 gemessen, M1 offen (Cockpit-Task „M1-Messungen nachholen“); Begründung in `docs/internal/decisions.md`. */
export const DEFAULT_ASR_MODEL: AssetSetId = "asr-large-v3-turbo";
/** Vorgabe ohne webgpu: `asr-base` (K1: WER 0,195, Echtzeitfaktor 0,25 → K5 rund 15 min); `asr-small`/wasm hat auf K1 die höhere WER (0,221) bei Echtzeitfaktor 0,86 (n=1, decisions.md). */
export const DEFAULT_ASR_MODEL_WASM: AssetSetId = "asr-base";

/** Vorgabe-Modell je nach Verfügbarkeit von webgpu (`navigator.gpu`). */
export function defaultAsrModel(hasWebgpu: boolean): AssetSetId {
  return hasWebgpu ? DEFAULT_ASR_MODEL : DEFAULT_ASR_MODEL_WASM;
}

export function asrModel(id: string): AsrModel | undefined {
  return ASR_MODELS.find((m) => m.id === id);
}

export type AssetSetId = "runtime" | "diarization" | "vad" | `asr-${string}`;

/** Eine Modelldatei: `modelId` und `path` sind der Schlüssel, unter dem transformers.js sie im Speicher-Cache des Workers sucht. */
export interface ModelFile extends AssetFile {
  modelId?: string;
  path?: string;
}

export { MODEL_REMOTE_HOST };

/** Die URL, die transformers.js für eine Modelldatei bildet (`remoteHost` + `{model}/resolve/{revision}/` + Pfad). */
export function modelRequestUrl(modelId: string, path: string): string {
  return `${MODEL_REMOTE_HOST}${modelId}/resolve/main/${path}`;
}

export interface ModelAssetSet extends AssetSet {
  readonly assets: readonly ModelFile[];
}

export function assetSet(id: string): ModelAssetSet | undefined {
  const files = engineAssets.sets[id];
  return files ? { id, assets: files } : undefined;
}

/** Wo die Release-Assets liegen, wenn `assetBaseUrl` nichts anderes sagt. */
export function defaultAssetBase(): string {
  return `${engineAssets.releaseBaseUrl}/${engineAssets.assetRelease}`;
}

