import { describe, expect, it, vi } from "vitest";
import { importAudio, type ImportDeps } from "../../src/obsidian/import";
import { parseRecordingLog } from "../../src/core/recording-log";
import { importableFiles, importErrorText } from "../../src/obsidian/import-ui";
import { t } from "../../src/i18n/strings";
import { createMeetingFolder } from "../../src/obsidian/meeting-folder";
import type { BinaryStore } from "../../src/vendor/code-kit/chunk-journal";
import { DESKTOP_IMPORT_LIMIT, type ImportLimit } from "../../src/core/import-limit";

const bytes = (...v: number[]): ArrayBuffer => new Uint8Array(v).buffer;
const MODIFIED = new Date(2026, 10, 3, 9, 15).getTime();

function setup(over: { decode?: ImportDeps["decode"]; failWrite?: RegExp; existing?: string[]; vaultFile?: boolean; limit?: ImportLimit; size?: number; content?: ArrayBuffer } = {}) {
  const files = new Map<string, ArrayBuffer>();
  const dirs = new Set<string>(over.existing ?? []);
  const notes = new Map<string, Record<string, unknown>>();
  const discarded: string[] = [];
  const store: BinaryStore = {
    exists: async (p) => files.has(p) || dirs.has(p),
    mkdir: async (p) => { dirs.add(p); },
    writeBinary: async (p, d) => { if (over.failWrite?.test(p) === true) throw new Error(`disk full: ${p}`); files.set(p, d.slice(0)); },
    readBinary: async (p) => { const d = files.get(p); if (d === undefined) throw new Error(`no ${p}`); return d.slice(0); },
    list: async () => ({ files: [], folders: [] }),
    remove: async (p) => { files.delete(p); },
    rmdir: async (p) => { for (const k of [...files.keys()]) if (k.startsWith(`${p}/`)) files.delete(k); dirs.delete(p); },
  };
  const source = over.content ?? bytes(1, 2, 3, 4);
  files.set("Eingang/Vorstand.m4a", source.slice(0));
  const decode = over.decode ?? (async (b: ArrayBuffer) => { new Uint8Array(b).fill(0); return { samples: new Float32Array(16000 * 90), sampleRate: 16000 }; }); // 90 s, verbraucht den Puffer
  const deps: ImportDeps = {
    readBinary: (p) => store.readBinary(p),
    stat: async (p) => (files.has(p) ? { mtime: MODIFIED, ...(over.size === undefined ? {} : { size: over.size }) } : null),
    limit: over.limit ?? DESKTOP_IMPORT_LIMIT,
    decode,
    async createMeeting(base, frontmatter) {
      const made = await createMeetingFolder(
        { store, createNote: async (path, fm) => { notes.set(path, fm); files.set(path, new ArrayBuffer(0)); return { path: () => path }; } },
        "Protocol Droid", base, frontmatter, "body",
      );
      return { folder: made.folder, notePath: made.notePath };
    },
    async discardMeeting(c) { discarded.push(c.notePath); notes.delete(c.notePath); files.delete(c.notePath); await store.rmdir(c.folder, true); },
    writeBinary: (p, d) => store.writeBinary(p, d),
    writeText: (p, t) => store.writeBinary(p, new TextEncoder().encode(t).buffer),
  };
  return { files, dirs, notes, discarded, deps, source };
}

const FOLDER = "Protocol Droid/2026-11-03 0915 Vorstand";

