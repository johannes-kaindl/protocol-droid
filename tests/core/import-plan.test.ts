import { describe, expect, it } from "vitest";
import { IMPORT_EXTENSIONS, planImport, splitFileName } from "../../src/core/import-plan";

describe("import-plan", () => {
  it("planImport nimmt titel aus dem dateinamen und beginn aus der änderungszeit", () => {
    const modified = new Date(2026, 10, 3, 9, 15);
    const plan = planImport("Vorstand Oktober.M4A", modified);
    expect(plan).toEqual({ start: modified, title: "Vorstand Oktober", audioName: "aufnahme.m4a" });
    expect(planImport("a.b.c.wav", modified)).toMatchObject({ title: "a.b.c", audioName: "aufnahme.wav" });
    expect(planImport("Ordner/Datei.mp3", modified)).toMatchObject({ title: "Datei" });
  });

  it("planImport lehnt mov und mp4 ab (Video bleibt Zusatz) und Dateien ohne Endung", () => {
    const d = new Date(0);
    expect(planImport("clip.mov", d)).toEqual({ error: "unsupported", ext: "mov" });
    expect(planImport("clip.MP4", d)).toEqual({ error: "unsupported", ext: "mp4" });
    expect(planImport("ohne-endung", d)).toEqual({ error: "unsupported", ext: "" });
    expect(planImport(".m4a", d)).toEqual({ error: "unsupported", ext: "" }); // versteckte Datei ohne Namen
  });

  it("alle erlaubten Endungen werden angenommen", () => {
    for (const ext of IMPORT_EXTENSIONS) expect(planImport(`x.${ext}`, new Date(0)), ext).toMatchObject({ audioName: `aufnahme.${ext}` });
  });

  it("splitFileName trennt Pfad und Endung", () => {
    expect(splitFileName("a/b\\c.Ogg")).toEqual({ stem: "c", ext: "ogg" });
  });
});
