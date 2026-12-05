/**
 * Synthetischer Stundentest — Attrappen-Transkripte für den Trockenlauf (Messrahmen Welle 38). Rein, ohne I/O.
 *
 * Aus der Wahrheit entstehen `transkript.json`-Dateien im Format des Plugins (`TranscriptV1`), wie sie der Datei-Import schreibt:
 *  - `exakt`: derselbe Text, Sprecher mit vertauschten Bezeichnungen (erster Wahrheitssprecher → `person-2`). Erwartet: WER 0, Sprecherzuordnung 1 (prüft die Zuordnung mit).
 *  - `falsch`: jedes vierte Wort (über das ganze Gespräch gezählt) durch ein Wort ersetzt, das im Gespräch nicht vorkommt, und jeder vierte Abschnitt dem anderen
 *    Sprecher gegeben. Erwartet (unabhängig gezählt): WER = ersetzte Wörter / Wörter, Sprecherzuordnung = 1 − Wörter der umgedrehten Abschnitte / Wörter.
 *  - `leer`: keine Abschnitte. Erwartet: WER 1, Sprecherzuordnung 0.
 */
import type { TranscriptV1 } from "../../src/vendor/kit-app/protocol-droid/core/transcript.js";
import { normalizeWords } from "../wer.js";
import type { Wahrheit } from "./bewertung.js";

export type AttrappenArt = "exakt" | "falsch" | "leer";
export const ATTRAPPEN_ARTEN: readonly AttrappenArt[] = ["exakt", "falsch", "leer"];

/** Kommt in keinem deutschen Gespräch vor; die Normalisierung lässt es unverändert. */
export const FALSCHES_WORT = "qqqfalsch";

export interface Attrappe { transkript: TranscriptV1; erwartet: { wer: number; sprecher: number } }

function huelle(w: Wahrheit, segmente: TranscriptV1["segments"]): TranscriptV1 {
  const ids = [...new Set(segmente.map((s) => s.speaker).filter((s): s is string => s !== null))].sort();
  return {
    schema: "protocol-droid/transcript",
    version: 1,
    meeting: `Attrappe ${w.id}`,
    createdAt: "2026-11-25T00:00:00.000Z",
    pluginVersion: "attrappe",
    source: "import",
    language: w.lang,
    audio: [{ file: `${w.id}.wav`, offsetSec: 0, durationSec: w.durationSec, wallStart: null }],
    engine: {
      kind: "renderer",
      asr: { model: "attrappe", revision: "attrappe", device: "wasm" },
      diarization: { segmentation: "attrappe", embedding: "attrappe", stepSec: 2.5, clustering: { threshold: 0.7, minClusterSize: 12 } },
      vad: null,
      timingsMs: {},
    },
    speakers: ids.map((id) => ({ id, firstStart: 0, speechSec: 0 })),
    segments: segmente,
    events: [{ t: 0, kind: "meeting-start" }, { t: w.durationSec, kind: "meeting-end" }],
    quality: [],
  };
}

const sid = (i: number): string => `s-${String(i + 1).padStart(4, "0")}`;

export function attrappe(w: Wahrheit, art: AttrappenArt): Attrappe {
  const person = new Map(w.speakers.map((sp, i) => [sp, `person-${w.speakers.length - i}`]));
  const gesamt = w.segments.reduce((n, s) => n + normalizeWords(s.text).length, 0);
  if (art === "leer") return { transkript: huelle(w, []), erwartet: { wer: gesamt === 0 ? 0 : 1, sprecher: 0 } };
  if (art === "exakt") {
    const seg = w.segments.map((s, i) => ({ id: sid(i), start: s.start, end: s.end, speaker: person.get(s.speaker) ?? null, text: s.text }));
    return { transkript: huelle(w, seg), erwartet: { wer: 0, sprecher: 1 } };
  }
  let k = 0; let ersetzt = 0; let umgedreht = 0;
  const seg = w.segments.map((s, i) => {
    const worte = normalizeWords(s.text).map((wort) => { const neu = k++ % 4 === 3 ? FALSCHES_WORT : wort; if (neu !== wort) ersetzt++; return neu; });
    const drehen = i % 4 === 3;
    if (drehen) umgedreht += worte.length;
    const idx = w.speakers.indexOf(s.speaker);
    const sp = drehen ? w.speakers[(idx + 1) % w.speakers.length] ?? s.speaker : s.speaker;
    return { id: sid(i), start: s.start, end: s.end, speaker: person.get(sp) ?? null, text: worte.join(" ") };
  });
  // Gilt nur, solange die umgedrehten Abschnitte weniger als die Hälfte der Wörter tragen (sonst wäre die vertauschte Zuordnung die optimale).
  if (umgedreht * 2 >= gesamt) throw new Error(`attrappe(falsch): umgedrehte Abschnitte tragen ${umgedreht} von ${gesamt} Wörtern, Erwartung nicht eindeutig.`);
  return { transkript: huelle(w, seg), erwartet: { wer: gesamt === 0 ? 0 : ersetzt / gesamt, sprecher: gesamt === 0 ? 0 : 1 - umgedreht / gesamt } };
}
