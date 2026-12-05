import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseTranscript } from "../../src/vendor/kit-app/protocol-droid/core/transcript";
import { attrappe, FALSCHES_WORT } from "../../scripts/stundentest/attrappe";
import { bewerte, hypotheseAusTranskript, kontrollproben, pruefe, SCHWELLEN_VORGABE, tabelle, type Wahrheit } from "../../scripts/stundentest/bewertung";
import { faktorFuerZiel, passtZurDatei, tempoWahrheit, woerterJeMinute } from "../../scripts/stundentest/tempo";
import { baueWahrheit, leseGespraech } from "../../scripts/stundentest/wahrheit";
import { ALIGN_MAX_CELLS, alignWords, normalizeWords, wordErrors } from "../../scripts/wer";

const FIX = join(__dirname, "../fixtures/stundentest");
const text = readFileSync(join(FIX, "gespraech.txt"), "utf8");
const wahrheit = JSON.parse(readFileSync(join(FIX, "ST1.truth.json"), "utf8")) as Wahrheit;

function lcg(seed: number): () => number {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 0x100000000; };
}

describe("alignWords", () => {
  it("Fehlerzahl der Ausrichtung ist gleich wordErrors, und die Schritte setzen beide Folgen wieder zusammen (300 Zufallspaare)", () => {
    const rnd = lcg(7);
    const folge = (n: number): string[] => Array.from({ length: n }, () => "abcde"[Math.floor(rnd() * 5)] ?? "a");
    for (let k = 0; k < 300; k++) {
      const ref = folge(Math.floor(rnd() * 12));
      const hyp = folge(Math.floor(rnd() * 12));
      const ops = alignWords(ref, hyp);
      expect(ops.filter((o) => o.op !== "gleich").length).toBe(wordErrors(ref, hyp));
      expect(ops.flatMap((o) => ("ref" in o ? [ref[o.ref]] : []))).toEqual(ref);
      expect(ops.flatMap((o) => ("hyp" in o ? [hyp[o.hyp]] : []))).toEqual(hyp);
      for (const o of ops) if (o.op === "gleich") expect(ref[o.ref]).toBe(hyp[o.hyp]);
    }
  });

  it("benennt Ersetzen, Einfügen und Löschen", () => {
    expect(alignWords(["a", "b", "c"], ["a", "x", "c"]).map((o) => o.op)).toEqual(["gleich", "ersetzt", "gleich"]);
    expect(alignWords(["a", "c"], ["a", "b", "c"]).map((o) => o.op)).toEqual(["gleich", "eingefuegt", "gleich"]);
    expect(alignWords(["a", "b", "c"], ["a", "c"]).map((o) => o.op)).toEqual(["gleich", "geloescht", "gleich"]);
    expect(alignWords([], [])).toEqual([]);
  });

  it("verweigert Folgen über der Zellgrenze, statt den Speicher zu sprengen", () => {
    const n = Math.ceil(Math.sqrt(ALIGN_MAX_CELLS)) + 1;
    const gross = Array.from({ length: n }, () => "a");
    expect(() => alignWords(gross, gross)).toThrow(/Zellen/);
  });
});

describe("bewerte: Sprecherzuordnung je Wort nach optimaler Zuordnung", () => {
  const w = { segments: [{ start: 0, end: 1, speaker: "A", text: "a b c d" }, { start: 1, end: 2, speaker: "B", text: "e f g h" }] };

  it("ein Abschnitt, der zwei Wörter von B mitnimmt, kostet genau diese zwei Wörter", () => {
    const b = bewerte(w, [{ speaker: "p1", text: "a b c d e f" }, { speaker: "p2", text: "g h" }]);
    expect(b).toMatchObject({ wer: 0, richtigeWoerter: 6, sprecher: 0.75, zuordnung: { p1: "A", p2: "B" } });
  });

  it("eingefügte Wörter verschieben die Zuordnung nicht (Wort zählt an seiner Stelle in der Wahrheit)", () => {
    const b = bewerte(w, [{ speaker: "p1", text: "äh also a b c d" }, { speaker: "p2", text: "e f g h" }]);
    expect(b).toMatchObject({ eingefuegt: 2, fehler: 2, richtigeWoerter: 8, sprecher: 1 });
  });

  it("die Bezeichnungen sind beliebig: vertauschte Namen ergeben 1", () => {
    expect(bewerte(w, [{ speaker: "B", text: "a b c d" }, { speaker: "A", text: "e f g h" }]).sprecher).toBe(1);
  });

  it("ein gelöschtes Wort und ein Wort ohne Sprecher zählen bei „alle Wörter“ als falsch, bei „erkannte Wörter“ nicht", () => {
    const b = bewerte(w, [{ speaker: "p1", text: "a b c" }, { speaker: null, text: "e" }, { speaker: "p2", text: "f g h" }]);
    expect(b).toMatchObject({ geloescht: 1, fehler: 1, richtigeWoerter: 6 });
    expect(b.sprecher).toBeCloseTo(6 / 8, 12);
    expect(b.sprecherErkannt).toBe(1);
  });
});

