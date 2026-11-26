/**
 * Synthetischer Stundentest — Tempo der erzeugten Fassung ändern (Messrahmen Welle 38, `docs/internal/messrahmen.md`).
 *
 * Die Synthese spricht langsamer als ein echtes Gespräch (gemessen 121 Wörter je Minute mit CustomVoice); `stundentest.sh tempo` bringt
 * `ST1.wav` und `ST1-24k.wav` mit ffmpeg `atempo` (Tonhöhe bleibt) auf einen Faktor und teilt alle Zeiten der Wahrheit durch ihn.
 * Ausgang ist immer die Fassung 1,0 (`*-x1.0.*`), die beim ersten Aufruf aus den Originalen entsteht; ein zweiter Aufruf rechnet nicht
 * doppelt. Die Dateinamen der neuen Fassung bleiben die alten, damit Import und Stundenlauf unverändert passen.
 */
import type { Wahrheit } from "./bewertung.js";

/** ffmpeg `atempo` nimmt je Filter 0,5 bis 100; mehr braucht der Stundentest nicht. */
export const TEMPO_MIN = 0.5;
export const TEMPO_MAX = 2;

/** Wahrheit der Fassung 1,0 → Wahrheit der Fassung `faktor`: alle Zeiten geteilt, Text und Sprecher gleich, `meta.tempo` gestempelt. */
export function tempoWahrheit(w: Wahrheit, faktor: number, werkzeug: string): Wahrheit {
  if (!Number.isFinite(faktor) || faktor < TEMPO_MIN || faktor > TEMPO_MAX) throw new RangeError(`Tempo ${faktor} außerhalb ${TEMPO_MIN} bis ${TEMPO_MAX}`);
  const vorher = w.meta?.["tempo"];
  if (vorher !== undefined && vorher !== 1) throw new Error(`Wahrheit trägt schon Tempo ${String(vorher)}; Ausgang muss die Fassung 1,0 sein`);
  const r = (x: number): number => Math.round((x / faktor) * 1000) / 1000;
  return {
    ...w,
    durationSec: r(w.durationSec),
    segments: w.segments.map((s) => ({ ...s, start: r(s.start), end: r(s.end) })),
    meta: { ...w.meta, tempo: faktor, tempoWerkzeug: werkzeug },
  };
}

/** Wörter je Minute einer Wahrheit bei gegebener Dateidauer (Wörter nach Leerraum gezählt). */
export function woerterJeMinute(w: Wahrheit, dauerSek: number): number {
  const woerter = w.segments.reduce((n, s) => n + s.text.split(/\s+/u).filter((x) => x.length > 0).length, 0);
  return Math.round((woerter / (dauerSek / 60)) * 10) / 10;
}

/** Passt die Wahrheit zum Ton? Letzte Endzeit höchstens `toleranz` Sekunden von der Dateidauer entfernt und nicht dahinter. */
export function passtZurDatei(w: Wahrheit, dauerSek: number, toleranz = 0.5): { ok: boolean; letztesEnde: number; abstand: number } {
  const letztesEnde = Math.max(...w.segments.map((s) => s.end));
  const abstand = Math.round((dauerSek - letztesEnde) * 1000) / 1000;
  return { ok: abstand >= -0.05 && abstand <= toleranz, letztesEnde, abstand };
}

/** Faktor, der eine Fassung mit `wpm` Wörtern je Minute auf `zielWpm` bringt, auf 0,01 gerundet. */
export function faktorFuerZiel(wpm: number, zielWpm: number): number {
  if (!(wpm > 0) || !(zielWpm > 0)) throw new RangeError(`Wörter je Minute müssen positiv sein (${wpm}, ${zielWpm})`);
  return Math.round((zielWpm / wpm) * 100) / 100;
}
