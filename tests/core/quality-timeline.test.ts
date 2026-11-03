import { describe, expect, it } from "vitest";
import { qualityTimeline } from "../../src/core/quality-timeline";

const SR = 16000;
const sine = (sec: number, amp: number): Float32Array => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => amp * Math.sin(i / 5));

describe("qualityTimeline", () => {
  it("stille meldet silent über die dauer, nicht über einen einzelnen frame", () => {
    const out = qualityTimeline(new Float32Array(SR * 20), SR);
    const silent = out.find((q) => q.kind === "silent");
    expect(silent).toBeDefined();
    expect(silent?.end).toBeGreaterThan(15);
  });

  it("sauberes Signal ohne Übersteuerung meldet kein clipping", () => {
    expect(qualityTimeline(sine(10, 0.3), SR).some((q) => q.kind === "clipping")).toBe(false);
  });

  it("übersteuertes Signal meldet clipping mit Zeitraum auf der Achse", () => {
    const pcm = new Float32Array(SR * 6);
    pcm.set(sine(3, 0.3), 0);
    pcm.set(sine(3, 1).map((x) => Math.max(-1, Math.min(1, x * 3))), SR * 3);
    const clip = qualityTimeline(pcm, SR).filter((q) => q.kind === "clipping");
    expect(clip.length).toBeGreaterThan(0);
    expect(clip[0]?.start).toBeGreaterThanOrEqual(3);
  });

  it("ein externes Sprachurteil ersetzt die Energie-Hysterese (kein no-speech, wenn Sprache gemeldet wird)", () => {
    const quiet = sine(45, 0.05); // no-speech braucht 30 s ohne Sprache
    const without = qualityTimeline(quiet, SR, () => false);
    const withSpeech = qualityTimeline(quiet, SR, () => true);
    expect(without.some((q) => q.kind === "no-speech")).toBe(true);
    expect(withSpeech.some((q) => q.kind === "no-speech")).toBe(false);
  });

  it("leere Eingabe ergibt keine Befunde", () => {
    expect(qualityTimeline(new Float32Array(0), SR)).toEqual([]);
  });
});
