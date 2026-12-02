import { describe, expect, it } from "vitest";
import { MODEL_SET_IDS, setLicenseIds, setSizeBytes } from "../../src/core/model-sets";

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
});
