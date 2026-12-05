/**
 * Synthetischer Stundentest — Bewertung eines Transkripts gegen die Wahrheit eines erzeugten Gesprächs (Messrahmen Welle 38, `docs/internal/messrahmen.md`).
 * Nur im Treiber; kein Teil des Plugins. Rein: kein I/O, keine Uhr.
 *
 * Maße:
 *  - Wortfehlerquote (WER) wie `scripts/wer.ts`: Levenshtein der normalisierten Wortfolgen / Referenzwörter.
 *  - Sprecherzuordnung: Anteil der Referenzwörter, deren ausgerichtetes Hypothesenwort den richtigen Sprecher trägt, nach optimaler Eins-zu-eins-Zuordnung der
 *    Sprecherbezeichnungen. Gerechnet mit dem Kit-Bewerter `speakerTimeAccuracy` auf einer Wortachse (Wort k = Zelle [k, k+1), Raster 1, kein Kragen), damit
 *    die Zuordnung (ungarische Methode) dieselbe ist wie in der Sprechzeit-Trefferquote des Messtreibers. Ein gelöschtes Wort oder ein Wort ohne Sprecher zählt als falsch.
 *  - Sprecherzuordnung der erkannten Wörter: dieselben richtigen Wörter, geteilt durch die ausgerichteten Wörter mit Sprecher (trennt Erkennungs- von Zuordnungsfehlern).
 *
 * Die Wahrheit hat das Format der Korpus-Wahrheit (`<id>.truth.json` unter `PD_CORPUS_DIR`), damit dieselbe Datei auch als Korpus-Eintrag für `scripts/messung.ts` taugt.
 */
import { speakerTimeAccuracy, type ScoredTurn } from "../../src/vendor/code-kit/diarization-score.js";
import type { TranscriptV1 } from "../../src/vendor/kit-app/protocol-droid/core/transcript.js";
import { alignWords, normalizeWords } from "../wer.js";

export interface WahrheitSegment { start: number; end: number; speaker: string; text: string }
export interface Wahrheit {
  id: string;
  lang: string;
  durationSec: number;
  speakers: string[];
  segments: WahrheitSegment[];
  meta?: Record<string, unknown>;
}

/** Ein Abschnitt der Hypothese: Text und Sprecherbezeichnung (`null` = keine Zuordnung). */
export interface HypSegment { speaker: string | null; text: string }

export interface Bewertung {
  refWoerter: number;
  hypWoerter: number;
  fehler: number;
  wer: number;
  ersetzt: number;
  eingefuegt: number;
  geloescht: number;
  /** Richtige Wörter / Referenzwörter. */
  sprecher: number;
  /** Richtige Wörter / ausgerichtete Wörter mit Sprecher; 0, wenn es keine gibt. */
  sprecherErkannt: number;
  richtigeWoerter: number;
  /** Hypothesensprecher → Referenzsprecher. */
  zuordnung: Record<string, string>;
}

export interface Schwellen { werMax: number; sprecherMin: number }
/** Vorläufige Schwellen (Brief Welle 38 nennt keine): WER wie die schlechteste Stufe-1-Messung mit `asr-base` auf K1 (0,195) aufgerundet, Sprecher wie der Messvertrag Plan 2 (0,85). */
export const SCHWELLEN_VORGABE: Schwellen = { werMax: 0.2, sprecherMin: 0.85 };

export interface Pruefung { bestanden: boolean; gruende: string[] }

interface Wort { text: string; speaker: string | null }

function woerter(segmente: readonly { speaker: string | null; text: string }[]): Wort[] {
  const out: Wort[] = [];
  for (const s of segmente) for (const w of normalizeWords(s.text)) out.push({ text: w, speaker: s.speaker });
  return out;
}

export function bewerte(wahrheit: Pick<Wahrheit, "segments">, hypothese: readonly HypSegment[]): Bewertung {
  const ref = woerter(wahrheit.segments);
  const hyp = woerter(hypothese);
  const ops = alignWords(ref.map((w) => w.text), hyp.map((w) => w.text));
  let ersetzt = 0; let eingefuegt = 0; let geloescht = 0; let mitSprecher = 0;
  const hypTurns: ScoredTurn[] = [];
  for (const o of ops) {
    if (o.op === "ersetzt") ersetzt++;
    else if (o.op === "eingefuegt") { eingefuegt++; continue; }
    else if (o.op === "geloescht") { geloescht++; continue; }
    const sp = hyp[o.hyp]?.speaker ?? null;
    if (sp === null) continue;
    mitSprecher++;
    hypTurns.push({ start: o.ref, end: o.ref + 1, speaker: sp });
  }
  const refTurns: ScoredTurn[] = ref.map((w, k) => ({ start: k, end: k + 1, speaker: w.speaker ?? "" }));
  const fehler = ersetzt + eingefuegt + geloescht;
  const score = ref.length > 0 ? speakerTimeAccuracy(refTurns, hypTurns, { stepSec: 1, collarSec: 0 }) : null;
  const richtig = Math.round(score?.correctSec ?? 0);
  return {
    refWoerter: ref.length,
    hypWoerter: hyp.length,
    fehler,
    wer: ref.length === 0 ? (hyp.length === 0 ? 0 : 1) : fehler / ref.length,
    ersetzt, eingefuegt, geloescht,
    sprecher: ref.length === 0 ? 0 : richtig / ref.length,
    sprecherErkannt: mitSprecher === 0 ? 0 : richtig / mitSprecher,
    richtigeWoerter: richtig,
    zuordnung: score?.mapping ?? {},
  };
}

