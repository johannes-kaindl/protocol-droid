import { describe, expect, it, vi } from "vitest";
import { createLiveVad } from "../../src/obsidian/live-vad";

function setup(over: { ensureFails?: boolean } = {}) {
  let onSpeech: ((m: { type: "live-speech"; audioSec: number; speech: boolean }) => void) | null = null;
  const clock = { t: 1000 };
  const engine = {
    ensure: vi.fn(async () => { if (over.ensureFails) throw new Error("integrity"); }),
    liveStart: vi.fn((_o: unknown, cb: typeof onSpeech) => { onSpeech = cb; }),
    liveFeed: vi.fn(),
    liveStop: vi.fn(),
  };
  const vad = createLiveVad({ enabled: () => true, engine: () => engine as never, now: () => clock.t, createContext: () => ({ sampleRate: 16000 }) as AudioContext });
  const flush = async (): Promise<void> => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
  return { vad, engine, clock, flush, speak: (speech: boolean) => onSpeech?.({ type: "live-speech", audioSec: 1, speech }) };
}

describe("createLiveVad", () => {
  it("füttert erst, wenn der Strom steht; vorher entscheidet das Energie-Gate (kein Urteil)", async () => {
    const e = setup();
    e.vad.start();
    e.vad.feed(new Float32Array(4));
    expect(e.engine.liveFeed).not.toHaveBeenCalled();
    expect(e.vad.verdict()).toBeNull();
    await e.flush();
    expect(e.engine.liveStart).toHaveBeenCalledWith({ vad: true }, expect.any(Function));
    e.vad.feed(new Float32Array(4));
    expect(e.engine.liveFeed).toHaveBeenCalledTimes(1);
  });

  it("das Urteil trägt den Zeitpunkt seines Eintreffens", async () => {
    const e = setup();
    e.vad.start();
    await e.flush();
    e.clock.t = 2500;
    e.speak(true);
    expect(e.vad.verdict()).toEqual({ speech: true, at: 2500 });
  });

  it("stop beendet den Strom und vergisst das Urteil; ein spät fertiges Laden startet keinen Strom mehr", async () => {
    const e = setup();
    e.vad.start();
    e.vad.stop(); // vor dem Ende des Ladens
    await e.flush();
    expect(e.engine.liveStart).not.toHaveBeenCalled();
    e.vad.start();
    await e.flush();
    e.speak(true);
    e.vad.stop();
    expect(e.engine.liveStop).toHaveBeenCalledTimes(1);
    expect(e.vad.verdict()).toBeNull();
  });

  it("scheitert das Laden, läuft die Aufnahme ohne Modell weiter", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = setup({ ensureFails: true });
    e.vad.start();
    await e.flush();
    e.vad.feed(new Float32Array(4));
    expect(e.engine.liveFeed).not.toHaveBeenCalled();
    expect(e.vad.verdict()).toBeNull();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
