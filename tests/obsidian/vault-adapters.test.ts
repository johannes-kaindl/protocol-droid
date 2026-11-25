import { describe, expect, it, vi } from "vitest";
import { TFile } from "obsidian";
import { toPatchSet, vaultNotes } from "../../src/obsidian/vault-notes";
import { VaultBinaryStore } from "../../src/obsidian/vault-binary-store";
import { meetingFrontmatter } from "../../src/core/meeting";
import { parseFrontmatter } from "../../src/vendor/kit/frontmatter";
import { patchFrontmatter } from "../../src/vendor/kit/frontmatter-patch";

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
  it("toPatchSet: null als Literal, Wahrheitswert, Listen und Zahlen unverändert (rawToFmValue des Kits), Objekte verweigert", () => {
    expect(toPatchSet({ a: null, b: true, c: 25, d: "14:55", e: ["x"], f: "Besprechung 14:55" })).toEqual({
      a: { literal: "null" }, b: true, c: 25, d: "14:55", e: ["x"], f: "Besprechung 14:55",
    });
    expect(() => toPatchSet({ s: {} })).toThrow(/unsupported/);
    expect(() => toPatchSet({ s: [{}] })).toThrow(/unsupported/);
  });

  it("end wird bei beiden Schreibwegen als Text gelesen: Obsidians Leser (YAML 1.1) läse unquotet 14:55 als Zahl 895", () => {
    // Gemessen 2026-11-03 an Obsidian 1.15.0 (js-yaml-Int-Typ mit Sexagesimal-Regex). Das Anlegen über processFrontMatter quotet selbst; das Ändern
    // geht durch patchFrontmatter, das seit obsidian-kit 0.108.0 die Sexagesimalform quotet (vorher schrieb protocol-droid die Anführungszeichen selbst).
    const text = "---\ntype: meeting\nend: null\n---\nbody\n";
    for (const zeit of ["09:05", "1:02:03", "14:55"]) {
      const r = patchFrontmatter(text, { set: toPatchSet({ end: zeit }), protect: [] });
      expect(r.ok && r.content).toBe(`---\ntype: meeting\nend: "${zeit}"\n---\nbody\n`);
    }
    // Text, der keine Uhrzeit ist, bleibt blank.
    const r = patchFrontmatter(text, { set: toPatchSet({ end: "12:30pm" }), protect: [] });
    expect(r.ok && r.content).toBe("---\ntype: meeting\nend: 12:30pm\n---\nbody\n");
  });

  it("createNote legt den Körper an und setzt das Frontmatter über processFrontMatter", async () => {
    const file = fakeFile("R/M/M.md");
    const fm: Record<string, unknown> = {};
    const app = {
      vault: {
        create: vi.fn(async () => file),
        getAbstractFileByPath: () => null,
        adapter: { exists: vi.fn(async (p: string) => !p.endsWith(".md")), mkdir: vi.fn(async () => undefined) },
      },
      fileManager: { processFrontMatter: vi.fn(async (_f: unknown, cb: (x: Record<string, unknown>) => void) => cb(fm)) },
    };
    const data = meetingFrontmatter({ start: new Date(2026, 10, 2, 14, 30), title: "M", announced: true, audio: [] });
    const ref = await vaultNotes(app as never).createNote("R/M/M.md", data, "body");
    expect(app.vault.create).toHaveBeenCalledWith("R/M/M.md", "body");
    expect(fm).toEqual(data);
    expect(ref.path()).toBe(file.path);
  });

  it("createNote geht über den Kit-Baustein: die Richtlinie des filename-sanitizer gilt, ein Fehler beim Anlegen wirft mit Pfad", async () => {
    const created: string[] = [];
    const app = {
      plugins: { plugins: { "filename-sanitizer": { api: { version: 1, sanitizeName: (name: string) => ({ name: name.replace("#", "-"), changed: true, hits: [] }), checkName: () => ({ valid: true, hits: [] }) } } } },
      vault: {
        create: vi.fn(async (p: string) => { created.push(p); return fakeFile(p); }),
        getAbstractFileByPath: () => null,
        adapter: { exists: vi.fn(async (p: string) => !p.endsWith(".md")), mkdir: vi.fn(async () => undefined) },
      },
      fileManager: { processFrontMatter: vi.fn(async () => undefined) },
    };
    const notes = vaultNotes(app as never);
    expect((await notes.createNote("R/M#1/M#1.md", {}, "b")).path()).toBe("R/M#1/M-1.md");
    expect(created).toEqual(["R/M#1/M-1.md"]);
    expect(notes.safeFolderName("M#1")).toBe("M-1");
    app.vault.create = vi.fn(async () => { throw new Error("disk full"); });
    await expect(notes.createNote("R/X/X.md", {}, "b")).rejects.toThrow(/note could not be created: R\/X\/X\.md \(disk full\)/);
  });

  it("updateFrontmatter schreibt audio als Blockliste mit Anführungszeichen und end als Uhrzeit, der Rest bleibt", async () => {
    const file = fakeFile("R/M/M.md");
    let text = "---\ntype: meeting\nend: null\nduration_min: null\naudio: []\nspeakers: {}\n---\nbody\n";
    const app = {
      vault: {
        getFileByPath: vi.fn(() => file),
        process: vi.fn(async (_f: unknown, fn: (t: string) => string) => (text = fn(text))),
      },
    };
    await vaultNotes(app as never).updateFrontmatter("R/M/M.md", { audio: ["[[R/M/aufnahme.webm]]"], end: "14:55", duration_min: 25 });
    expect(text).toBe('---\ntype: meeting\nend: "14:55"\nduration_min: 25\naudio:\n  - "[[R/M/aufnahme.webm]]"\nspeakers: {}\n---\nbody\n');
  });

  it("updateFrontmatter schreibt einen Text mit Zeilenumbruch gequotet mit Escape, der Rest der Notiz bleibt byte-gleich (Datenfix obsidian-kit 0.96.0)", async () => {
    const file = fakeFile("R/M/M.md");
    let text = "---\ntype: meeting\ntitle: alt\n---\nbody\n";
    const app = {
      vault: {
        getFileByPath: vi.fn(() => file),
        process: vi.fn(async (_f: unknown, fn: (t: string) => string) => (text = fn(text))),
      },
    };
    await vaultNotes(app as never).updateFrontmatter("R/M/M.md", { title: "Zeile eins\nZeile zwei" });
    expect(text).toBe('---\ntype: meeting\ntitle: "Zeile eins\\nZeile zwei"\n---\nbody\n');
    expect(parseFrontmatter(text).data.title).toBe("Zeile eins\nZeile zwei");
  });

  it("updateFrontmatter meldet eine fehlende Notiz", async () => {
    const app = { vault: { getFileByPath: () => null } };
    await expect(vaultNotes(app as never).updateFrontmatter("x.md", { a: 1 })).rejects.toThrow(/not found/);
  });
});