export function pruefe(b: Bewertung, s: Schwellen = SCHWELLEN_VORGABE): Pruefung {
  const gruende: string[] = [];
  if (b.refWoerter === 0) gruende.push("Wahrheit ohne Wörter");
  if (b.hypWoerter === 0) gruende.push("Transkript leer");
  if (b.wer > s.werMax) gruende.push(`WER ${b.wer.toFixed(4)} über ${s.werMax}`);
  if (b.sprecher < s.sprecherMin) gruende.push(`Sprecherzuordnung ${b.sprecher.toFixed(4)} unter ${s.sprecherMin}`);
  return { bestanden: gruende.length === 0, gruende: gruende.length === 0 ? [`WER ≤ ${s.werMax} und Sprecherzuordnung ≥ ${s.sprecherMin}`] : gruende };
}

/** Segmente eines `transkript.json` als Hypothese. */
export function hypotheseAusTranskript(t: Pick<TranscriptV1, "segments">): HypSegment[] {
  return t.segments.map((s) => ({ speaker: s.speaker, text: s.text }));
}

function lcg(seed: number): () => number {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 0x100000000; };
}

export interface Kontrolle { ok: boolean; selbstWer: number; selbst: number; vertauscht: number; einSprecher: number; erwartetEinSprecher: number; zufall: number }

/** Kontrollproben des Bewerters an dieser Wahrheit (CORE-TEST-20), vor jeder Auswertung: Wahrheit gegen sich selbst = WER 0 und Sprecher 1; Namen vertauscht = 1;
 *  alles einem Sprecher = Wortanteil des häufigsten Sprechers (unabhängig gezählt); zufällige Sprecher je Abschnitt deutlich darunter. */
export function kontrollproben(w: Wahrheit): Kontrolle {
  const selbstB = bewerte(w, w.segments);
  const naechster = new Map(w.speakers.map((sp, i) => [sp, w.speakers[(i + 1) % w.speakers.length] ?? sp]));
  const vertauscht = bewerte(w, w.segments.map((s) => ({ speaker: naechster.get(s.speaker) ?? s.speaker, text: s.text }))).sprecher;
  const einSprecher = bewerte(w, w.segments.map((s) => ({ speaker: "X", text: s.text }))).sprecher;
  const anteil = new Map<string, number>(); let gesamt = 0;
  for (const s of w.segments) { const n = normalizeWords(s.text).length; anteil.set(s.speaker, (anteil.get(s.speaker) ?? 0) + n); gesamt += n; }
  const erwartetEinSprecher = gesamt === 0 ? 0 : Math.max(...anteil.values()) / gesamt;
  const rnd = lcg(42);
  const zufall = bewerte(w, w.segments.map((s) => ({ speaker: `R${Math.floor(rnd() * w.speakers.length)}`, text: s.text }))).sprecher;
  const ok = selbstB.wer === 0 && selbstB.sprecher === 1 && vertauscht === 1 && Math.abs(einSprecher - erwartetEinSprecher) < 1e-9 && zufall < 0.7;
  return { ok, selbstWer: selbstB.wer, selbst: selbstB.sprecher, vertauscht, einSprecher, erwartetEinSprecher, zufall };
}

export interface Zeile { name: string; bewertung: Bewertung; pruefung: Pruefung }

const pct = (x: number): string => `${(x * 100).toFixed(1)} %`;

/** Auswertung als Markdown-Tabelle. */
export function tabelle(zeilen: readonly Zeile[]): string {
  const kopf = "| Lauf | Wörter Wahrheit | Wörter Transkript | WER | ersetzt · eingefügt · gelöscht | Sprecher (alle Wörter) | Sprecher (erkannte Wörter) | Zuordnung | Urteil | Grund |";
  const trenn = "|---|---:|---:|---:|---|---:|---:|---|---|---|";
  const rows = zeilen.map(({ name, bewertung: b, pruefung: p }) => {
    const zu = Object.entries(b.zuordnung).map(([h, r]) => `${h}→${r}`).join(", ") || "–";
    return `| ${name} | ${b.refWoerter} | ${b.hypWoerter} | ${b.wer.toFixed(4)} | ${b.ersetzt} · ${b.eingefuegt} · ${b.geloescht} | ${pct(b.sprecher)} | ${pct(b.sprecherErkannt)} | ${zu} | ${p.bestanden ? "bestanden" : "NICHT bestanden"} | ${p.gruende.join("; ")} |`;
  });
  return [kopf, trenn, ...rows].join("\n");
}
