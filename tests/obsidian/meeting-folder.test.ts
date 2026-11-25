import { describe, expect, it } from "vitest";
import { createMeetingFolder } from "../../src/obsidian/meeting-folder";
import type { BinaryStore } from "../../src/vendor/code-kit/chunk-journal";

/** Nur `exists` und `mkdir` zählen; `raceOn` lässt den ersten mkdir dieses Ordners werfen, nachdem ein paralleler Aufruf ihn angelegt hat. */
function fakeStore(raceOn?: string) {
  const dirs = new Set<string>();
  const made: string[] = [];
  let raced = false;
  const store = {
    exists: async (p: string) => dirs.has(p),
    mkdir: async (p: string) => {
      if (p === raceOn && !raced) { raced = true; dirs.add(p); throw new Error(`exists: ${p}`); }
      dirs.add(p); made.push(p);
    },
  } as unknown as BinaryStore;
  return { store, made, dirs };
}
const deps = (store: BinaryStore) => ({ store, createNote: async (path: string) => ({ path: () => path }) });

describe("createMeetingFolder: Ordnerkette des Wurzelordners (ensureDir des code-kit 0.88.0)", () => {
  it("legt jede fehlende Ebene von oben nach unten an, auch bei führendem Schrägstrich der Einstellung", async () => {
    const { store, made } = fakeStore();
    const r = await createMeetingFolder(deps(store), "/Meetings/2026/Vorstand", "M", () => ({}), "b");
    expect(made).toEqual(["Meetings", "Meetings/2026", "Meetings/2026/Vorstand", "Meetings/2026/Vorstand/M"]);
    expect(r.folder).toBe("Meetings/2026/Vorstand/M");
  });

  it("ein mkdir, das wirft, weil ein paralleler Aufruf den Ordner gerade angelegt hat, ist kein Fehler", async () => {
    const { store, dirs } = fakeStore("Meetings/2026");
    const r = await createMeetingFolder(deps(store), "Meetings/2026", "M", () => ({}), "b");
    expect(dirs.has("Meetings/2026")).toBe(true);
    expect(r.folder).toBe("Meetings/2026/M");
  });

  it("ein belegter Name wird nummeriert wie im Kit (` 2`), die Notiz heißt wie ihr Ordner, safeFolderName gilt vor der Suche", async () => {
    const { store, dirs } = fakeStore();
    dirs.add("R"); dirs.add("R/M-x");
    const seen: string[] = [];
    const r = await createMeetingFolder(
      { store, safeFolderName: (n) => n.replace("#", "-"), createNote: async (path: string) => { seen.push(path); return { path: () => path }; } },
      "R", "M#x", () => ({}), "b",
    );
    expect(r.folder).toBe("R/M-x 2");
    expect(seen).toEqual(["R/M-x 2/M-x 2.md"]);
    expect(r.notePath).toBe("R/M-x 2/M-x 2.md");
  });
});
