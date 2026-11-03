import { describe, expect, it } from "vitest";
import { LIVE_FRAME_SEC, LIVE_STEP, PhraseCutter, SampleBuffer, frameToSec, type Phrase } from "../../src/core/live-phrases";

/** Läufe gleicher Wahrscheinlichkeit durch den Schneider schicken; sammelt die fertigen Phrasen. */
function run(c: PhraseCutter, ...runs: [number, number][]): Phrase[] {
  const out: Phrase[] = [];
  for (const [p, n] of runs) for (let i = 0; i < n; i++) out.push(...c.push(p));
  return out;
}

const plain = { padFrames: 0, minSpeechFrames: 1 };
const MAX = Math.ceil(25 / LIVE_FRAME_SEC); // 782 Schritte

describe("PhraseCutter: Schwellen", () => {
  it("beginnt erst bei Wahrscheinlichkeit ≥ 0,5; 0,49 reicht nicht", () => {
    const c = new PhraseCutter(plain);
    run(c, [0.49, 10]);
    expect(c.isOpen).toBe(false);
    c.push(0.5);
    expect(c.isOpen).toBe(true);
  });

  it("Werte zwischen 0,35 und 0,5 halten die offene Phrase (Hysterese), erst unter 0,35 zählt Stille", () => {
    const c = new PhraseCutter(plain);
    // 0,4 zählt als Sprache und setzt die Stille zurück, auch über viel mehr als 700 ms.
    expect(run(c, [0.9, 5], [0.4, 100])).toEqual([]);
    expect(c.isOpen).toBe(true);
    // 0,34 ist Stille: 21 Schritte (672 ms) reichen nicht, 22 (704 ms) beenden.
    expect(run(c, [0.34, 21])).toEqual([]);
    expect(run(c, [0.34, 1])).toEqual([{ startFrame: 0, endFrame: 105 }]);
    expect(c.isOpen).toBe(false);
  });

  it("die Phrase endet nach 700 ms Stille, nicht davor (Audio-Uhr: 22 Schritte zu 32 ms)", () => {
    const c = new PhraseCutter(plain);
    expect(run(c, [0.9, 10], [0.0, 21])).toEqual([]);
    expect(run(c, [0.0, 1])).toEqual([{ startFrame: 0, endFrame: 10 }]);
    expect(LIVE_FRAME_SEC * 22).toBeGreaterThanOrEqual(0.7);
    expect(LIVE_FRAME_SEC * 21).toBeLessThan(0.7);
  });

  it("Sprache innerhalb der 700 ms schließt die Lücke: eine Phrase statt zwei", () => {
    const c = new PhraseCutter(plain);
    expect(run(c, [0.9, 10], [0.0, 15], [0.9, 10], [0.0, 30])).toEqual([{ startFrame: 0, endFrame: 35 }]);
  });

  it("zwei Phrasen mit langer Pause dazwischen: die zweite beginnt an ihrer eigenen Sprache", () => {
    const c = new PhraseCutter(plain);
    expect(run(c, [0.9, 10], [0.0, 40], [0.9, 8], [0.0, 30])).toEqual([{ startFrame: 0, endFrame: 10 }, { startFrame: 50, endFrame: 58 }]);
  });

  it("Vorlauf und Nachlauf (padFrames) nehmen Wortanfang und -ende mit, ohne in die Nachbarphrase zu greifen", () => {
    const c = new PhraseCutter({ padFrames: 6, minSpeechFrames: 1 });
    const out = run(c, [0, 20], [0.9, 10], [0, 22], [0.9, 10], [0, 22]);
    // Erste Phrase: Sprache 20..29 → Vorlauf ab 14, Nachlauf bis 30+6.
    expect(out[0]).toEqual({ startFrame: 14, endFrame: 36 });
    // Zweite: Sprache 52..61 → Vorlauf ab 46 (hinter dem Ende der ersten), Nachlauf bis 68.
    expect(out[1]).toEqual({ startFrame: 46, endFrame: 68 });
    // Ein Vorlauf, der länger ist als die Pause, wird am Ende der vorigen Phrase abgeschnitten.
    const tight = run(new PhraseCutter({ padFrames: 30, minSpeechFrames: 1 }), [0.9, 3], [0, 22], [0.9, 3], [0, 22]);
    expect(tight).toHaveLength(2);
    expect(tight[1]?.startFrame).toBeGreaterThanOrEqual(tight[0]?.endFrame ?? 0);
  });

  it("zu kurze Sprache (unter minSpeechFrames) wird verworfen", () => {
    const c = new PhraseCutter({ padFrames: 0, minSpeechFrames: 8 });
    expect(run(c, [0.9, 3], [0, 30])).toEqual([]);
    expect(run(c, [0.9, 8], [0, 30])).toHaveLength(1);
  });
});

