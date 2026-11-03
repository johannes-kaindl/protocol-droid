// Redaktionelle Seite des Engine-Manifests (Plan 2, Aufgabe 3). Prüfsummen und Größen schreibt `npm run assets`
// nach `engine-manifest.generated.ts` (nie von Hand). Muster: audio-interface/src/core/engine-manifest.ts.
import type { AssetFile, AssetSet } from "../vendor/code-kit/asset-store";
import { ASSET_SETS } from "./engine-manifest.generated";
import { MODEL_REMOTE_HOST } from "./worker-protocol";

/** Release-Assets liegen am Forgejo-Release des Plugins (Spec §9). Nie GitHub, nie Hugging Face zur Laufzeit. */
export const RELEASE_BASE_URL = "https://git.jkaindl.de/jkaindl/protocol-droid/releases/download";
/** Release, an dem die Assets hängen; wandert nur, wenn sich Assets ändern (nicht mit jeder Plugin-Version). */
export const ASSET_RELEASE = "0.2.0";
export const ASSET_NAMESPACE = "protocol-droid";
export const ENGINE_CACHE_NAME = "protocol-droid-engines";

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
  const files = ASSET_SETS[id];
  return files ? { id, assets: files } : undefined;
}

export function assetUrl(file: AssetFile, base: string = `${RELEASE_BASE_URL}/${ASSET_RELEASE}`): string {
  return `${base}/${file.fileName}`;
}

export function totalBytes(set: AssetSet): number {
  return set.assets.reduce((n, f) => n + f.bytes, 0);
}
