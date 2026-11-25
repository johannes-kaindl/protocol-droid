import { describe, expect, it } from "vitest";
import { DESKTOP_IMPORT_LIMIT, MOBILE_IMPORT_LIMIT, importVerdict, sizeVerdict } from "../../src/core/import-limit";

describe("Grenzen je Plattform", () => {
  it("die Grenzen folgen der gemessenen Speicherspitze (55 MB je Minute): am Mac höchstens 7 GB, am iPhone weniger", () => {
    const MB_PRO_MIN = 55;
    expect(DESKTOP_IMPORT_LIMIT.maxMin * MB_PRO_MIN).toBeLessThanOrEqual(7000);
    expect(MOBILE_IMPORT_LIMIT.maxMin).toBeLessThan(DESKTOP_IMPORT_LIMIT.maxMin);
    expect(MOBILE_IMPORT_LIMIT.maxBytes).toBeLessThan(DESKTOP_IMPORT_LIMIT.maxBytes);
    expect(MOBILE_IMPORT_LIMIT.maxBytesNoDuration).toBeLessThan(DESKTOP_IMPORT_LIMIT.maxBytesNoDuration);
  });
});

describe("sizeVerdict / importVerdict", () => {
  it("die Größe an der Grenze ist erlaubt, ein Byte darüber nicht", () => {
    expect(sizeVerdict(1000, { maxMin: 90, maxBytes: 1000, maxBytesNoDuration: 1000 })).toBeNull();
    expect(sizeVerdict(1001, { maxMin: 90, maxBytes: 1000, maxBytesNoDuration: 1000 })).toMatchObject({ error: "too-large" });
  });
  it("ein Puffer ohne erkennbaren Container hat keine Dauer: nur die Größe zählt", () => {
    expect(importVerdict(new Uint8Array(100).buffer, { maxMin: 1, maxBytes: 1000, maxBytesNoDuration: 1000 })).toBeNull();
  });
  it("ohne Dauer im Container ersetzt maxBytesNoDuration die Dauer: darüber abgelehnt, mit Hinweis, dass die Dauer unbekannt ist", () => {
    const limit = { maxMin: 90, maxBytes: 10_000, maxBytesNoDuration: 100 };
    expect(importVerdict(new Uint8Array(100).buffer, limit)).toBeNull();
    expect(importVerdict(new Uint8Array(101).buffer, limit)).toMatchObject({ error: "too-large", detail: "101 B > 100 B", durationUnknown: true });
    expect(importVerdict(new Uint8Array(10_001).buffer, limit)).toMatchObject({ error: "too-large" }); // die harte Grenze gilt weiter
  });  it("die Meldung nennt Größe und Grenze über formatBytes (Basis 1000, Dezimalzeichen der Sprache), die Grenze heißt so, wie sie rechnet", () => {
    expect(sizeVerdict(523_456_789, DESKTOP_IMPORT_LIMIT, { decimalSeparator: "," })).toEqual({ error: "too-large", detail: "523 MB > 500 MB" });
    expect(sizeVerdict(500_000_001, DESKTOP_IMPORT_LIMIT)).toEqual({ error: "too-large", detail: "500 MB > 500 MB" });
    expect(sizeVerdict(500_000_000, DESKTOP_IMPORT_LIMIT)).toBeNull();
    expect(importVerdict(new Uint8Array(1501).buffer, { maxMin: 90, maxBytes: 10_000, maxBytesNoDuration: 1000 }, { decimalSeparator: "," })).toEqual({ error: "too-large", detail: "1,5 KB > 1,0 KB", durationUnknown: true });
  });
});
