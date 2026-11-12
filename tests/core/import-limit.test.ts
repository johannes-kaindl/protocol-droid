import { describe, expect, it } from "vitest";
import { DESKTOP_IMPORT_LIMIT, MOBILE_IMPORT_LIMIT, importVerdict, sizeVerdict } from "../../src/core/import-limit";
import { MAX_STAGE1_MIN } from "../../src/core/transcript";

describe("Grenzen je Plattform", () => {
  it("am Mac das Doppelte der Stufe-1-Grenze, am iPhone die Grenze selbst, dort auch weniger Bytes", () => {
    expect(DESKTOP_IMPORT_LIMIT.maxMin).toBe(2 * MAX_STAGE1_MIN);
    expect(MOBILE_IMPORT_LIMIT.maxMin).toBe(MAX_STAGE1_MIN);
    expect(MOBILE_IMPORT_LIMIT.maxBytes).toBeLessThan(DESKTOP_IMPORT_LIMIT.maxBytes);
  });
});

describe("sizeVerdict / importVerdict", () => {
  it("die Größe an der Grenze ist erlaubt, ein Byte darüber nicht", () => {
    expect(sizeVerdict(1000, { maxMin: 90, maxBytes: 1000 })).toBeNull();
    expect(sizeVerdict(1001, { maxMin: 90, maxBytes: 1000 })).toMatchObject({ error: "too-large" });
  });
  it("ein Puffer ohne erkennbaren Container hat keine Dauer: nur die Größe zählt", () => {
    expect(importVerdict(new Uint8Array(100).buffer, { maxMin: 1, maxBytes: 1000 })).toBeNull();
  });
});
