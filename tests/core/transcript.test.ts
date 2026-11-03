import { describe, expect, it } from "vitest";
import { buildTranscript, filterBySpeech, nextTranscriptName, parseTranscript, type TranscriptInput } from "../../src/core/transcript";
import { PYANNOTE_31_CLUSTERING } from "../../src/vendor/code-kit/diarization";

const engine: TranscriptInput["engine"] = {
  kind: "renderer",
  asr: { model: "onnx-community/whisper-small", revision: "36050c46", device: "wasm" },
  diarization: { segmentation: "pyannote-segmentation-3.0", embedding: "wespeaker-voxceleb-resnet34-LM", stepSec: 2.5, clustering: PYANNOTE_31_CLUSTERING },
  vad: null,
  timingsMs: { asrMs: 1000 },
};

const base = (over: Partial<TranscriptInput> = {}): TranscriptInput => ({
  meeting: "Protocol Droid/2026-11-03 0915 Vorstand/2026-11-03 0915 Vorstand.md",
  createdAt: new Date("2026-11-03T10:00:00Z"),
  pluginVersion: "0.2.0",
  source: "recording",
  language: "de",
  axis: [{ file: "aufnahme.m4a", offsetSec: 0, durationSec: 100 }],
  wallStarts: ["2026-11-03T09:15:00.000Z"],
  turns: [],
  segments: [],
  speech: null,
  quality: [],
  recordingEvents: [],
  engine,
  ...over,
});

describe("buildTranscript", () => {
  it("buildTranscript nummeriert sprecher nach erstem auftreten", () => {
    // Eingabe-Nummern 7 und 3: wer zuerst spricht, ist person-1, egal wie die Sprechertrennung zählte
    const t = buildTranscript(base({
      turns: [{ start: 12, end: 20, speaker: 3 }, { start: 2, end: 10, speaker: 7 }, { start: 30, end: 33, speaker: 7 }],
      segments: [
        { start: 2, end: 9, text: " Guten Morgen ", speaker: 7 },
        { start: 12, end: 19, text: "Hallo", speaker: 3 },
        { start: 40, end: 41, text: "?", speaker: null },
      ],
    }));
    expect(t.speakers).toEqual([{ id: "person-1", firstStart: 2, speechSec: 11 }, { id: "person-2", firstStart: 12, speechSec: 8 }]);
    expect(t.segments.map((s) => [s.id, s.speaker, s.text])).toEqual([["s-0001", "person-1", "Guten Morgen"], ["s-0002", "person-2", "Hallo"], ["s-0003", null, "?"]]);
  });

  it("zeiten liegen auf der achse über zwei segmente", () => {
    const t = buildTranscript(base({
      axis: [{ file: "aufnahme.m4a", offsetSec: 0, durationSec: 100.0004 }, { file: "aufnahme-2.m4a", offsetSec: 100.0004, durationSec: 50 }],
      wallStarts: ["2026-11-03T09:15:00.000Z", null],
    }));
    expect(t.audio).toEqual([
      { file: "aufnahme.m4a", offsetSec: 0, durationSec: 100, wallStart: "2026-11-03T09:15:00.000Z" },
      { file: "aufnahme-2.m4a", offsetSec: 100, durationSec: 50, wallStart: null },
    ]);
    expect(t.events.at(-1)).toEqual({ t: 150, kind: "meeting-end" });
    expect(t.events[0]).toEqual({ t: 0, kind: "meeting-start" });
  });

  it("unterbrechung aus aufnahme.json erscheint als ereignis", () => {
    const t = buildTranscript(base({ recordingEvents: [{ t: 55, kind: "resumed" }, { t: 40.0004, kind: "interrupted" }] }));
    const kinds = t.events.filter((e) => e.kind === "interrupted" || e.kind === "resumed").map((e) => [e.t, e.kind]);
    expect(kinds).toEqual([[40, "interrupted"], [55, "resumed"]]); // nach Zeit sortiert
  });

  it("pause ab 2 s vad-lücke", () => {
    const t = buildTranscript(base({ speech: [{ start: 0, end: 10 }, { start: 11.5, end: 20 }, { start: 22, end: 30 }, { start: 40, end: 50 }] }));
    // 1,5 s: keine Pause; genau 2 s: Pause; 10 s: Pause
    expect(t.events.filter((e) => e.kind === "pause")).toEqual([{ t: 20, kind: "pause", end: 22 }, { t: 30, kind: "pause", end: 40 }]);
  });

  it("ohne vad gibt es keine pausen", () => {
    expect(buildTranscript(base()).events.some((e) => e.kind === "pause")).toBe(false);
  });

  it("turn-ereignisse tragen den sprecher, wörter und qualitätsbefunde werden übernommen", () => {
    const t = buildTranscript(base({
      turns: [{ start: 1, end: 5, speaker: 0 }],
      segments: [{ start: 1, end: 3, text: "a b", speaker: 0, words: [{ text: "a", start: 1.0004, end: 2 }, { text: "b", start: 2, end: 3 }] }],
      quality: [{ kind: "noisy", start: 10.12345, end: 20 }],
    }));
    expect(t.events.filter((e) => e.kind.startsWith("turn"))).toEqual([{ t: 1, kind: "turn-start", speaker: "person-1" }, { t: 5, kind: "turn-end", speaker: "person-1" }]);
    expect(t.segments[0]?.words?.[0]).toEqual({ text: "a", start: 1, end: 2 });
    expect(t.quality).toEqual([{ kind: "noisy", start: 10.123, end: 20 }]);
  });
});

