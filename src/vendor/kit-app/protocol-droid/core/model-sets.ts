// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/core/model-sets.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { t, type StringKey } from "../strings";
import { totalBytes } from "../../../code-kit/asset-store";
import { ASR_MODELS, assetSet, type AssetSetId } from "./engine-manifest";

/** Die Modellmengen, die die Einstellungen zeigen: Laufzeit, Sprechertrennung, Sprachfindung und je ein Erkennungsmodell. */
export const MODEL_SET_IDS: readonly AssetSetId[] = ["runtime", "diarization", "vad", ...ASR_MODELS.map((m) => m.id)];

/** Gesamtgröße der Menge in Bytes (aus dem Manifest). */
export function setSizeBytes(id: AssetSetId): number {
  const set = assetSet(id);
  return set === undefined ? 0 : totalBytes(set);
}

/** Die Lizenzen der Menge als Kennung (`MIT`, `CC-BY-4.0`), ohne Wiederholung, in der Reihenfolge der Dateien. Die Erklärung in Klammern steht im Manifest. */
export function setLicenseIds(id: AssetSetId): string[] {
  const out: string[] = [];
  for (const f of assetSet(id)?.assets ?? []) {
    const lic = f.license.split(" ")[0] ?? "";
    if (lic !== "" && !out.includes(lic)) out.push(lic);
  }
  return out;
}

/** Name der Menge für die Oberfläche: Erkennungsmodelle als „Spracherkennung: <Modell>“, die anderen aus ihrem Schlüssel. */
export function modelSetLabel(id: AssetSetId): string {
  if (id.startsWith("asr-")) return t("model.set.asr", t(`asr.${id}` as StringKey));
  return t(`model.set.${id}` as StringKey);
}
