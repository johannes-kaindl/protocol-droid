/**
 * Synthetischer Stundentest — Gesprächstext → Wahrheitsdatei (Messrahmen Welle 38). Rein, ohne I/O.
 *
 * Gesprächstext (`tests/fixtures/stundentest/gespraech.txt`): je Abschnitt eine Zeile `A: …` oder `B: …`; Zeilen mit `#` und leere Zeilen zählen nicht.
 * Die Wahrheit hat das Format der Korpus-Wahrheit (`id`, `lang`, `durationSec`, `speakers`, `segments` mit `start`, `end`, `speaker`, `text`; Sprecher `S1`, `S2`).
 * Die Zeiten hier sind geplant (Sprechtempo und Pause fest); die Sprachsynthese (`synthese.py`) schreibt die gemessenen Zeiten der erzeugten Audiodatei in eine
 * neue Wahrheitsdatei und setzt `meta.zeiten` auf `synthese`. Wortfehlerquote und Sprecherzuordnung hängen nicht an den Zeiten.
 */
import { normalizeWords } from "../wer.js";
import type { Wahrheit, WahrheitSegment } from "./bewertung.js";

export const SPRECHER: Readonly<Record<string, string>> = { A: "S1", B: "S2" };

export interface Planung {
  /** Wörter je Sekunde. Vorgabe 2,5 (150 Wörter je Minute, ruhiges Sprechtempo). */
  woerterJeSek: number;
  /** Pause zwischen zwei Abschnitten in Sekunden. Vorgabe 0,6. */
  pauseSek: number;
}
export const PLANUNG_VORGABE: Planung = { woerterJeSek: 2.5, pauseSek: 0.6 };

export function leseGespraech(text: string): { sprecher: string; text: string }[] {
  const out: { sprecher: string; text: string }[] = [];
  text.split("\n").forEach((zeile, i) => {
    const z = zeile.trim();
    if (z === "" || z.startsWith("#")) return;
    const m = /^([A-Z]):\s+(.+)$/.exec(z);
    if (!m?.[1] || !m[2] || SPRECHER[m[1]] === undefined) throw new Error(`gespraech.txt Zeile ${i + 1}: erwartet „A: …“ oder „B: …“, gelesen „${z.slice(0, 40)}“`);
    out.push({ sprecher: SPRECHER[m[1]] ?? m[1], text: m[2] });
  });
  return out;
}

const r3 = (x: number): number => Math.round(x * 1000) / 1000;

export function baueWahrheit(text: string, id = "ST1", p: Planung = PLANUNG_VORGABE): Wahrheit {
  const abschnitte = leseGespraech(text);
  const segments: WahrheitSegment[] = [];
  let t = 0;
  for (const a of abschnitte) {
    const dauer = normalizeWords(a.text).length / p.woerterJeSek;
    segments.push({ start: r3(t), end: r3(t + dauer), speaker: a.sprecher, text: a.text });
    t += dauer + p.pauseSek;
  }
  const speakers = [...new Set(segments.map((s) => s.speaker))].sort();
  const woerter = segments.reduce((n, s) => n + normalizeWords(s.text).length, 0);
  return {
    id,
    lang: "de",
    durationSec: r3(Math.max(0, t - p.pauseSek)),
    speakers,
    segments,
    meta: { quelle: "tests/fixtures/stundentest/gespraech.txt", zeiten: "geplant", planung: p, woerter, abschnitte: segments.length, personenbezug: "keiner (erfundene Namen und Inhalte)" },
  };
}
