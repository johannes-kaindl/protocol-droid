import { describe, expect, it } from "vitest";
import { LIVE_FRAME_SEC, LIVE_STEP } from "../../src/core/live-phrases";
import type { WorkerResponse } from "../../src/core/worker-protocol";
import { LiveStream, type AsrLike, type VadLike } from "../../src/worker/live";

/** Silero-Ersatz: die Wahrscheinlichkeit je Schritt kommt aus einer Liste; ein Block hat n·512 Samples. */
function fakeVad(script: (frame: number) => number): VadLike & { fedSamples: number } {
  let frame = 0;
  const v = {
    fedSamples: 0,
    get fed() { return v.fedSamples; },
    async push(pcm: Float32Array): Promise<number[]> {
      v.fedSamples += pcm.length;
      const n = Math.floor(v.fedSamples / LIVE_STEP) - frame;
      const out: number[] = [];
      for (let i = 0; i < n; i++) out.push(script(frame++));
      return out;
    },
    judge: (probs: readonly number[]) => (probs[probs.length - 1] ?? 0) >= 0.5,
  };
  return v;
}

const block = (frames: number, value = 0.1): Float32Array => new Float32Array(frames * LIVE_STEP).fill(value);
const sleepTick = async (): Promise<void> => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

/** Sprache in den Schritten 10..39 (960 ms), sonst Stille. */
const oneBurst = (f: number): number => (f >= 10 && f < 40 ? 0.95 : 0);

describe("LiveStream: Whisper-Schleife", () => {
  const run = async (text: string): Promise<string> => {
    const out: WorkerResponse[] = [];
    const s = new LiveStream(fakeVad(oneBurst), { run: async () => text }, (m) => out.push(m), { cutter: { padFrames: 0, minSpeechFrames: 1 } });
    for (let i = 0; i < 80; i++) { await s.feed(block(1)); await sleepTick(); }
    const t = out.find((m): m is Extract<WorkerResponse, { type: "live-text" }> => m.type === "live-text");
    return t?.text ?? "";
  };
  it("faltet eine Satzschleife (der Befund aus L1: zwanzigmal derselbe Satz) auf ein Vorkommen", async () => {
    const loop = Array.from({ length: 20 }, () => "Die Welt ist nicht so kreativ.").join(" ");
    expect(await run(`Vorher. ${loop}`)).toBe("Vorher. Die Welt ist nicht so kreativ.");
  });
  it("Gegenprobe: ein zweimal gesagter Satz und gewöhnlicher Text bleiben, wie sie sind", async () => {
    expect(await run("Das ist wichtig. Das ist wichtig.")).toBe("Das ist wichtig. Das ist wichtig.");
    expect(await run("ja ja ja")).toBe("ja ja ja");
  });
});

