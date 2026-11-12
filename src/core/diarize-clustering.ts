import type { ClusterOptions } from "../vendor/code-kit/diarization";

/** Unter dieser Zahl Einbettungen gilt die kleinere Mindestgröße (rund 9 min Besprechung bei Schritt 2,5 s: 60 s ≙ 24 bis 30, 300 s ≙ 160, 900 s ≙ 490). */
export const SHORT_CLUSTER_BELOW = 300;
/** Mindestgröße einer Gruppe für kurze Aufnahmen. Gemessen 2026-11-12 (K1 bis K3, Node, Schritt 2,5 s, 58 Ausschnitte von 60 bis 900 s): mit 12 fällt in 60-s-Ausschnitten
 *  die zweite Person weg (K1 4 von 4 Ausschnitten, Quote 0,47 bis 0,72 statt 0,92 bis 0,98) und bei drei bis vier Sprechern noch bei 180 bis 300 s eine Person; mit 6 war kein
 *  Ausschnitt schlechter als mit 12, mit 4 teilt K3 über 900 s einen Sprecher in zwei Gruppen (6 statt 4). Ab {@link SHORT_CLUSTER_BELOW} bleibt es bei der Vorgabe (lange Aufnahmen
 *  K5/K6 sind mit 12 gemessen). Begründung: `docs/internal/decisions.md`. */
export const SHORT_MIN_CLUSTER_SIZE = 6;

/** Die Gruppierung für eine Aufnahme mit so vielen Einbettungen: bei wenigen Einbettungen eine kleinere Mindestgröße, sonst die Vorgabe. */
export function clusteringFor(base: ClusterOptions, embeddingCount: number): ClusterOptions {
  if (embeddingCount >= SHORT_CLUSTER_BELOW || base.minClusterSize <= SHORT_MIN_CLUSTER_SIZE) return base;
  return { ...base, minClusterSize: SHORT_MIN_CLUSTER_SIZE };
}
