import { describe, expect, it, vi } from "vitest";
import { createLiveText, type LiveTextState } from "../../src/obsidian/live-text";
import { createLiveVad } from "../../src/obsidian/live-vad";
import { liveAreaShown, liveLook, liveTailText } from "../../src/obsidian/recording-panel";
import type { WorkerResponse } from "../../src/core/worker-protocol";

type Speech = Extract<WorkerResponse, { type: "live-speech" }>;
type Text = Extract<WorkerResponse, { type: "live-text" }>;

const speech = (speaking: boolean, pending?: boolean): Speech => ({ type: "live-speech", audioSec: 1, speech: speaking, ...(pending === undefined ? {} : { pending }) });
const phrase = (text: string, startSec: number, endSec: number, readyAudioSec: number, pending = false): Text => ({ type: "live-text", text, phraseStartSec: startSec, phraseEndSec: endSec, readyAudioSec, pending });

function textEnv(over: { enabled?: boolean } = {}) {
  const env = { on: over.enabled ?? true, model: "asr-base" as const, language: "de" };
  const text = createLiveText({ enabled: () => env.on, model: () => env.model, language: () => env.language });
  return { env, text };
}

const flush = async (): Promise<void> => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

function streamSetup(over: { text?: boolean; modelFails?: boolean } = {}) {
  const { env, text } = textEnv({ enabled: over.text ?? true });
  let onSpeech: ((m: Speech) => void) | null = null;
  let extra: { onText?: (m: Text) => void; onError?: (e: Error) => void } | undefined;
  const engine = {
    ensure: vi.fn(async (sets: string[]) => { if (over.modelFails && sets.includes("asr-base")) throw new Error("integrity"); }),
    liveStart: vi.fn((_o: unknown, cb: (m: Speech) => void, ex?: typeof extra) => { onSpeech = cb; extra = ex; }),
    liveFeed: vi.fn(),
    liveStop: vi.fn(),
  };
  const vad = createLiveVad({ enabled: () => true, engine: () => engine as never, now: () => 1000, createContext: () => ({}) as AudioContext, text });
  return { env, text, engine, vad, speak: (m: Speech) => onSpeech?.(m), phrase: (m: Text) => extra?.onText?.(m), crash: (e: Error) => extra?.onError?.(e) };
}