describe("LiveStream", () => {
  it("meldet pro Phrase Text, Phrasenzeiten und Fertigzeit aus der Audio-Uhr, nicht aus der Wanduhr", async () => {
    const out: WorkerResponse[] = [];
    const texts: number[] = [];
    const asr: AsrLike = { run: async (pcm) => { texts.push(pcm.length); return " hallo welt "; } };
    const s = new LiveStream(fakeVad(oneBurst), asr, (m) => out.push(m), { cutter: { padFrames: 0, minSpeechFrames: 1 } });
    for (let i = 0; i < 80; i++) { await s.feed(block(1)); await sleepTick(); }
    const t = out.filter((m): m is Extract<WorkerResponse, { type: "live-text" }> => m.type === "live-text");
    expect(t).toHaveLength(1);
    const m = t[0];
    expect(m?.text).toBe("hallo welt");
    expect(m?.phraseStartSec).toBeCloseTo(10 * LIVE_FRAME_SEC, 9);
    expect(m?.phraseEndSec).toBeCloseTo(40 * LIVE_FRAME_SEC, 9);
    // Die Phrase endet erst nach 700 ms Stille: Schritt 40 + 21 → bereit frühestens, wenn Schritt 61 (= 62 Schritte Audio) gefüttert ist.
    expect(m?.readyAudioSec).toBeGreaterThanOrEqual(62 * LIVE_FRAME_SEC - 1e-9);
    // Verzögerung auf der Audio-Uhr = Fertigzeit − Phrasenende; hier die 700 ms Stille plus Nachlauf des Blocks, keine Wanduhr im Spiel.
    expect((m?.readyAudioSec ?? 0) - (m?.phraseEndSec ?? 0)).toBeLessThan(1.0);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toBe(30 * LIVE_STEP);
  });

  it("die Spracherkennung blockiert das Füttern nicht: live-speech kommt weiter, während eine Phrase erkannt wird", async () => {
    const out: WorkerResponse[] = [];
    let release!: () => void;
    const asr: AsrLike = { run: () => new Promise<string>((res) => { release = () => res("langsam"); }) };
    const s = new LiveStream(fakeVad(oneBurst), asr, (m) => out.push(m), { cutter: { padFrames: 0, minSpeechFrames: 1 } });
    for (let i = 0; i < 70; i++) { await s.feed(block(1)); await sleepTick(); }
    const speechDuring = out.filter((m) => m.type === "live-speech").length;
    expect(out.some((m) => m.type === "live-text")).toBe(false);
    for (let i = 0; i < 10; i++) await s.feed(block(1));
    expect(out.filter((m) => m.type === "live-speech").length).toBeGreaterThan(speechDuring);
    // Solange erkannt wird, ist die Phrase offen: pending.
    const last = [...out].reverse().find((m) => m.type === "live-speech");
    expect(last).toMatchObject({ pending: true });
    release();
    await sleepTick();
    const text = out.find((m) => m.type === "live-text");
    expect(text).toMatchObject({ text: "langsam", pending: false });
  });

  it("ein Fehler der Erkennung meldet live-error, stoppt nur den Text; das Sprachurteil läuft weiter", async () => {
    const out: WorkerResponse[] = [];
    const asr: AsrLike = { run: () => Promise.reject(new Error("kaputt")) };
    const s = new LiveStream(fakeVad(oneBurst), asr, (m) => out.push(m), { cutter: { padFrames: 0, minSpeechFrames: 1 } });
    for (let i = 0; i < 80; i++) { await s.feed(block(1)); await sleepTick(); }
    expect(out.filter((m) => m.type === "live-error")).toEqual([{ type: "live-error", message: "kaputt" }]);
    const before = out.filter((m) => m.type === "live-speech").length;
    await s.feed(block(1));
    expect(out.filter((m) => m.type === "live-speech").length).toBe(before + 1);
    expect(out.some((m) => m.type === "live-text")).toBe(false);
  });

  it("scheitert das Laden des Modells, kommt live-error vor der ersten Phrase", async () => {
    const out: WorkerResponse[] = [];
    const asr: AsrLike = { warm: () => Promise.reject(new Error("kein modell")), run: () => Promise.resolve("x") };
    new LiveStream(fakeVad(() => 0), asr, (m) => out.push(m));
    await sleepTick();
    expect(out).toEqual([{ type: "live-error", message: "kein modell" }]);
  });

  it("ohne Erkennung (nur Sprachurteil) bleibt die Antwort live-speech wie in Aufgabe 10, ohne pending", async () => {
    const out: WorkerResponse[] = [];
    const s = new LiveStream(fakeVad(() => 0.9), null, (m) => out.push(m));
    await s.feed(block(2));
    expect(out).toEqual([{ type: "live-speech", audioSec: (2 * LIVE_STEP) / 16000, speech: true }]);
  });

  it("ein zu langsames Modell verwirft die ältesten Phrasen und zählt sie (skipped)", async () => {
    const out: WorkerResponse[] = [];
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const asr: AsrLike = { run: async () => { await gate; return "t"; } };
    // Alle 60 Schritte eine kurze Phrase: 40 Schritte Sprache, 40 Stille (reicht für den Schnitt).
    const script = (f: number): number => (f % 80 < 40 ? 0.95 : 0);
    const s = new LiveStream(fakeVad(script), asr, (m) => out.push(m), { cutter: { padFrames: 0, minSpeechFrames: 1 }, maxQueue: 2 });
    for (let i = 0; i < 80 * 6; i++) { await s.feed(block(1)); await sleepTick(); }
    release();
    for (let i = 0; i < 20; i++) await sleepTick();
    const texts = out.filter((m): m is Extract<WorkerResponse, { type: "live-text" }> => m.type === "live-text");
    expect(texts.length).toBeLessThan(6);
    expect(texts[texts.length - 1]?.skipped).toBeGreaterThan(0);
  });

  it("nach stop kommt nichts mehr", async () => {
    const out: WorkerResponse[] = [];
    const asr: AsrLike = { run: async () => "x" };
    const s = new LiveStream(fakeVad(oneBurst), asr, (m) => out.push(m), { cutter: { padFrames: 0, minSpeechFrames: 1 } });
    await s.feed(block(20));
    s.stop();
    const n = out.length;
    await s.feed(block(60));
    await sleepTick();
    expect(out).toHaveLength(n);
  });
});