describe("importAudio", () => {
  it("importAudio kopiert, lässt die quelle unberührt und legt notiz mit source import an", async () => {
    const e = setup();
    const res = await importAudio({ kind: "vault", path: "Eingang/Vorstand.m4a" }, e.deps);
    expect(res).toEqual({ notePath: `${FOLDER}/2026-11-03 0915 Vorstand.md` });
    expect([...new Uint8Array(e.files.get(`${FOLDER}/aufnahme.m4a`) as ArrayBuffer)]).toEqual([1, 2, 3, 4]); // das Original, nicht der verbrauchte Probepuffer
    expect([...new Uint8Array(e.files.get("Eingang/Vorstand.m4a") as ArrayBuffer)]).toEqual([1, 2, 3, 4]); // Quelle unberührt
    const fm = e.notes.get(`${FOLDER}/2026-11-03 0915 Vorstand.md`);
    expect(fm).toMatchObject({
      source: "import", type: "meeting", date: "2026-11-03", start: "09:15", end: "09:16", duration_min: 2, recording_announced: false,
      audio: [`[[${FOLDER}/aufnahme.m4a]]`],
    });
  });

  it("importAudio schreibt aufnahme.json mit einem segment", async () => {
    const e = setup();
    await importAudio({ kind: "vault", path: "Eingang/Vorstand.m4a" }, e.deps);
    const log = parseRecordingLog(new TextDecoder().decode(e.files.get(`${FOLDER}/aufnahme.json`)));
    expect(log).toEqual({
      schema: "protocol-droid/recording", version: 1, startedAt: new Date(MODIFIED).toISOString(), source: "import",
      segments: [{ file: "aufnahme.m4a", mime: "audio/mp4", bytes: 4 }], events: [],
    });
  });

  it("importAudio legt bei vorhandenem ordnernamen einen neuen an", async () => {
    const e = setup({ existing: ["Protocol Droid", FOLDER] });
    const res = await importAudio({ kind: "vault", path: "Eingang/Vorstand.m4a" }, e.deps);
    expect(res).toEqual({ notePath: `${FOLDER}-2/2026-11-03 0915 Vorstand-2.md` });
    expect(e.files.has(`${FOLDER}-2/aufnahme.m4a`)).toBe(true);
    expect(e.files.has(`${FOLDER}/aufnahme.m4a`)).toBe(false); // der vorhandene Ordner bleibt unberührt
  });

  it("import vom gerät nimmt name, änderungszeit und bytes aus der Datei", async () => {
    const e = setup();
    const res = await importAudio({ kind: "file", name: "Memo.WAV", modified: new Date(MODIFIED), bytes: bytes(7, 8) }, e.deps);
    expect(res).toEqual({ notePath: "Protocol Droid/2026-11-03 0915 Memo/2026-11-03 0915 Memo.md" });
    expect(e.files.has("Protocol Droid/2026-11-03 0915 Memo/aufnahme.wav")).toBe(true);
  });

  it("import lehnt nicht dekodierbare datei ab und legt nichts an", async () => {
    const e = setup({ decode: async () => { throw new Error("EncodingError: Unable to decode audio data"); } });
    const before = new Set(e.files.keys());
    const res = await importAudio({ kind: "vault", path: "Eingang/Vorstand.m4a" }, e.deps);
    expect(res).toMatchObject({ error: "undecodable" });
    expect((res as { detail: string }).detail).toContain("Vorstand.m4a");
    expect(new Set(e.files.keys())).toEqual(before);
    expect([...e.dirs]).toEqual([]);
    expect(e.notes.size).toBe(0);
  });

  it("import lehnt leeres Audio ab und legt nichts an", async () => {
    const e = setup({ decode: async () => ({ samples: new Float32Array(0), sampleRate: 16000 }) });
    expect(await importAudio({ kind: "vault", path: "Eingang/Vorstand.m4a" }, e.deps)).toMatchObject({ error: "undecodable" });
    expect(e.notes.size).toBe(0);
  });

  it("import lehnt mov und mp4 ab, ohne zu dekodieren", async () => {
    const decode = vi.fn();
    const e = setup({ decode });
    e.files.set("Eingang/Clip.mov", bytes(1));
    expect(await importAudio({ kind: "vault", path: "Eingang/Clip.mov" }, e.deps)).toEqual({ error: "unsupported", detail: ".mov" });
    expect(decode).not.toHaveBeenCalled();
    expect(e.notes.size).toBe(0);
  });

  it("fehlende Quelle im Vault meldet die Datei", async () => {
    const e = setup();
    expect(await importAudio({ kind: "vault", path: "Eingang/weg.m4a" }, e.deps)).toEqual({ error: "undecodable", detail: "Eingang/weg.m4a: file not found" });
  });

  it("scheitert das Schreiben der Audiodatei, wird der angelegte Ordner samt Notiz wieder weggeräumt", async () => {
    const e = setup({ failWrite: /aufnahme\.m4a$/ });
    const res = await importAudio({ kind: "vault", path: "Eingang/Vorstand.m4a" }, e.deps);
    expect(res).toMatchObject({ error: "write-failed" });
    expect(e.discarded).toEqual([`${FOLDER}/2026-11-03 0915 Vorstand.md`]);
    expect(e.dirs.has(FOLDER)).toBe(false);
    expect(e.files.has("Eingang/Vorstand.m4a")).toBe(true);
  });

  it("scheitert das Anlegen der Notiz, bleibt die Quelle und der Fehler ist write-failed", async () => {
    const e = setup();
    e.deps.createMeeting = async () => { throw new Error("vault closed"); };
    expect(await importAudio({ kind: "vault", path: "Eingang/Vorstand.m4a" }, e.deps)).toEqual({ error: "write-failed", detail: "vault closed" });
  });
});