describe("live-text", () => {
  it("arrivedSec zählt die an den Worker gelieferten Samples, nicht die verarbeiteten", async () => {
    const e = streamSetup();
    e.vad.start();
    await flush();
    for (let i = 0; i < 4; i++) e.vad.feed(new Float32Array(16000)); // 4 s geliefert, der Worker meldet noch nur 1 s verarbeitet
    e.phrase({ type: "live-text", text: "Hallo.", phraseStartSec: 0, phraseEndSec: 1, readyAudioSec: 1, pending: false, skipped: 0 } as never);
    const p = e.text.phrases()[0];
    expect(p?.readyAudioSec).toBe(1);
    expect(p?.arrivedSec).toBe(4); // Verzögerung = 4 − 1 = 3 s, nicht 0 s: ein blockierter Worker zählt mit
  });

  it("ein fehlender pcm-abgriff pausiert den live-text, nicht die aufnahme", async () => {
    const e = streamSetup();
    e.vad.start();
    await flush();
    const seen: LiveTextState[] = [];
    e.text.subscribe((s) => seen.push(s));
    e.vad.unavailable?.("no AudioWorklet support");
    expect(seen[seen.length - 1]).toMatchObject({ paused: true, reason: "no AudioWorklet support" });
    expect(e.engine.liveStop).not.toHaveBeenCalled();
  });

  it("live-text hängt phrasen an und markiert die laufende als pending", async () => {
    const e = streamSetup();
    const seen: LiveTextState[] = [];
    e.text.subscribe((s) => seen.push(s));
    e.vad.start();
    await flush();
    // Der Strom steht mit dem Live-Modell: ein Strom, nicht zwei.
    expect(e.engine.liveStart).toHaveBeenCalledTimes(1);
    expect(e.engine.liveStart.mock.calls[0]?.[0]).toMatchObject({ vad: true, model: "asr-base", device: "wasm", language: "de", modelId: "onnx-community/whisper-base" });
    expect(e.engine.ensure).toHaveBeenCalledWith(["asr-base"]);

    e.speak(speech(true, true));
    expect(e.text.state()).toMatchObject({ text: "", pending: true, paused: false });
    e.phrase(phrase("Guten Morgen.", 1, 3, 4.2, true)); // eine zweite Phrase ist schon offen
    expect(e.text.state()).toMatchObject({ text: "Guten Morgen.", pending: true });
    e.phrase(phrase("Wir fangen an.", 4, 6, 7.1, false));
    expect(e.text.state()).toEqual({ text: "Guten Morgen. Wir fangen an.", pending: false, paused: false, reason: null, visible: true });
    expect(e.text.phrases().map((p) => [p.startSec, p.endSec, p.readyAudioSec])).toEqual([[1, 3, 4.2], [4, 6, 7.1]]);
    // Das Abo bekam sofort den Anfangszustand und danach jede Änderung.
    expect(seen[0]).toMatchObject({ text: "", pending: false });
    expect(seen[seen.length - 1]).toMatchObject({ text: "Guten Morgen. Wir fangen an." });
  });

  it("eine leere Phrase ändert nur pending, nicht den Text", () => {
    const { text } = textEnv();
    text.begin();
    text.handleText(phrase("Eins.", 0, 1, 2));
    text.handleSpeech(speech(true, true));
    text.handleText(phrase("", 2, 3, 4, false));
    expect(text.state()).toMatchObject({ text: "Eins.", pending: false });
  });

  it("Fortsetzen derselben Aufnahme (resume) behält den Text, eine neue Aufnahme nicht (P6 k2)", async () => {
    const e = streamSetup();
    e.vad.start();
    await flush();
    e.phrase(phrase("Vor der Unterbrechung.", 0, 1, 2));
    e.vad.stop();
    e.vad.start({ resume: true });
    expect(e.text.state().text).toBe("Vor der Unterbrechung.");
    e.vad.stop();
    e.vad.start({ resume: false });
    expect(e.text.state().text).toBe("");
  });

  it("jede Aufnahme beginnt leer; der Text bleibt nach dem Ende bis zur nächsten stehen", async () => {
    const e = streamSetup();
    e.vad.start();
    await flush();
    e.phrase(phrase("Alt.", 0, 1, 2));
    e.vad.stop();
    expect(e.text.state().text).toBe("Alt.");
    e.vad.start();
    expect(e.text.state().text).toBe("");
  });

  it("worker-fehler stoppt live-text, nicht die aufnahme", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = streamSetup();
    e.vad.start();
    await flush();
    e.phrase(phrase("Noch da.", 0, 1, 2));
    e.crash(new Error("worker error: boom"));
    expect(e.text.state()).toMatchObject({ text: "Noch da.", paused: true, pending: false });
    expect(liveLook(e.text.state()).key).toBe("live.paused");
    // Weitere Antworten ändern nichts mehr, und das Füttern der Aufnahme wirft nicht.
    e.phrase(phrase("Zu spät.", 1, 2, 3));
    e.speak(speech(true, true));
    expect(e.text.state().text).toBe("Noch da.");
    expect(() => { e.vad.feed(new Float32Array(4)); }).not.toThrow();
    expect(e.vad.verdict()).toEqual({ speech: true, at: 1000 }); // das Sprachurteil für die Qualitätsmessung bleibt
    expect(() => { e.vad.stop(); }).not.toThrow();
    spy.mockRestore();
  });

  it("scheitert nur das Live-Modell, steht der Strom trotzdem (Sprachurteil) und der Text ist pausiert", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = streamSetup({ modelFails: true });
    e.vad.start();
    await flush();
    expect(e.engine.liveStart).toHaveBeenCalledWith({ vad: true }, expect.any(Function));
    expect(e.text.state().paused).toBe(true);
    spy.mockRestore();
  });

  it("ohne geladene modelle bleibt der bereich ausgeblendet", async () => {
    const e = streamSetup({ text: false });
    expect(e.text.state().visible).toBe(false);
    expect(liveAreaShown(e.text.state(), true)).toBe(false);
    // Auch eine laufende Aufnahme startet den Strom ohne Live-Text.
    e.vad.start();
    await flush();
    expect(e.engine.liveStart).toHaveBeenCalledWith({ vad: true }, expect.any(Function));
    expect(e.engine.ensure).not.toHaveBeenCalledWith(["asr-base"]);
    expect(e.text.state()).toEqual({ text: "", pending: false, paused: false, reason: null, visible: false });
    // Sichtbar wird er erst mit allen Voraussetzungen und einer laufenden Aufnahme (oder Text vom letzten Lauf).
    e.env.on = true;
    expect(liveAreaShown(e.text.state(), false)).toBe(false);
    expect(liveAreaShown(e.text.state(), true)).toBe(true);
  });

  it("das Sprachurteil für die Qualitätsmessung zählt nur mit useVerdict (Live-Text allein darf es nicht einschalten)", async () => {
    const { text } = textEnv();
    const hook: { speech?: (m: Speech) => void } = {};
    const engine = { ensure: vi.fn(async () => undefined), liveStart: vi.fn((_o: unknown, cb: (m: Speech) => void) => { hook.speech = cb; }), liveFeed: vi.fn(), liveStop: vi.fn() };
    const vad = createLiveVad({ enabled: () => true, useVerdict: () => false, engine: () => engine as never, now: () => 5, createContext: () => ({}) as AudioContext, text });
    vad.start();
    await flush();
    hook.speech?.(speech(true, true));
    expect(vad.verdict()).toBeNull();
    expect(text.state().pending).toBe(true);
  });

  it("unbekanntes Live-Modell: kein Text, aber der Strom steht", async () => {
    const text = createLiveText({ enabled: () => true, model: () => "asr-gibtsnicht", language: () => "de" });
    expect(text.asr()).toBeNull();
    const engine = { ensure: vi.fn(async () => undefined), liveStart: vi.fn(), liveFeed: vi.fn(), liveStop: vi.fn() };
    const vad = createLiveVad({ enabled: () => true, engine: () => engine as never, now: () => 1, createContext: () => ({}) as AudioContext, text });
    vad.start();
    await flush();
    expect(engine.liveStart).toHaveBeenCalledWith({ vad: true }, expect.any(Function));
  });
});

