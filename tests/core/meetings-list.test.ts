import { describe, expect, it } from "vitest";
import { jobProgressView, meetingRows, requiredSets, transcribeBlock, type TranscribeContext } from "../../src/core/meetings-list";

const fm = (date: string, start: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({ type: "meeting", date, start, source: "recording", pd_stage: "recorded", duration_min: 30, ...over });

describe("meetingRows", () => {
  it("liste zeigt besprechungen mit stufe und sortiert nach datum", () => {
    const rows = meetingRows(
      [
        { path: "PD/2026-11-01 0900 Alt/2026-11-01 0900 Alt.md", frontmatter: fm("2026-11-01", "09:00", { pd_stage: "transcribed" }) },
        { path: "PD/2026-11-03 1000 Neu/2026-11-03 1000 Neu.md", frontmatter: fm("2026-11-03", "10:00") },
        { path: "PD/2026-11-03 0800 Früh/2026-11-03 0800 Früh.md", frontmatter: fm("2026-11-03", "08:00", { source: "import" }) },
        { path: "PD/notiz.md", frontmatter: { type: "note" } },
        { path: "Anderswo/2026-11-04 1200 Fremd/x.md", frontmatter: fm("2026-11-04", "12:00") },
        { path: "PD/ohne-frontmatter.md" },
      ],
      "PD",
    );
    expect(rows.map((r) => r.title)).toEqual(["2026-11-03 1000 Neu", "2026-11-03 0800 Früh", "2026-11-01 0900 Alt"]);
    expect(rows.map((r) => r.stage)).toEqual(["recorded", "recorded", "transcribed"]);
    expect(rows[1]?.source).toBe("import");
    expect(rows[0]?.durationMin).toBe(30);
  });

  it("ein Transkript-Link zählt als transkribiert, auch ohne pd_stage", () => {
    const [row] = meetingRows([{ path: "PD/a/a.md", frontmatter: fm("2026-11-01", "09:00", { pd_stage: undefined, transcript: "[[PD/a/transkript.json]]" }) }], "PD");
    expect(row?.stage).toBe("transcribed");
  });

  it("ein Ordner mit ähnlichem Namen gehört nicht zum Zielordner", () => {
    expect(meetingRows([{ path: "PD2/a/a.md", frontmatter: fm("2026-11-01", "09:00") }], "PD")).toEqual([]);
  });
});

const ok: TranscribeContext = { mobile: false, recording: false, missing: [], busy: false };

describe("transcribeBlock", () => {
  it("transkribieren ist gesperrt, solange modelle fehlen, und sagt warum", () => {
    expect(transcribeBlock({ ...ok, missing: ["diarization", "asr-base"] })).toEqual({ reason: "models-missing", missing: ["diarization", "asr-base"] });
  });
  it("frei, wenn nichts im Weg steht", () => {
    expect(transcribeBlock(ok)).toBeNull();
  });
  it("gesperrt auf dem iPhone, während einer Aufnahme und während eines Laufs, in dieser Rangfolge", () => {
    expect(transcribeBlock({ ...ok, mobile: true, recording: true, missing: ["runtime"], busy: true })).toEqual({ reason: "mobile" });
    expect(transcribeBlock({ ...ok, recording: true, missing: ["runtime"], busy: true })).toEqual({ reason: "recording" });
    expect(transcribeBlock({ ...ok, missing: ["runtime"], busy: true })).toEqual({ reason: "models-missing", missing: ["runtime"] });
    expect(transcribeBlock({ ...ok, busy: true })).toEqual({ reason: "busy" });
  });
  it("braucht Laufzeit, Sprechertrennung und das gewählte Erkennungsmodell", () => {
    expect(requiredSets("asr-small")).toEqual(["runtime", "diarization", "vad", "asr-small"]);
    // P6 K1: der Ein-Klick-Weg lädt die Sprachfindung mit; sonst läuft Stufe 1 im Normalfall ohne Filter für Stille.
    expect(requiredSets("asr-base")).toContain("vad");
  });
});

describe("jobProgressView", () => {
  it("die Stufe asr zeigt einen Anteil aus gezählten Fenstern, vor der ersten Meldung (total 0) unbestimmt", () => {
    expect(jobProgressView({ stage: "asr", done: 0, total: 0 })).toEqual({ stage: "asr", fraction: null });
    expect(jobProgressView({ stage: "asr", done: 3, total: 10 })).toEqual({ stage: "asr", fraction: 0.3 });
    expect(jobProgressView({ stage: "asr", done: 12, total: 10 })).toEqual({ stage: "asr", fraction: 1 });
  });
  it("Sprechertrennung und Sprachfindung zeigen einen Anteil", () => {
    expect(jobProgressView({ stage: "diarization", done: 5, total: 20 })).toEqual({ stage: "diarization", fraction: 0.25 });
    expect(jobProgressView({ stage: "vad", done: 0, total: 0 })).toEqual({ stage: "vad", fraction: null });
  });
  it("ohne Meldung: unbestimmt, Stufe unbekannt", () => {
    expect(jobProgressView(null)).toEqual({ stage: null, fraction: null });
  });
});
