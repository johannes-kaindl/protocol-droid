import { describe, expect, it } from "vitest";
import { buildRecordingLog, parseRecordingLog, RECORDING_LOG_FILE } from "../../src/core/recording-log";

const log = buildRecordingLog({
  startedAt: "2026-11-02T13:30:00.000Z",
  source: "recording",
  segments: [{ file: "aufnahme.m4a", mime: "audio/mp4", bytes: 1234 }],
  events: [{ at: "2026-11-02T13:30:00.000Z", kind: "start", segment: 0 }, { at: "2026-11-02T13:40:00.000Z", kind: "stop" }],
});

describe("recording-log", () => {
  it("Dateiname und Schema stehen fest", () => {
    expect(RECORDING_LOG_FILE).toBe("aufnahme.json");
    expect(log.schema).toBe("protocol-droid/recording");
    expect(log.version).toBe(1);
  });

  it("parse liest, was build gebaut hat (Rundlauf über JSON)", () => {
    expect(parseRecordingLog(JSON.stringify(log))).toEqual(log);
  });

  it("parse liefert null bei kaputtem JSON, fremdem Schema, falscher Version und Nicht-Objekten", () => {
    expect(parseRecordingLog("{")).toBeNull();
    expect(parseRecordingLog("[]")).toBeNull();
    expect(parseRecordingLog("null")).toBeNull();
    expect(parseRecordingLog(JSON.stringify({ ...log, schema: "anderes" }))).toBeNull();
    expect(parseRecordingLog(JSON.stringify({ ...log, version: 2 }))).toBeNull();
  });

  it("parse verwirft ungültige Felder statt ein halbes Ergebnis zu liefern", () => {
    const bad = (patch: Record<string, unknown>): string => JSON.stringify({ ...log, ...patch });
    expect(parseRecordingLog(bad({ startedAt: "gestern" }))).toBeNull();
    expect(parseRecordingLog(bad({ source: "mikrofon" }))).toBeNull();
    expect(parseRecordingLog(bad({ segments: [{ file: "a.m4a", mime: "audio/mp4", bytes: -1 }] }))).toBeNull();
    expect(parseRecordingLog(bad({ segments: [{ file: "", mime: "audio/mp4", bytes: 1 }] }))).toBeNull();
    expect(parseRecordingLog(bad({ events: [{ at: "2026-11-02T13:30:00.000Z", kind: "gaehnen" }] }))).toBeNull();
    expect(parseRecordingLog(bad({ events: [{ at: "nie", kind: "start" }] }))).toBeNull();
    expect(parseRecordingLog(bad({ events: [{ at: "2026-11-02T13:30:00.000Z", kind: "start", segment: 1.5 }] }))).toBeNull();
  });

  it("parse lehnt Dateinamen ab, die aus dem Ordner herausführen", () => {
    for (const file of ["../geheim.m4a", "a/b.m4a", "a\\b.m4a", ".."]) {
      expect(parseRecordingLog(JSON.stringify({ ...log, segments: [{ file, mime: "audio/mp4", bytes: 1 }] })), file).toBeNull();
    }
  });
});