describe("Live-Bereich im Panel", () => {
  it("liveLook: Icon UND Wort in jedem Zustand, pausiert hat Vorrang", () => {
    expect(liveLook({ pending: false, paused: false })).toEqual({ cls: "is-ok", icon: "circle-check", key: "live.listening" });
    expect(liveLook({ pending: true, paused: false })).toEqual({ cls: "is-checking", icon: "loader", key: "live.recognizing" });
    expect(liveLook({ pending: true, paused: true })).toEqual({ cls: "is-warning", icon: "alert-triangle", key: "live.paused" });
  });

  it("liveTailText zeigt die letzten Zeichen ab einer Wortgrenze mit Auslassung", () => {
    expect(liveTailText("kurz", 10)).toBe("kurz");
    expect(liveTailText("eins zwei drei vier fünf", 12)).toBe("… vier fünf");
    expect(liveTailText("langeswortohneleerzeichen", 8)).toBe("… rzeichen");
  });
});

describe("live-text: Aufwärmen vor dem Aufnahmestart", () => {
  it("warm() lädt das Live-Modell vor, ohne einen Strom zu starten", async () => {
    const { text } = textEnv();
    const engine = { ensure: vi.fn(async () => undefined), liveStart: vi.fn(), liveFeed: vi.fn(), liveStop: vi.fn(), liveWarm: vi.fn(async () => undefined) };
    const vad = createLiveVad({ enabled: () => true, engine: () => engine as never, now: () => 1000, createContext: () => ({}) as AudioContext, text });
    vad.warm?.();
    await flush();
    expect(engine.liveWarm).toHaveBeenCalledTimes(1);
    expect(engine.liveWarm).toHaveBeenCalledWith("asr-base", expect.objectContaining({ vad: true, model: "asr-base", modelId: "onnx-community/whisper-base" }));
    expect(engine.liveStart).not.toHaveBeenCalled();
  });

  it("warm() tut nichts, wenn der Live-Text aus ist, und ein Fehler beim Vorladen stört nicht", async () => {
    const off = textEnv({ enabled: false });
    const engine = { ensure: vi.fn(), liveStart: vi.fn(), liveFeed: vi.fn(), liveStop: vi.fn(), liveWarm: vi.fn(async () => { throw new Error("integrity"); }) };
    const mk = (text: ReturnType<typeof textEnv>["text"]) => createLiveVad({ enabled: () => true, engine: () => engine as never, now: () => 1000, createContext: () => ({}) as AudioContext, text });
    mk(off.text).warm?.();
    await flush();
    expect(engine.liveWarm).not.toHaveBeenCalled();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mk(textEnv().text).warm?.();
    await flush();
    expect(engine.liveWarm).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
