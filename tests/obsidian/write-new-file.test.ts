import { describe, expect, it } from "vitest";
import { writeNewFile, type NewFileAdapter } from "../../src/obsidian/write-new-file";

function fake(over: Partial<NewFileAdapter> = {}) {
  const files = new Map<string, string>();
  const adapter: NewFileAdapter = {
    exists: async (p) => files.has(p),
    write: async (p, d) => { files.set(p, d); },
    rename: async (a, b) => { if (files.has(b)) throw new Error("Destination file already exists!"); const d = files.get(a); if (d === undefined) throw new Error("no source"); files.delete(a); files.set(b, d); },
    remove: async (p) => { files.delete(p); },
    ...over,
  };
  return { files, adapter };
}

describe("writeNewFile", () => {
  it("schreibt über .tmp und lässt nur die fertige Datei zurück", async () => {
    const { files, adapter } = fake();
    await writeNewFile(adapter, "M/transkript.json", "{}\n");
    expect([...files.keys()]).toEqual(["M/transkript.json"]);
    expect(files.get("M/transkript.json")).toBe("{}\n");
  });
  it("ein Abbruch beim Schreiben hinterlässt weder Ziel noch .tmp", async () => {
    const { files, adapter } = fake({ write: async (p, d) => { files.set(p, d.slice(0, 1)); throw new Error("app killed"); } });
    await expect(writeNewFile(adapter, "M/transkript.json", "{...}")).rejects.toThrow("app killed");
    expect(files.size).toBe(0);
  });
  it("scheitert das Umbenennen, bleibt das Ziel unberührt und die .tmp ist weg", async () => {
    const { files, adapter } = fake({ rename: async () => { throw new Error("rename failed"); } });
    await expect(writeNewFile(adapter, "M/transkript.json", "{}")).rejects.toThrow("rename failed");
    expect(files.has("M/transkript.json")).toBe(false);
    expect(files.has("M/transkript.json.tmp")).toBe(false);
  });
  it("Gegenprobe: ein vorhandenes Ziel wird nicht überschrieben", async () => {
    const { files, adapter } = fake();
    files.set("M/transkript.json", "alt");
    await expect(writeNewFile(adapter, "M/transkript.json", "neu")).rejects.toThrow("exists already");
    expect(files.get("M/transkript.json")).toBe("alt");
    expect([...files.keys()]).toEqual(["M/transkript.json"]);
  });
});