describe("PhraseCutter: längste Phrase", () => {
  it("schneidet nach 25 s an der Stelle der niedrigsten Wahrscheinlichkeit der letzten 2 s", () => {
    const c = new PhraseCutter(plain);
    // Eine Senke bei Schritt 750 (innerhalb der letzten 62 Schritte), eine tiefere bei 100 (außerhalb des Fensters, zählt nicht), eine flachere bei 740.
    const out: Phrase[] = [];
    for (let f = 0; f < MAX; f++) out.push(...c.push(f === 750 ? 0.36 : f === 100 ? 0.3 : f === 740 ? 0.6 : 0.95));
    expect(out).toEqual([{ startFrame: 0, endFrame: 750 }]);
    expect(c.isOpen).toBe(true);
  });

  it("nach dem Schnitt läuft die Phrase ab der Senke weiter und endet regulär bei Stille", () => {
    const c = new PhraseCutter(plain);
    const out: Phrase[] = [];
    for (let f = 0; f < MAX; f++) out.push(...c.push(f === 760 ? 0.36 : 0.95));
    expect(out).toEqual([{ startFrame: 0, endFrame: 760 }]);
    out.length = 0;
    for (let i = 0; i < 30; i++) out.push(...c.push(0));
    expect(out).toEqual([{ startFrame: 760, endFrame: MAX }]);
  });

  it("ohne Senke (alles gleich) schneidet der spätere Gleichstand; die Phrase wird nie leer", () => {
    const out = run(new PhraseCutter(plain), [0.95, MAX]);
    expect(out).toHaveLength(1);
    const p = out[0] as Phrase;
    expect(p.endFrame).toBeGreaterThan(p.startFrame);
    expect(p.endFrame).toBe(MAX - 1);
  });

  it("eine lange Rede ergibt Phrasen von höchstens ~25 s ohne Lücke und ohne Überlappung", () => {
    const out = run(new PhraseCutter(plain), [0.95, 3000]);
    expect(out.length).toBeGreaterThanOrEqual(3);
    let prev = 0;
    for (const p of out) {
      expect(p.startFrame).toBe(prev);
      expect(frameToSec(p.endFrame - p.startFrame)).toBeLessThanOrEqual(25 + LIVE_FRAME_SEC);
      prev = p.endFrame;
    }
  });
});

describe("PhraseCutter: Hinweis für den Puffer", () => {
  it("keepFromFrame: ohne Phrase der Vorlauf, bei offener Phrase ihr Anfang, danach nie vor dem Ende der letzten", () => {
    const c = new PhraseCutter({ padFrames: 6, minSpeechFrames: 1 });
    run(c, [0, 20]);
    expect(c.keepFromFrame()).toBe(14);
    run(c, [0.9, 5]);
    expect(c.keepFromFrame()).toBe(14); // Anfang der offenen Phrase
    const [done] = run(c, [0, 22]);
    expect(c.isOpen).toBe(false);
    expect(c.keepFromFrame()).toBeGreaterThanOrEqual(done?.endFrame ?? 0);
  });
});

describe("SampleBuffer", () => {
  const ramp = (from: number, n: number): Float32Array => Float32Array.from({ length: n }, (_, i) => from + i);

  it("schneidet über Blockgrenzen mit absoluten Indizes", () => {
    const b = new SampleBuffer();
    b.append(ramp(0, 10));
    b.append(ramp(10, 10));
    b.append(ramp(20, 10));
    expect(Array.from(b.slice(8, 22))).toEqual(Array.from(ramp(8, 14)));
    expect(b.end).toBe(30);
  });

  it("kopiert beim Anhängen: ein später verändertes Original ändert den Puffer nicht", () => {
    const b = new SampleBuffer();
    const x = ramp(0, 4);
    b.append(x);
    x.fill(99);
    expect(Array.from(b.slice(0, 4))).toEqual([0, 1, 2, 3]);
  });

  it("verwirft ganze Blöcke vor dem Index; Indizes bleiben absolut", () => {
    const b = new SampleBuffer();
    b.append(ramp(0, 10));
    b.append(ramp(10, 10));
    b.discardBefore(12); // der erste Block geht, der zweite bleibt ganz
    expect(Array.from(b.slice(10, 14))).toEqual([10, 11, 12, 13]);
    expect(b.slice(0, 5)).toHaveLength(0);
    expect(b.end).toBe(20);
  });

  it("slice über das Ende hinaus liefert, was da ist; clear leert, die Uhr läuft weiter", () => {
    const b = new SampleBuffer();
    b.append(ramp(0, LIVE_STEP));
    expect(b.slice(LIVE_STEP - 2, LIVE_STEP + 100)).toHaveLength(2);
    b.clear();
    expect(b.end).toBe(LIVE_STEP);
    b.append(ramp(0, 4));
    expect(b.slice(LIVE_STEP, LIVE_STEP + 4)).toHaveLength(4);
  });
});
