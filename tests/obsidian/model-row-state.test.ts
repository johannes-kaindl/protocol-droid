import { describe, expect, it } from "vitest";
import { modelRowState, type DownloadState } from "../../src/obsidian/models-controller";
import type { AssetStatus } from "../../src/vendor/code-kit/asset-store";
import { modelRowActions } from "../../src/vendor/kit-obsidian/model-row";

const TEXT = { size: "1 MB", removeBlocked: "gesperrt", progress: (d: number, t: number) => `${d}/${t}`, failed: (m: string) => `x: ${m}` };

function state(status: AssetStatus, run: DownloadState = { status: "idle" }, workRunning = false) {
  return modelRowState({ state: () => run, statusOf: () => status }, "vad", { ...TEXT, workRunning });
}

describe("modelRowState", () => {
  it("Status wird Phase, Laden mit Größe, bereit mit Entfernen", () => {
    expect(modelRowActions(state("missing"))).toEqual(["download"]);
    expect(state("missing").size).toBe("1 MB");
    expect(modelRowActions(state("partial"))).toEqual(["resume", "remove"]);
    expect(modelRowActions(state("complete"))).toEqual(["remove"]);
  });

  it("eigenes Laden zeigt Fortschritt und Abbrechen", () => {
    const s = state("partial", { status: "running", setId: "vad", done: 3, total: 9 });
    expect(s).toMatchObject({ phase: "loading", done: 3, total: 9, detail: "3/9" });
    expect(modelRowActions(s)).toEqual(["abort"]);
  });

  it("fremdes Laden sperrt die Knöpfe dieser Zeile", () => {
    expect(state("missing", { status: "running", setId: "runtime", done: 0, total: 0 }).otherBusy).toBe(true);
    expect(state("missing").otherBusy).toBe(false);
  });

  it("Fehler bietet Erneut versuchen, Entfernen nur mit Dateien", () => {
    const run: DownloadState = { status: "failed", setId: "vad", message: "boom" };
    expect(state("partial", run)).toMatchObject({ phase: "error", message: "x: boom" });
    expect(modelRowActions(state("partial", run))).toEqual(["retry", "remove"]);
    expect(modelRowActions(state("missing", run))).toEqual(["retry"]);
  });

  it("Aufnahme oder Lauf sperren Entfernen mit Grund, Laden bleibt frei", () => {
    expect(state("complete", { status: "idle" }, true).removeBlocked).toBe("gesperrt");
    expect(state("partial", { status: "idle" }, true).removeBlocked).toBe("gesperrt");
    expect(state("missing", { status: "idle" }, true).removeBlocked).toBeUndefined();
    expect(state("complete").removeBlocked).toBeUndefined();
  });
});
