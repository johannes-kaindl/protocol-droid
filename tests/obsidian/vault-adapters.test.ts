import { describe, expect, it, vi } from "vitest";
import { TFile } from "obsidian";
import { toPatchSet, vaultNotes } from "../../src/obsidian/vault-notes";
import { VaultBinaryStore } from "../../src/obsidian/vault-binary-store";
import { meetingFrontmatter } from "../../src/core/meeting";

/** Eine Instanz des (Mock-)TFile ohne dessen Konstruktor: die echten Typen kennen kein Argument. */
const fakeFile = (path: string): TFile => Object.assign(Object.create(TFile.prototype) as TFile, { path });

describe("VaultBinaryStore", () => {
  it("reicht Pfade normalisiert an den Adapter und liefert für einen fehlenden Ordner eine leere Liste", async () => {
    const adapter = {
      exists: vi.fn(async (p: string) => p === "Root"),
      list: vi.fn(async () => ({ files: ["Root/a"], folders: ["Root/b"] })),
      mkdir: vi.fn(async () => undefined),
      writeBinary: vi.fn(async () => undefined),
      readBinary: vi.fn(async () => new ArrayBuffer(1)),
      remove: vi.fn(async () => undefined),
      rmdir: vi.fn(async () => undefined),
    };
    const store = new VaultBinaryStore(adapter as never);
    expect(await store.list("Root/")).toEqual({ files: ["Root/a"], folders: ["Root/b"] });
    expect(await store.list("Fehlt")).toEqual({ files: [], folders: [] });
    await store.mkdir("//Root/.recording-parts");
    expect(adapter.mkdir).toHaveBeenCalledWith("Root/.recording-parts");
    await store.rmdir("Root/x/", true);
    expect(adapter.rmdir).toHaveBeenCalledWith("Root/x", true);
  });
});

describe("vaultNotes", () => {
  it("toPatchSet: null und boolean als Literal, Listen und Zahlen unverändert, Objekte verweigert", () => {
    expect(toPatchSet({ a: null, b: true, c: 25, d: "14:55", e: ["x"] })).toEqual({
      a: { literal: "null" }, b: { literal: "true" }, c: 25, d: "14:55", e: ["x"],
    });
    expect(() => toPatchSet({ s: {} })).toThrow(/unsupported/);
  });

  it("createNote legt den Körper an und setzt das Frontmatter über processFrontMatter", async () => {
    const file = fakeFile("R/M/M.md");
    const fm: Record<string, unknown> = {};
    const app = {
      vault: { create: vi.fn(async () => file) },
      fileManager: { processFrontMatter: vi.fn(async (_f: unknown, cb: (x: Record<string, unknown>) => void) => cb(fm)) },
    };
    const data = meetingFrontmatter({ start: new Date(2026, 10, 2, 14, 30), title: "M", announced: true, audio: [] });
    await vaultNotes(app as never).createNote("R/M/M.md", data, "body");
    expect(app.vault.create).toHaveBeenCalledWith("R/M/M.md", "body");
    expect(fm).toEqual(data);
  });

  it("updateFrontmatter schreibt audio als Blockliste mit Anführungszeichen und end als Uhrzeit, der Rest bleibt", async () => {
    const file = fakeFile("R/M/M.md");
    let text = "---\ntype: meeting\nend: null\nduration_min: null\naudio: []\nspeakers: {}\n---\nbody\n";
    const app = {
      vault: {
        getAbstractFileByPath: vi.fn(() => file),
        process: vi.fn(async (_f: unknown, fn: (t: string) => string) => (text = fn(text))),
      },
    };
    await vaultNotes(app as never).updateFrontmatter("R/M/M.md", { audio: ["[[R/M/aufnahme.webm]]"], end: "14:55", duration_min: 25 });
    expect(text).toBe('---\ntype: meeting\nend: 14:55\nduration_min: 25\naudio:\n  - "[[R/M/aufnahme.webm]]"\nspeakers: {}\n---\nbody\n');
  });

  it("updateFrontmatter meldet eine fehlende Notiz", async () => {
    const app = { vault: { getAbstractFileByPath: () => null } };
    await expect(vaultNotes(app as never).updateFrontmatter("x.md", { a: 1 })).rejects.toThrow(/not found/);
  });
});
