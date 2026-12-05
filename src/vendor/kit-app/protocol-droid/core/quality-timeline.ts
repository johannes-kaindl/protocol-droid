// vendored from obsidian-kit@0.128.0, src/apps/protocol-droid/core/quality-timeline.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import {
  createQualityState,
  frameStats,
  qualitySnapshot,
  updateQuality,
  type QualityKind,
} from "../../../code-kit/audio-quality";

/** Qualitätsbefunde über die ganze Aufnahme, offline aus dem dekodierten PCM: derselbe Weg wie die Anzeige während der Aufnahme (`frameStats`, `updateQuality`),
 *  damit Aufnahme und Import gleich bewertet werden. `speech` ist optional ein Sprach-Urteil je Sekunde der Achse (die Modell-VAD aus Aufgabe 10); ohne es
 *  entscheidet die Energie-Hysterese des Bausteins. Rein, ohne `obsidian`-Import. */
export interface QualityInterval { kind: QualityKind; start: number; end: number }

export const QUALITY_FRAME_MS = 100;

export function qualityTimeline(
  pcm: Float32Array,
  sampleRate: number,
  speech?: (tSec: number) => boolean,
): QualityInterval[] {
  const frame = Math.round((sampleRate * QUALITY_FRAME_MS) / 1000);
  let state = createQualityState();
  const open = new Map<QualityKind, number>();
  const out: QualityInterval[] = [];
  const frames = Math.floor(pcm.length / frame);
  for (let i = 0; i < frames; i++) {
    const t = (i * frame) / sampleRate;
    const stats = frameStats(pcm.subarray(i * frame, (i + 1) * frame));
    state = updateQuality(state, speech ? { ...stats, speech: speech(t) } : stats, QUALITY_FRAME_MS);
    const active = new Set(qualitySnapshot(state).active);
    for (const kind of active) if (!open.has(kind)) open.set(kind, t);
    for (const [kind, start] of [...open]) {
      if (!active.has(kind)) {
        out.push({ kind, start, end: t });
        open.delete(kind);
      }
    }
  }
  const end = (frames * frame) / sampleRate;
  for (const [kind, start] of open) out.push({ kind, start, end });
  return out.sort((a, b) => a.start - b.start || a.kind.localeCompare(b.kind));
}