describe("import-ui Helfer", () => {
  it("importableFiles nimmt nur Audio-Endungen (ohne Beachtung der Schreibung), sortiert nach Pfad", () => {
    const f = (path: string) => ({ path, extension: path.slice(path.lastIndexOf(".") + 1) });
    expect(importableFiles([f("b.MP3"), f("a.m4a"), f("c.md"), f("d.mov"), f("e.png")]).map((x) => x.path)).toEqual(["a.m4a", "b.MP3"]);
  });

  it("importErrorText nennt das Detail", () => {
    expect(importErrorText({ error: "undecodable", detail: "x.m4a: kaputt" })).toContain("x.m4a: kaputt");
  });

  it("importErrorText hängt bei unbekannter Dauer den Satz der Oberflächensprache an, sonst nicht", () => {
    const mit = importErrorText({ error: "too-large", detail: "x.webm: 31 MB > 30 MB", durationUnknown: true });
    expect(mit).toContain("x.webm: 31 MB > 30 MB");
    expect(mit).toContain(t("import.durationUnknown"));
    expect(importErrorText({ error: "too-large", detail: "x.webm: 31 MB > 30 MB" })).not.toContain(t("import.durationUnknown"));
  });
});

/** Eine WAV mit echten Datenbytes; die Byterate ist klein gewählt (8 B/s), damit eine "lange" Datei im Test wenige KB groß bleibt. */
function wavBytes(seconds: number, byteRate = 8): ArrayBuffer {
  const data = Math.round(seconds * byteRate);
  const head = new Uint8Array(44);
  const dv = new DataView(head.buffer);
  head.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
  dv.setUint32(4, 36 + data, true);
  head.set([..."WAVEfmt "].map((c) => c.charCodeAt(0)), 8);
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 16000, true); dv.setUint32(28, byteRate, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  head.set([..."data"].map((c) => c.charCodeAt(0)), 36);
  dv.setUint32(40, data, true);
  const out = new Uint8Array(44 + data);
  out.set(head, 0);
  return out.buffer;
}

describe("importAudio: Längen- und Größengrenze vor dem Dekodieren", () => {
  const limit: ImportLimit = { maxMin: 90, maxBytes: 1000, maxBytesNoDuration: 1000 };

  it("eine zu lange WAV wird abgelehnt, ohne dass dekodiert oder etwas angelegt wird", async () => {
    const decode = vi.fn(async () => ({ samples: new Float32Array(16000), sampleRate: 16000 }));
    const e = setup({ limit: { maxMin: 90, maxBytes: 1_000_000, maxBytesNoDuration: 1_000_000 }, content: wavBytes(91 * 60), decode });
    const r = await importAudio({ kind: "vault", path: "Eingang/Vorstand.m4a" }, e.deps);
    expect(r).toMatchObject({ error: "too-long" });
    expect((r as { detail: string }).detail).toContain("91 min > 90 min");
    expect(decode).not.toHaveBeenCalled();
    expect([...e.files.keys()]).toEqual(["Eingang/Vorstand.m4a"]); // nur die Quelle, unberührt
    expect(e.notes.size).toBe(0);
  });
  it("Gegenprobe: dieselbe Datei knapp unter der Grenze wird importiert", async () => {
    const e = setup({ limit: { maxMin: 90, maxBytes: 1_000_000, maxBytesNoDuration: 1_000_000 }, content: wavBytes(89 * 60) });
    expect(await importAudio({ kind: "vault", path: "Eingang/Vorstand.m4a" }, e.deps)).toHaveProperty("notePath");
  });
  it("eine zu große Datei wird nach stat abgelehnt, bevor sie gelesen wird", async () => {
    const e = setup({ limit, size: 5000 });
    const read = vi.spyOn(e.deps, "readBinary");
    const r = await importAudio({ kind: "vault", path: "Eingang/Vorstand.m4a" }, e.deps);
    expect(r).toMatchObject({ error: "too-large" });
    expect(read).not.toHaveBeenCalled();
  });
  it("ohne Dauer im Container (hier nur vier Bytes) entscheidet allein die Größe; eine Datei vom Gerät wird ebenso geprüft", async () => {
    const e = setup({ limit: { maxMin: 90, maxBytes: 3, maxBytesNoDuration: 3 } });
    const r = await importAudio({ kind: "file", name: "x.mp3", modified: new Date(MODIFIED), bytes: bytes(1, 2, 3, 4) }, e.deps);
    expect(r).toMatchObject({ error: "too-large" });
    expect(importErrorText(r as Extract<typeof r, { error: string }>)).toMatch(/nichts angelegt|nothing was created/);
  });
});