describe("parseTranscript", () => {
  const good = buildTranscript(base({ turns: [{ start: 1, end: 5, speaker: 0 }], segments: [{ start: 1, end: 3, text: "x", speaker: 0 }] }));

  it("liest, was buildTranscript gebaut hat", () => {
    expect(parseTranscript(JSON.stringify(good))).toEqual(good);
  });

  it("parseTranscript lehnt fremdes schema und kaputtes json ab", () => {
    expect(parseTranscript("{")).toBeNull();
    expect(parseTranscript("[]")).toBeNull();
    expect(parseTranscript(JSON.stringify({ ...good, schema: "protocol-droid/recording" }))).toBeNull();
    expect(parseTranscript(JSON.stringify({ ...good, version: 2 }))).toBeNull();
    expect(parseTranscript(JSON.stringify({ ...good, segments: [{ id: "s-1", start: "0", end: 1, speaker: null, text: "x" }] }))).toBeNull();
    expect(parseTranscript(JSON.stringify({ ...good, events: [{ t: 0, kind: "gaehnen" }] }))).toBeNull();
    expect(parseTranscript(JSON.stringify({ ...good, quality: [{ kind: "laut", start: 0, end: 1 }] }))).toBeNull();
    expect(parseTranscript(JSON.stringify({ ...good, source: "mikro" }))).toBeNull();
  });
});

describe("nextTranscriptName", () => {
  it("nextTranscriptName überschreibt nie", () => {
    expect(nextTranscriptName([])).toBe("transkript.json");
    expect(nextTranscriptName(["aufnahme.m4a", "aufnahme.json"])).toBe("transkript.json");
    expect(nextTranscriptName(["transkript.json"])).toBe("transkript-2.json");
    expect(nextTranscriptName(["transkript.json", "transkript-2.json"])).toBe("transkript-3.json");
    expect(nextTranscriptName(["transkript-5.json"])).toBe("transkript-6.json"); // die Lücke davor bleibt leer: die neueste Fassung hat die höchste Nummer
    expect(nextTranscriptName(["transkript-2.json.bak", "meins.json"])).toBe("transkript.json");
  });
});

describe("filterBySpeech", () => {
  const regions = [{ start: 0, end: 10 }, { start: 20, end: 30 }];
  it("asr-segmente ohne vad-sprache werden verworfen (Anteil unter 30 %)", () => {
    const segs = [
      { start: 1, end: 9, text: "drin" },
      { start: 12, end: 18, text: "erfunden in der Stille" },
      { start: 9, end: 19, text: "randlage" }, // 1 s von 10 s = 10 %
      { start: 7, end: 17, text: "knapp" }, // 3 s von 10 s = 30 %: bleibt
    ];
    expect(filterBySpeech(segs, regions).map((s) => s.text)).toEqual(["drin", "knapp"]);
  });
  it("ohne Bereiche bleibt nichts; ohne Dauer zählt der Punkt; die Schwelle ist einstellbar", () => {
    expect(filterBySpeech([{ start: 1, end: 2 }], [])).toEqual([]);
    expect(filterBySpeech([{ start: 5, end: 5 }, { start: 15, end: 15 }], regions)).toEqual([{ start: 5, end: 5 }]);
    expect(filterBySpeech([{ start: 9, end: 19 }], regions, 0.05)).toHaveLength(1);
  });
});
