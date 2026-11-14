import { describe, expect, it, vi } from "vitest";
import { runStage1, type Stage1Deps, type Stage1Progress } from "../../src/obsidian/stage1";
import { parseTranscript } from "../../src/core/transcript";
import { buildRecordingLog } from "../../src/core/recording-log";
import { MAX_STAGE1_MIN } from "../../src/core/transcript";

const NOTE = { path: "Protocol Droid/2026-11-03 0915 Vorstand/2026-11-03 0915 Vorstand.md" };
const FOLDER = "Protocol Droid/2026-11-03 0915 Vorstand";
const SR = 16000;

/** 20 s Rauschen mit Pegel; reicht für die Pipeline, nicht für Qualitätsbefunde. */
const tone = (sec: number): Float32Array => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => 0.2 * Math.sin(i / 7));

interface Over {
  recording?: boolean;
  status?: Record<string, "complete" | "missing" | "partial">;
  files?: Record<string, number>; // Pfad → Sekunden
  log?: ReturnType<typeof buildRecordingLog> | null;
  frontmatter?: Record<string, unknown>;
  existing?: string[];
  decodeFails?: string;
  failWrite?: boolean;
  failPatch?: boolean;
  engineError?: string;
  /** Sprachwahrscheinlichkeit je 32-ms-Schritt der Modell-VAD; Vorgabe: durchgehend Sprache. */
  vadProbs?: (i: number) => number;
  noVadSet?: boolean;
  maxMin?: number;
  asrSegments?: { start: number; end: number; text: string }[];
}

function setup(over: Over = {}) {
  const written = new Map<string, string>();
  const patches: Record<string, unknown>[] = [];
  const seconds = over.files ?? { [`${FOLDER}/aufnahme.m4a`]: 20 };
  const log = over.log === undefined ? buildRecordingLog({ startedAt: "2026-11-03T09:15:00.000Z", source: "recording", segments: [{ file: "aufnahme.m4a", mime: "audio/mp4", bytes: 1 }], events: [] }) : over.log;
  const diarize = vi.fn(async (_pcm: Float32Array, o: { clustering: { numSpeakers?: number } }, onProgress?: (p: never) => void) => {
    void o; onProgress?.({ stage: "embeddings", done: 1, total: 2 } as never);
    return { turns: [{ start: 0, end: 8, speaker: 0 }, { start: 8, end: 20, speaker: 1 }], timingsMs: { totalMs: 5 } };
  });
  const transcribe = vi.fn(async (_pcm: Float32Array, _o: unknown, onProgress?: (p: never) => void) => {
    onProgress?.({ stage: "asr", done: 1, total: 1 } as never);
    if (over.engineError) throw new Error(over.engineError);
    return { segments: over.asrSegments ?? [{ start: 0, end: 7, text: "Guten Morgen" }, { start: 9, end: 19, text: "Hallo zusammen" }], timingsMs: { totalMs: 9 } };
  });
  const vad = vi.fn(async (pcm: Float32Array) => ({ probs: Float32Array.from({ length: Math.ceil(pcm.length / 512) }, (_, i) => (over.vadProbs ? over.vadProbs(i) : 0.95)), frameSec: 0.032 }));
  const engine = {
    vad,
    status: vi.fn(async (id: string) => (id === "vad" && over.noVadSet === true ? "missing" : over.status?.[id] ?? "complete")),
    ensure: vi.fn(async () => undefined),
    diarize,
    transcribe,
  };
  const deps: Stage1Deps = {
    engine: engine as never,
    isRecording: () => over.recording === true,
    now: () => new Date("2026-11-03T10:00:00Z"),
    pluginVersion: "0.2.0",
    readText: async (p) => (p === `${FOLDER}/aufnahme.json` && log !== null ? JSON.stringify(log) : null),
    readBinary: async (p) => { if (!(p in seconds)) throw new Error("ENOENT"); return new ArrayBuffer(8); },
    list: async () => over.existing ?? [...Object.keys(seconds).filter((k) => k.startsWith(`${FOLDER}/`)).map((k) => k.slice(FOLDER.length + 1)), "aufnahme.json"],
    writeText: async (p, t) => { if (over.failWrite === true) throw new Error("disk full"); written.set(p, t); },
    frontmatter: () => over.frontmatter ?? { audio: [`[[${FOLDER}/aufnahme.m4a]]`], duration_min: 1 },
    patchFrontmatter: async (_n, patch) => { if (over.failPatch === true) throw new Error("note locked"); patches.push(patch); },
    resolveLink: (link) => (link in seconds ? link : null),
    createContext: () => ({
      decodeAudioData: async () => {
        if (over.decodeFails) throw new Error(over.decodeFails);
        const sec = Object.values(seconds)[0] ?? 20;
        return { numberOfChannels: 1, sampleRate: SR, getChannelData: () => tone(sec) };
      },
    }),
    settings: () => ({ meetingLanguage: "de", asrModel: "asr-small" }),
    ...(over.maxMin !== undefined ? { maxStage1Min: over.maxMin } : {}),
  };
  const progress: Stage1Progress[] = [];
  const run = (signal: AbortSignal = new AbortController().signal) => runStage1(NOTE, deps, (p) => progress.push(p), signal);
  return { deps, engine, written, patches, progress, run, diarize, transcribe, vad };
}

