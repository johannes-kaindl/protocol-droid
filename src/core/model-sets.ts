import type { AssetStatus } from "../vendor/code-kit/asset-store";
import { t, type StringKey } from "../i18n/strings";
import { totalBytes } from "../vendor/code-kit/asset-store";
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

/** Zustand des Ladens für EINE Menge (nicht der Menge selbst). */
export type SetRun = { phase: "running" | "failed" } | null;

export interface ModelStatusLook { cls: "is-checking" | "is-ok" | "is-error" | "is-warning" | ""; icon: string; key: StringKey }

/** Status-Indikator (UI-STANDARD §8): Klasse, Icon UND Wort. */
export function modelStatusLook(status: AssetStatus, run: SetRun): ModelStatusLook {
  if (run?.phase === "running") return { cls: "is-checking", icon: "loader", key: "model.status.loading" };
  if (run?.phase === "failed") return { cls: "is-error", icon: "circle-x", key: "model.status.failed" };
  if (status === "complete") return { cls: "is-ok", icon: "circle-check", key: "model.status.complete" };
  if (status === "partial") return { cls: "is-warning", icon: "alert-triangle", key: "model.status.partial" };
  return { cls: "", icon: "circle-dashed", key: "model.status.missing" };
}

export type ModelAction = "download" | "resume" | "abort" | "remove";

/** Die Knöpfe einer Zeile. Läuft ein Laden einer anderen Menge, hat diese Zeile keine (ein Laden zugleich). Rechnet Stufe 1 oder läuft eine Aufnahme (`workRunning`),
 *  entfällt „Entfernen“: eine laufende Stunde Arbeit oder der Live-Strom geht nicht an einem Klick verloren. */
export function modelActions(status: AssetStatus, run: SetRun, otherRunning: boolean, workRunning = false): ModelAction[] {
  if (run?.phase === "running") return ["abort"];
  if (otherRunning) return [];
  if (status === "complete") return workRunning ? [] : ["remove"];
  if (status === "partial") return workRunning ? ["resume"] : ["resume", "remove"];
  return ["download"];
}

/** Name der Menge für die Oberfläche: Erkennungsmodelle als „Spracherkennung: <Modell>“, die anderen aus ihrem Schlüssel. */
export function modelSetLabel(id: AssetSetId): string {
  if (id.startsWith("asr-")) return t("model.set.asr", t(`asr.${id}` as StringKey));
  return t(`model.set.${id}` as StringKey);
}