describe("Trockenlauf mit Gegenprobe an der Wahrheit ST1 (CORE-TEST-01, CORE-TEST-24)", () => {
  it("exakt (vertauschte Bezeichnungen) besteht mit WER 0 und Sprecherzuordnung 1", () => {
    const a = attrappe(wahrheit, "exakt");
    const b = bewerte(wahrheit, hypotheseAusTranskript(a.transkript));
    expect(b.wer).toBe(0);
    expect(b.sprecher).toBe(1);
    expect(pruefe(b).bestanden).toBe(true);
  });

  it("falsch fällt durch, mit der unabhängig gezählten Zahl: jedes vierte Wort ersetzt, jeder vierte Abschnitt umgedreht", () => {
    const a = attrappe(wahrheit, "falsch");
    const b = bewerte(wahrheit, hypotheseAusTranskript(a.transkript));
    const woerter = wahrheit.segments.flatMap((s) => normalizeWords(s.text));
    const umgedreht = wahrheit.segments.filter((_, i) => i % 4 === 3).reduce((n, s) => n + normalizeWords(s.text).length, 0);
    expect(b.ersetzt).toBe(Math.floor(woerter.length / 4));
    expect(b.wer).toBeCloseTo(Math.floor(woerter.length / 4) / woerter.length, 12);
    expect(b.sprecher).toBeCloseTo(1 - umgedreht / woerter.length, 12);
    expect(a.erwartet.wer).toBeCloseTo(b.wer, 12);
    expect(a.erwartet.sprecher).toBeCloseTo(b.sprecher, 12);
    const p = pruefe(b);
    expect(p.bestanden).toBe(false);
    expect(p.gruende.join(" ")).toMatch(/WER .* über 0\.2/);
    expect(p.gruende.join(" ")).toMatch(/Sprecherzuordnung .* unter 0\.85/);
  });

  it("leer fällt durch mit WER 1 und Sprecherzuordnung 0", () => {
    const b = bewerte(wahrheit, hypotheseAusTranskript(attrappe(wahrheit, "leer").transkript));
    expect(b).toMatchObject({ wer: 1, sprecher: 0, hypWoerter: 0 });
    expect(pruefe(b).gruende).toContain("Transkript leer");
  });

  it("die Schwelle trennt in beide Richtungen: knapp darunter besteht, knapp darüber nicht", () => {
    const b = bewerte(wahrheit, hypotheseAusTranskript(attrappe(wahrheit, "falsch").transkript));
    expect(pruefe(b, { werMax: b.wer, sprecherMin: b.sprecher }).bestanden).toBe(true);
    expect(pruefe(b, { werMax: b.wer - 1e-6, sprecherMin: b.sprecher }).bestanden).toBe(false);
    expect(pruefe(b, { werMax: b.wer, sprecherMin: b.sprecher + 1e-6 }).bestanden).toBe(false);
  });

  it("die Attrappen sind gültige transkript.json des Plugins (eigener Parser)", () => {
    for (const art of ["exakt", "falsch", "leer"] as const) {
      expect(parseTranscript(JSON.stringify(attrappe(wahrheit, art).transkript))).not.toBeNull();
    }
    expect(normalizeWords(FALSCHES_WORT)).toEqual([FALSCHES_WORT]);
    expect(text.includes(FALSCHES_WORT)).toBe(false);
  });

  it("Kontrollproben des Bewerters bestehen an ST1, ein Sprecher ergibt genau den Wortanteil des häufigsten", () => {
    const k = kontrollproben(wahrheit);
    expect(k.ok).toBe(true);
    expect(k.einSprecher).toBeCloseTo(k.erwartetEinSprecher, 12);
    expect(k.zufall).toBeLessThan(0.7);
  });

  it("Tabelle nennt Urteil und Grund je Lauf", () => {
    const b = bewerte(wahrheit, hypotheseAusTranskript(attrappe(wahrheit, "falsch").transkript));
    const md = tabelle([{ name: "attrappe-falsch", bewertung: b, pruefung: pruefe(b, SCHWELLEN_VORGABE) }]);
    expect(md.split("\n")).toHaveLength(3);
    expect(md).toContain("| attrappe-falsch |");
    expect(md).toContain("NICHT bestanden");
  });
});

