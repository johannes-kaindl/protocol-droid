import { describe, expect, it } from "vitest";
import { trackWindows } from "../../src/worker/window-progress";

function fakeModel() {
  const calls: unknown[] = [];
  const model = { generate: async (a: unknown): Promise<string> => { calls.push(a); return "out"; } };
  return { model, calls };
}

describe("trackWindows", () => {
  it("meldet nach jedem Fenster (ein generate-Aufruf) done/total, höchstens bis total", async () => {
    const { model } = fakeModel();
    const seen: [number, number][] = [];
    const untrack = trackWindows(model, 2, (d, t) => seen.push([d, t]), () => false);
    expect(await model.generate("a")).toBe("out");
    await model.generate("b");
    await model.generate("c");
    expect(seen).toEqual([[1, 2], [2, 2], [2, 2]]);
    expect(untrack).not.toBeNull();
  });

  it("wirft cancelled vor dem Fenster, ohne das Modell aufzurufen", async () => {
    const { model, calls } = fakeModel();
    let stop = false;
    trackWindows(model, 3, () => undefined, () => stop);
    await model.generate("a");
    stop = true;
    await expect(model.generate("b")).rejects.toThrow("cancelled");
    expect(calls).toEqual(["a"]);
  });

  it("die Rücknahme stellt das ursprüngliche generate wieder her", async () => {
    const { model } = fakeModel();
    const original = model.generate;
    const untrack = trackWindows(model, 1, () => undefined, () => false);
    expect(model.generate).not.toBe(original);
    untrack?.();
    expect(model.generate).toBe(original);
  });

  it("Fehler des Modells laufen durch, ohne Meldung", async () => {
    const seen: number[] = [];
    const model = { generate: async (): Promise<never> => { throw new Error("boom"); } };
    trackWindows(model, 1, (d) => seen.push(d), () => false);
    await expect(model.generate()).rejects.toThrow("boom");
    expect(seen).toEqual([]);
  });

  it("ohne generate (Bibliothek geändert) null und nichts verändert", () => {
    expect(trackWindows(undefined, 1, () => undefined, () => false)).toBeNull();
    expect(trackWindows({}, 1, () => undefined, () => false)).toBeNull();
  });
});