describe("runStage1", () => {
  it("erfolg schreibt transkript und setzt transcript und pd_stage in der notiz", async () => {
    const e = setup();
    const res = await e.run();
    expect(res).toEqual({ transcriptPath: `${FOLDER}/transkript.json` });
    const t = parseTranscript(e.written.get(`${FOLDER}/transkript.json`) ?? "");
    expect(t).not.toBeNull();
    expect(t?.segments.map((s) => [s.speaker, s.text])).toEqual([["person-1", "Guten Morgen"], ["person-2", "Hallo zusammen"]]);
    expect(t?.audio[0]?.wallStart).toBe("2026-11-03T09:15:00.000Z");
    expect(t?.engine.asr).toMatchObject({ model: "onnx-community/whisper-small", device: "wasm" });
    expect(e.patches).toEqual([{ transcript: `[[${FOLDER}/transkript.json]]`, language: "de", pd_stage: "transcribed" }]);
    expect(e.progress.map((p) => p.stage)).toEqual(expect.arrayContaining(["decode", "diarization", "asr", "write"]));
    expect(e.progress.at(-1)).toEqual({ stage: "write", done: 1, total: 1 });
  });

  it("eine Wortschleife des Modells wird im Transkript zu einem Vorkommen gefaltet, normaler Text bleibt byte-gleich", async () => {
    const schleife = `Die Welt ist nicht so kreativ. ${"Die Welt ist nicht so kreativ. ".repeat(19)}`.trim();
    const e = setup({ asrSegments: [{ start: 0, end: 7, text: schleife }, { start: 9, end: 19, text: "Ja ja, das stimmt   so." }] });
    await e.run();
    const t = parseTranscript(e.written.get(`${FOLDER}/transkript.json`) ?? "");
    expect(t?.segments.map((s) => s.text)).toEqual(["Die Welt ist nicht so kreativ.", "Ja ja, das stimmt   so."]);
  });

  it("stufe 1 startet nicht während einer aufnahme", async () => {
    const e = setup({ recording: true });
    expect(await e.run()).toEqual({ error: "recording-active", detail: "" });
    expect(e.engine.diarize).not.toHaveBeenCalled();
    expect(e.written.size).toBe(0);
  });

  it("fehlende modelle melden die menge", async () => {
    const e = setup({ status: { "asr-small": "missing" } });
    expect(await e.run()).toEqual({ error: "engine-missing", detail: "asr-small" });
    expect(e.written.size).toBe(0);
  });

  it("dekodierfehler meldet datei und schreibt nichts", async () => {
    const e = setup({ decodeFails: "EncodingError" });
    const res = await e.run();
    expect(res).toMatchObject({ error: "undecodable" });
    expect((res as { detail: string }).detail).toContain(`${FOLDER}/aufnahme.m4a`);
    expect(e.written.size).toBe(0);
    expect(e.patches).toEqual([]);
    expect(e.engine.diarize).not.toHaveBeenCalled();
  });

  it("stufe 1 lehnt eine notiz weit über der grenze schon vor dem dekodieren ab", async () => {
    const e = setup({ frontmatter: { audio: [`[[${FOLDER}/aufnahme.m4a]]`], duration_min: 2 * MAX_STAGE1_MIN + 1 } });
    const res = await e.run();
    expect(res).toMatchObject({ error: "too-long" });
    expect((res as { detail: string }).detail).toContain(String(MAX_STAGE1_MIN));
    expect(e.engine.diarize).not.toHaveBeenCalled();
    expect(e.written.size).toBe(0);
  });

  it("die wanduhr mit pausen über der grenze lehnt nicht ab, solange das audio darunter liegt", async () => {
    const e = setup({ frontmatter: { audio: [`[[${FOLDER}/aufnahme.m4a]]`], duration_min: MAX_STAGE1_MIN + 10 } });
    expect(await e.run()).toEqual({ transcriptPath: `${FOLDER}/transkript.json` });
  });

  it("audio über der grenze wird nach dem dekodieren abgelehnt, auch ohne duration_min", async () => {
    // 20 s Audio, Grenze 0,2 min = 12 s
    const e = setup({ maxMin: 0.2, frontmatter: { audio: [`[[${FOLDER}/aufnahme.m4a]]`] } });
    const res = await e.run();
    expect(res).toMatchObject({ error: "too-long" });
    expect(e.engine.diarize).not.toHaveBeenCalled();
    expect(e.written.size).toBe(0);
  });

  it("fehlende audiodatei nennt beide pfade: den aus aufnahme.json und den link der notiz", async () => {
    // aufnahme.json nennt die Datei, sie liegt nicht mehr im Ordner, der Link der Notiz findet sie nicht
    const a = setup({ files: { "anderes.m4a": 5 } });
    expect(await a.run()).toEqual({ error: "audio-missing", detail: `${FOLDER}/aufnahme.m4a, ${FOLDER}/aufnahme.m4a` });
    // ohne aufnahme.json: nur der Link
    const b = setup({ log: null, files: {} });
    expect(await b.run()).toEqual({ error: "audio-missing", detail: `${FOLDER}/aufnahme.m4a` });
    expect(a.written.size + b.written.size).toBe(0);
  });

  it("verschobene audiodatei: das protokoll nennt sie, der link der notiz findet sie", async () => {
    const moved = "Protocol Droid/Anhänge/aufnahme.m4a";
    const e = setup({
      files: { [moved]: 20 },
      existing: ["aufnahme.json"],
      frontmatter: { audio: [`[[${moved}]]`], duration_min: 1 },
    });
    expect(await e.run()).toEqual({ transcriptPath: `${FOLDER}/transkript.json` });
  });

  it("ohne aufnahme.json folgt der lauf den audio-links der notiz", async () => {
    const e = setup({ log: null });
    expect(await e.run()).toEqual({ transcriptPath: `${FOLDER}/transkript.json` });
    expect(parseTranscript(e.written.get(`${FOLDER}/transkript.json`) ?? "")?.audio[0]?.wallStart).toBeNull();
  });

  it("abbruch schreibt nichts", async () => {
    const e = setup();
    const ac = new AbortController();
    e.diarize.mockImplementationOnce(async () => { ac.abort(); throw new Error("job aborted"); });
    expect(await e.run(ac.signal)).toEqual({ error: "cancelled", detail: "" });
    expect(e.written.size).toBe(0);
    expect(e.patches).toEqual([]);
    expect(e.transcribe).not.toHaveBeenCalled();
  });

  it("ein fehler des workers heißt worker-failed und schreibt nichts", async () => {
    const e = setup({ engineError: "out of memory" });
    expect(await e.run()).toEqual({ error: "worker-failed", detail: "out of memory" });
    expect(e.written.size).toBe(0);
  });

  it("speaker_count aus der notiz erzwingt die sprecherzahl", async () => {
    const e = setup({ frontmatter: { audio: [`[[${FOLDER}/aufnahme.m4a]]`], speaker_count: 3 } });
    await e.run();
    expect(e.diarize.mock.calls[0]?.[1].clustering.numSpeakers).toBe(3);
    const f = setup({ frontmatter: { audio: [`[[${FOLDER}/aufnahme.m4a]]`], speaker_count: 0 } });
    await f.run();
    expect(f.diarize.mock.calls[0]?.[1].clustering.numSpeakers).toBeUndefined();
  });

  it("überschreibt nie: vorhandenes transkript bleibt, die neue fassung bekommt die nächste nummer", async () => {
    const e = setup({ existing: ["aufnahme.m4a", "transkript.json", "transkript-2.json"] });
    expect(await e.run()).toEqual({ transcriptPath: `${FOLDER}/transkript-3.json` });
    expect([...e.written.keys()]).toEqual([`${FOLDER}/transkript-3.json`]);
  });

  it("schreibfehler heißt write-failed; scheitert nur die notiz, nennt die meldung den ort des transkripts", async () => {
    expect(await setup({ failWrite: true }).run()).toEqual({ error: "write-failed", detail: "disk full" });
    const e = setup({ failPatch: true });
    const res = await e.run();
    expect(res).toMatchObject({ error: "write-failed" });
    expect((res as { detail: string }).detail).toContain(`${FOLDER}/transkript.json`);
    expect(e.written.has(`${FOLDER}/transkript.json`)).toBe(true);
  });

  it("unterbrechungen aus aufnahme.json stehen im transkript", async () => {
    const log = buildRecordingLog({
      startedAt: "2026-11-03T09:15:00.000Z", source: "recording",
      segments: [{ file: "aufnahme.m4a", mime: "audio/mp4", bytes: 1 }, { file: "aufnahme-2.m4a", mime: "audio/mp4", bytes: 1 }],
      events: [{ at: "2026-11-03T09:20:00.000Z", kind: "interrupted", segment: 1 }, { at: "2026-11-03T09:25:00.000Z", kind: "segment", segment: 2 }],
    });
    const e = setup({ log, files: { [`${FOLDER}/aufnahme.m4a`]: 10, [`${FOLDER}/aufnahme-2.m4a`]: 10 } });
    await e.run();
    const t = parseTranscript(e.written.get(`${FOLDER}/transkript.json`) ?? "");
    expect(t?.events.filter((x) => x.kind === "interrupted" || x.kind === "resumed").map((x) => [x.kind, x.t])).toEqual([["interrupted", 10], ["resumed", 10]]);
    expect(t?.audio.map((a) => a.wallStart)).toEqual(["2026-11-03T09:15:00.000Z", "2026-11-03T09:25:00.000Z"]);
  });

  describe("Modell-VAD (Aufgabe 10)", () => {
    const transcriptOf = (e: ReturnType<typeof setup>) => parseTranscript(e.written.get(`${FOLDER}/transkript.json`) ?? "");

    it("asr-segmente ohne vad-sprache werden verworfen", async () => {
      // Sprache nur von 0 bis 10 s (312 Schritte à 32 ms); das zweite Segment (9 bis 19 s) liegt zu weniger als 30 % darin... 1 s von 10 s
      const e = setup({ vadProbs: (i) => (i * 0.032 < 10 ? 0.95 : 0.01) });
      await e.run();
      const t = transcriptOf(e);
      expect(t?.segments.map((s) => s.text)).toEqual(["Guten Morgen"]);
      expect(t?.engine.vad).toEqual({ model: "onnx-community/silero-vad" });
    });

    it("transkript ohne sprache hat keine segmente und einen befund", async () => {
      const e = setup({ vadProbs: () => 0.01 });
      expect(await e.run()).toEqual({ transcriptPath: `${FOLDER}/transkript.json` });
      const t = transcriptOf(e);
      expect(t?.segments).toEqual([]);
      expect(t?.quality).toContainEqual({ kind: "no-speech", start: 0, end: 20 });
      expect(e.transcribe).not.toHaveBeenCalled(); // keine Rechenzeit für Erfundenes
    });

    it("ohne geladenes vad-set bleibt vad null, nichts wird gefiltert und der lauf geht weiter", async () => {
      const e = setup({ noVadSet: true });
      await e.run();
      expect(e.vad).not.toHaveBeenCalled();
      const t = transcriptOf(e);
      expect(t?.engine.vad).toBeNull();
      expect(t?.segments).toHaveLength(2);
      expect(t?.events.some((x) => x.kind === "pause")).toBe(false);
    });

    it("pausen kommen aus vad-lücken ab 2 s", async () => {
      // Sprache 0–6 s, Pause 6–10 s, Sprache 10–20 s
      const e = setup({ vadProbs: (i) => { const t = i * 0.032; return t < 6 || t >= 10 ? 0.95 : 0.01; } });
      await e.run();
      const pauses = transcriptOf(e)?.events.filter((x) => x.kind === "pause") ?? [];
      expect(pauses).toHaveLength(1);
      expect(pauses[0]?.t).toBeGreaterThan(5.9);
      expect(pauses[0]?.t).toBeLessThan(6.3);
    });
  });
});
