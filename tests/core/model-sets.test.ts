import { describe, expect, it } from "vitest";
import { MODEL_SET_IDS, modelActions, modelStatusLook, setLicenseIds, setSizeBytes } from "../../src/core/model-sets";

describe("Modellmengen", () => {
  it("führen Laufzeit, Sprechertrennung, Sprachfindung und alle Erkennungsmodelle", () => {
    expect(MODEL_SET_IDS.slice(0, 3)).toEqual(["runtime", "diarization", "vad"]);
    expect(MODEL_SET_IDS.filter((i) => i.startsWith("asr-")).length).toBeGreaterThanOrEqual(3);
  });
  it("Größe und Lizenz kommen aus dem Manifest, die Sprechertrennung nennt WeSpeaker (CC-BY-4.0)", () => {
    for (const id of MODEL_SET_IDS) expect(setSizeBytes(id), id).toBeGreaterThan(0);
    expect(setLicenseIds("diarization")).toEqual(["MIT", "CC-BY-4.0"]);
    expect(setLicenseIds("vad")).toEqual(["MIT"]);
  });
  it("Status trägt Icon UND Wort (nie nur Farbe)", () => {
    for (const status of ["missing", "partial", "complete"] as const) {
      const look = modelStatusLook(status, null);
      expect(look.icon).not.toBe("");
      expect(look.key).toMatch(/^model\.status\./);
    }
    expect(modelStatusLook("partial", null).key).toBe("model.status.partial");
    expect(modelStatusLook("missing", { phase: "running" }).key).toBe("model.status.loading");
    expect(modelStatusLook("partial", { phase: "failed" }).key).toBe("model.status.failed");
  });
  it("Knöpfe: Laden, Fortsetzen, Entfernen, Abbrechen", () => {
    expect(modelActions("missing", null, false)).toEqual(["download"]);
    expect(modelActions("partial", null, false)).toEqual(["resume", "remove"]);
    expect(modelActions("complete", null, false)).toEqual(["remove"]);
    expect(modelActions("partial", { phase: "running" }, false)).toEqual(["abort"]);
    expect(modelActions("missing", null, true)).toEqual([]);
    expect(modelActions("partial", { phase: "failed" }, false)).toEqual(["resume", "remove"]);
  });
  it("Entfernen ist gesperrt, solange ein Lauf oder eine Aufnahme rechnet; Laden bleibt möglich", () => {
    expect(modelActions("complete", null, false, true)).toEqual([]);
    expect(modelActions("partial", null, false, true)).toEqual(["resume"]);
    expect(modelActions("missing", null, false, true)).toEqual(["download"]);
    expect(modelActions("complete", null, false, false)).toEqual(["remove"]);
  });
});