describe("Gesprächstext und Wahrheit ST1", () => {
  it("die Wahrheit im Repo ist genau die aus dem Gesprächstext gebaute (kein Auseinanderlaufen)", () => {
    expect(baueWahrheit(text)).toEqual(wahrheit);
  });

  it("rund eine Stunde, zwei Sprecher in ähnlichem Anteil, Zeiten steigen, keine Ziffern", () => {
    const woerter = wahrheit.segments.reduce((n, s) => n + normalizeWords(s.text).length, 0);
    expect(woerter).toBeGreaterThan(8000);
    expect(woerter).toBeLessThan(9500);
    expect(wahrheit.durationSec / 60).toBeGreaterThan(55);
    expect(wahrheit.durationSec / 60).toBeLessThan(65);
    expect(wahrheit.speakers).toEqual(["S1", "S2"]);
    const s1 = wahrheit.segments.filter((s) => s.speaker === "S1").reduce((n, s) => n + normalizeWords(s.text).length, 0);
    expect(Math.max(s1, woerter - s1) / woerter).toBeLessThan(0.6);
    for (let i = 1; i < wahrheit.segments.length; i++) expect(wahrheit.segments[i]?.start).toBeGreaterThan(wahrheit.segments[i - 1]?.end ?? Infinity);
    expect(wahrheit.segments.some((s) => /\d/.test(s.text))).toBe(false);
  });

  it("leseGespraech lehnt eine Zeile ohne Sprecher ab und überspringt Kommentare", () => {
    expect(leseGespraech("# Kopf\n\nA: Hallo.\nB: Tschüss.\n")).toEqual([{ sprecher: "S1", text: "Hallo." }, { sprecher: "S2", text: "Tschüss." }]);
    expect(() => leseGespraech("A: gut\nC: unbekannt")).toThrow(/Zeile 2/);
    expect(() => leseGespraech("einfach Text")).toThrow(/Zeile 1/);
  });
});

describe("tempo: Wahrheit der schnelleren Fassung", () => {
  const w1: Wahrheit = {
    id: "T", lang: "de", durationSec: 13, speakers: ["S1", "S2"],
    segments: [{ start: 0, end: 6.5, speaker: "S1", text: "eins zwei drei" }, { start: 7.2, end: 13, speaker: "S2", text: "vier fünf" }],
    meta: { zeiten: "synthese" },
  };

  it("teilt alle Zeiten durch den Faktor und stempelt Tempo und Werkzeug", () => {
    const w = tempoWahrheit(w1, 1.3, "ffmpeg 7 atempo=1.3");
    expect(w.durationSec).toBe(10);
    expect(w.segments.map((s) => [s.start, s.end])).toEqual([[0, 5], [5.538, 10]]);
    expect(w.segments.map((s) => s.text)).toEqual(w1.segments.map((s) => s.text));
    expect(w.meta).toEqual({ zeiten: "synthese", tempo: 1.3, tempoWerkzeug: "ffmpeg 7 atempo=1.3" });
  });

  it("rechnet nicht doppelt und lehnt Faktoren außerhalb von atempo ab", () => {
    expect(() => tempoWahrheit(tempoWahrheit(w1, 1.3, "x"), 1.3, "x")).toThrow(/schon Tempo/u);
    expect(() => tempoWahrheit(w1, 0, "x")).toThrow(RangeError);
    expect(() => tempoWahrheit(w1, 3, "x")).toThrow(RangeError);
  });

  it("Faktor aus dem Ziel: Ziel geteilt durch die Fassung 1,0, auf 0,01 gerundet", () => {
    expect(faktorFuerZiel(140, 157)).toBe(1.12);
    expect(faktorFuerZiel(121.1, 157)).toBe(1.3);
    expect(() => faktorFuerZiel(0, 157)).toThrow(RangeError);
  });

  it("Wörter je Minute und Passung zur Datei", () => {
    expect(woerterJeMinute(w1, 60)).toBe(5);
    expect(woerterJeMinute(tempoWahrheit(w1, 1.3, "x"), 60 / 1.3)).toBe(6.5);
    expect(passtZurDatei(w1, 13.2).ok).toBe(true);
    expect(passtZurDatei(w1, 14).ok).toBe(false);
    expect(passtZurDatei(w1, 12).ok).toBe(false);
  });
});
