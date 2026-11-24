import { describe, expect, it, vi } from "vitest";
import {
  RecordingSession,
  recoverAll,
  type RecordingSessionDeps,
  type SessionView,
} from "../../src/obsidian/recording-session";
import { findUnfinished, JOURNAL_DIR, openJournal, type BinaryStore } from "../../src/vendor/code-kit/chunk-journal";
import { parseRecordingLog, RECORDING_LOG_FILE } from "../../src/core/recording-log";
import { findUnfinishedIn } from "../../src/vendor/code-kit/chunk-journal";
import { recoverAllIn, recoveryRoots } from "../../src/obsidian/recovery";
import { RECORDER_BITS_PER_SECOND, RECORDER_MIME_PREFERENCE } from "../../src/obsidian/recording-session";
import { RecordingPanel, savedNotePath } from "../../src/obsidian/recording-panel";
import { makeFakeEl } from "../vendor/kit/obsidian-mock";
import type { RecorderDeps } from "../../src/vendor/code-kit/recorder";

// Fakes statt Browser und Vault: Speicher im RAM (Form wie Obsidians DataAdapter), Rekorder-Umgebung nach code-kit tests/recorder.test.ts.

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};
const bytes = (...v: number[]): ArrayBuffer => new Uint8Array(v).buffer;
const arr = (b: ArrayBuffer | undefined): number[] => (b === undefined ? [] : [...new Uint8Array(b)]);

class MemStore implements BinaryStore {
  files = new Map<string, ArrayBuffer>();
  dirs = new Set<string>();
  failWrite: RegExp | null = null;
  async exists(p: string): Promise<boolean> { return this.files.has(p) || this.dirs.has(p); }
  async mkdir(p: string): Promise<void> { this.dirs.add(p); }
  async writeBinary(p: string, d: ArrayBuffer): Promise<void> {
    if (this.failWrite?.test(p) === true) throw new Error(`disk full: ${p}`);
    this.files.set(p, d.slice(0));
  }
  async readBinary(p: string): Promise<ArrayBuffer> {
    const d = this.files.get(p);
    if (d === undefined) throw new Error(`no such file: ${p}`);
    return d.slice(0);
  }
  async list(dir: string): Promise<{ files: string[]; folders: string[] }> {
    const prefix = dir === "" ? "" : `${dir}/`;
    const direct = (p: string): boolean => p.startsWith(prefix) && p.length > prefix.length && !p.slice(prefix.length).includes("/");
    return { files: [...this.files.keys()].filter(direct), folders: [...this.dirs].filter(direct) };
  }
  async remove(p: string): Promise<void> { this.files.delete(p); }
  async rmdir(p: string, recursive: boolean): Promise<void> {
    const prefix = `${p}/`;
    const inside = [...this.files.keys()].filter((f) => f.startsWith(prefix));
    if (inside.length > 0 && !recursive) throw new Error(`not empty: ${p}`);
    for (const f of inside) this.files.delete(f);
    for (const d of [...this.dirs]) if (d === p || d.startsWith(prefix)) this.dirs.delete(d);
  }
}

/** Pfade wie Obsidians `normalizePath` (Obsidian 1.15.0, aus der app.asar gelesen): Schrägstriche kollabieren, führende und schließende weg, NFC; die Wurzel ist "/". */
const obsNormalize = (p: string): string => {
  let o = p.replace(/([\\/])+/g, "/").replace(/(^\/+|\/+$)/g, "");
  if (o === "") o = "/";
  return o.normalize("NFC");
};
/** Wie `VaultBinaryStore` über einem Adapter: jeder Pfad geht durch die Normalisierung; die Wurzel "/" listet wie "". */
class NormStore implements BinaryStore {
  constructor(readonly inner: MemStore) {}
  private n(p: string): string { const o = obsNormalize(p); return o === "/" ? "" : o; }
  exists(p: string): Promise<boolean> { return this.inner.exists(this.n(p)); }
  mkdir(p: string): Promise<void> { return this.inner.mkdir(this.n(p)); }
  writeBinary(p: string, d: ArrayBuffer): Promise<void> { return this.inner.writeBinary(this.n(p), d); }
  readBinary(p: string): Promise<ArrayBuffer> { return this.inner.readBinary(this.n(p)); }
  list(p: string): Promise<{ files: string[]; folders: string[] }> { return this.inner.list(this.n(p)); }
  remove(p: string): Promise<void> { return this.inner.remove(this.n(p)); }
  rmdir(p: string, r: boolean): Promise<void> { return this.inner.rmdir(this.n(p), r); }
}

class FakeTrack {
  readyState: "live" | "ended" = "live";
  muted = false;
  onended: (() => void) | null = null;
  private readonly handlers = new Map<string, Set<() => void>>();
  addEventListener(type: string, fn: () => void): void { (this.handlers.get(type) ?? this.handlers.set(type, new Set()).get(type) as Set<() => void>).add(fn); }
  removeEventListener(type: string, fn: () => void): void { this.handlers.get(type)?.delete(fn); }
  listeners(type: string): number { return this.handlers.get(type)?.size ?? 0; }
  stop(): void { this.readyState = "ended"; }
  end(): void { this.readyState = "ended"; this.onended?.(); }
  /** iOS: Aufnahme-Dienst unterbrochen (App-Wechsel, Anruf). */
  mute(): void { this.muted = true; this.handlers.get("mute")?.forEach((f) => f()); }
  unmute(): void { this.muted = false; this.handlers.get("unmute")?.forEach((f) => f()); }
}
class FakeStream {
  track = new FakeTrack();
  getTracks(): FakeTrack[] { return [this.track]; }
  getAudioTracks(): FakeTrack[] { return [this.track]; }
}
let supported = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
class FakeRecorder {
  static isTypeSupported(t: string): boolean { return supported.includes(t); }
  mimeType: string;
  state: "inactive" | "recording" | "paused" = "inactive";
  tail: Blob | null = null;
  ondataavailable: ((ev: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(readonly stream: FakeStream, readonly options: { mimeType: string; audioBitsPerSecond?: number }) { this.mimeType = options.mimeType; }
  start(): void { this.state = "recording"; }
  pause(): void { this.state = "paused"; }
  resume(): void { this.state = "recording"; }
  stop(): void {
    this.state = "inactive";
    setTimeout(() => { if (this.tail) this.ondataavailable?.({ data: this.tail }); this.onstop?.(); }, 0);
  }
  emit(...v: number[]): void { this.ondataavailable?.({ data: new Blob([new Uint8Array(v)]) }); }
}
class FakeCtx {
  sampleRate = 48000;
  state = "running";
  analyser = { fftSize: 2048, level: 0.25, getFloatTimeDomainData(a: Float32Array): void { a.fill(this.level); } };
  createMediaStreamSource(): { connect(): void } { return { connect: () => undefined }; }
  createAnalyser(): FakeCtx["analyser"] { return this.analyser; }
  async resume(): Promise<void> { return; }
  async close(): Promise<void> { return; }
}

function setup(over: { getUserMedia?: () => Promise<unknown>; mp4?: boolean; keepScreenOn?: boolean; wakeLockAvailable?: boolean; root?: string; norm?: boolean; wakeDelay?: Promise<void>; noteFails?: boolean; vad?: import("../../src/obsidian/recording-session").LiveVad; micProcessing?: "browser" | "off" } = {}) {
  supported = over.mp4 === true ? ["audio/mp4"] : ["audio/webm;codecs=opus", "audio/webm"];
  const mem = new MemStore();
  const store: BinaryStore & Partial<MemStore> = over.norm === true ? Object.assign(new NormStore(mem), { files: mem.files, dirs: mem.dirs }) as never : mem;
  const streams: FakeStream[] = [];
  const recorders: FakeRecorder[] = [];
  const ctx = new FakeCtx();
  const clock = { t: 1000, date: new Date(2026, 10, 2, 14, 30, 0) };
  const intervals = new Map<number, () => void>();
  let nextId = 1;
  const audioContexts = { n: 0 };
  const getUserMedia = vi.fn(over.getUserMedia ?? (async () => { const s = new FakeStream(); streams.push(s); return s; }));
  class Rec extends FakeRecorder {
    constructor(s: FakeStream, o: { mimeType: string; audioBitsPerSecond?: number }) { super(s, o); recorders.push(this); }
  }
  const recorderDeps = {
    getUserMedia,
    MediaRecorderCtor: Rec as unknown as typeof MediaRecorder,
    createAudioContext: () => { audioContexts.n++; return ctx; },
    setInterval: (fn: () => void) => { const id = nextId++; intervals.set(id, fn); return id; },
    clearInterval: (id: number) => { intervals.delete(id); },
    now: () => clock.t,
  } as unknown as RecorderDeps;

  const notes = new Map<string, { frontmatter: Record<string, unknown>; body: string }>();
  const createGate = { wait: null as Promise<void> | null };
  const noteRefs: { p: string }[] = [];
  const removedNotes: string[] = [];
  const remembered: string[] = [];
  const wake = { requested: 0, released: 0 };
  const deps: RecordingSessionDeps = {
    store,
    recorderDeps,
    now: () => new Date(clock.date),
    async createNote(path, frontmatter, body) {
      if (createGate.wait) await createGate.wait;
      notes.set(obsNormalize(path), { frontmatter, body });
      mem.files.set(obsNormalize(path), new ArrayBuffer(0));
      const ref = { p: obsNormalize(path) };
      noteRefs.push(ref);
      return { path: () => ref.p };
    },
    async removeNote(note) {
      removedNotes.push(note.path());
      notes.delete(obsNormalize(note.path()));
      mem.files.delete(obsNormalize(note.path()));
    },
    rememberRoot: (root) => { remembered.push(root); },
    ...(over.vad !== undefined ? { liveVad: over.vad } : {}),
    async updateFrontmatter(path, patch) {
      if (over.noteFails === true) throw new Error("note not found");
      const n = notes.get(obsNormalize(path));
      if (n === undefined) throw new Error(`no note ${path}`);
      Object.assign(n.frontmatter, patch);
    },
    async wakeLock() {
      if (over.wakeLockAvailable === false) return null;
      wake.requested++;
      if (over.wakeDelay) await over.wakeDelay;
      return { release: async () => { wake.released++; } };
    },
  };
  const session = new RecordingSession(deps, () => ({ rootFolder: over.root ?? "Protocol Droid", keepScreenOn: over.keepScreenOn ?? true, ...(over.micProcessing !== undefined ? { micProcessing: over.micProcessing } : {}) }));
  const views: SessionView[] = [];
  session.subscribe((v) => views.push(v));
  const last = (): SessionView => views[views.length - 1] as SessionView;
  return {
    removedNotes, remembered,
    /** Der Nutzer benennt die Notiz um: die Datei bleibt dieselbe, ihr Pfad ändert sich. */
    renameNote(from: string, to: string) {
      const ref = noteRefs.find((r) => r.p === obsNormalize(from));
      const n = notes.get(obsNormalize(from));
      if (ref === undefined || n === undefined) throw new Error(`no note ${from}`);
      notes.delete(obsNormalize(from)); notes.set(obsNormalize(to), n);
      mem.files.delete(obsNormalize(from)); mem.files.set(obsNormalize(to), new ArrayBuffer(0));
      ref.p = obsNormalize(to);
    },
    store: store as MemStore, mem, deps, session, notes, recorders, streams, getUserMedia, audioContexts, wake, createGate, ctx, views, last,
    advance(ms: number) { clock.t += ms; clock.date = new Date(clock.date.getTime() + ms); },
    frame(dtMs: number) { clock.t += dtMs; clock.date = new Date(clock.date.getTime() + dtMs); for (const fn of [...intervals.values()]) fn(); },
    folder: "Protocol Droid/2026-11-02 1430 Sitzung",
  };
}

const START = (e: ReturnType<typeof setup>): Promise<void> => e.session.start("Sitzung", true);

describe("RecordingSession", () => {
  it("start meldet verweigerte berechtigung und legt nichts an", async () => {
    const e = setup({ getUserMedia: async () => { throw Object.assign(new Error("denied"), { name: "NotAllowedError" }); } });
    await START(e);
    await settle();
    expect(e.last().model.state).toBe("failed");
    expect(e.last().model.error).toMatch(/^permission-denied/);
    expect(e.store.dirs.size).toBe(0);
    expect(e.store.files.size).toBe(0);
    expect(e.notes.size).toBe(0);
    expect(e.wake.requested).toBe(0);
  });

  it("start ohne unterstütztes Format meldet unsupported und öffnet kein Mikrofon", async () => {
    const e = setup();
    supported = [];
    await START(e);
    expect(e.last().model.error).toMatch(/^unsupported/);
    expect(e.getUserMedia).not.toHaveBeenCalled();
  });

  it("schreibfehler stoppt die aufnahme und behält die teile", async () => {
    const e = setup();
    await START(e);
    const rec = e.recorders[0] as FakeRecorder;
    rec.emit(1, 2, 3);
    await settle();
    e.store.failWrite = /\.(part|webm)$/;
    rec.emit(4, 5);
    await settle();
    const v = e.last();
    expect(v.model.state).toBe("failed");
    expect(v.model.error).toMatch(/^write-failed/);
    expect(rec.state).toBe("inactive");
    expect(await findUnfinished(e.store, "Protocol Droid")).toEqual([e.folder]);
    e.store.failWrite = null;
    const res = await recoverAll(e.deps, "Protocol Droid");
    expect(res).toHaveLength(1);
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 2, 3]);
  });

  it("entladen während der aufnahme hinterlässt ein wiederherstellbares journal", async () => {
    const e = setup();
    await START(e);
    const rec = e.recorders[0] as FakeRecorder;
    rec.emit(1, 2);
    rec.tail = new Blob([new Uint8Array([3])]);
    await e.session.unload();
    expect(rec.state).toBe("inactive");
    expect(e.last().model.state).toBe("idle");
    expect(await findUnfinished(e.store, "Protocol Droid")).toEqual([e.folder]);
    const res = await recoverAll(e.deps, "Protocol Droid");
    expect(res).toEqual([{ folder: e.folder, files: [`${e.folder}/aufnahme.webm`] }]);
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 2, 3]);
    expect(await e.store.exists(`${e.folder}/${JOURNAL_DIR}`)).toBe(false);
    // das stop-Ereignis aus dem Manifest des Kits kommt in der Notiz an (hält die Kopplung an manifest.json fest)
    expect(e.notes.get(`${e.folder}/2026-11-02 1430 Sitzung.md`)?.frontmatter["end"]).toBe("14:30");
  });

  it("track-ende und fortsetzen ergeben aufnahme.webm und aufnahme-2.webm", async () => {
    const e = setup();
    await START(e);
    (e.recorders[0] as FakeRecorder).emit(1);
    await settle();
    (e.streams[0] as FakeStream).track.end();
    await settle();
    expect(e.last().model.state).toBe("interrupted");
    await e.session.resume();
    await settle();
    expect(e.last().model.state).toBe("recording");
    expect(e.last().model.segment).toBe(2);
    (e.recorders[1] as FakeRecorder).emit(2);
    await settle();
    await e.session.stop();
    expect(e.last().model.state).toBe("done");
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1]);
    expect(arr(e.store.files.get(`${e.folder}/aufnahme-2.webm`))).toEqual([2]);
  });

  it("zweiter start während laufender aufnahme ist wirkungslos", async () => {
    const e = setup();
    const a = START(e);
    const b = START(e);
    await Promise.all([a, b]);
    await e.session.start("Sitzung", true);
    expect(e.getUserMedia).toHaveBeenCalledTimes(1);
    expect(e.notes.size).toBe(1);
    expect(e.last().model.state).toBe("recording");
  });

  it("stop ergänzt audio, end und duration_min im frontmatter", async () => {
    const e = setup();
    await START(e);
    (e.recorders[0] as FakeRecorder).emit(9);
    await settle();
    e.advance(25 * 60000);
    await e.session.stop();
    const note = e.notes.get(`${e.folder}/2026-11-02 1430 Sitzung.md`);
    expect(note?.frontmatter["audio"]).toEqual([`[[${e.folder}/aufnahme.webm]]`]);
    expect(note?.frontmatter["end"]).toBe("14:55");
    expect(note?.frontmatter["duration_min"]).toBe(25);
    expect(e.last().model.state).toBe("done");
  });

  it("mp4-aufnahme wird als .m4a abgelegt", async () => {
    const e = setup({ mp4: true });
    await START(e);
    (e.recorders[0] as FakeRecorder).emit(7);
    await settle();
    await e.session.stop();
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.m4a`))).toEqual([7]);
  });

  it("qualitätsbefunde erreichen die abonnenten", async () => {
    const e = setup();
    await START(e);
    e.ctx.analyser.level = 0;
    for (let i = 0; i < 50; i++) e.frame(100);
    expect(e.last().quality?.active).toContain("silent");
    expect(e.last().model.elapsedMs).toBeGreaterThanOrEqual(4000);
  });

  it("recoverAll stellt eine abgebrochene aufnahme wieder her", async () => {
    const e = setup();
    await START(e);
    (e.recorders[0] as FakeRecorder).emit(1, 2);
    await settle();
    // Absturz: kein unload, die Sitzung ist weg; eine neue Sitzung (neuer Start von Obsidian) findet das Journal.
    const res = await recoverAll(e.deps, "Protocol Droid");
    expect(res).toEqual([{ folder: e.folder, files: [`${e.folder}/aufnahme.webm`] }]);
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 2]);
    expect(e.notes.get(`${e.folder}/2026-11-02 1430 Sitzung.md`)?.frontmatter["audio"]).toEqual([`[[${e.folder}/aufnahme.webm]]`]);
    expect(await findUnfinished(e.store, "Protocol Droid")).toEqual([]);
  });

  // — Zusatztests aus den Rulings (R1, R4, R8, R11, R12, no-audio) —

  it("start ruft den Rekorder synchron auf (iOS-Nutzeraktivierung)", () => {
    const e = setup();
    void START(e);
    expect(e.audioContexts.n).toBe(1);
    expect(e.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("ein Chunk vor der Segmentanlage geht nicht verloren", async () => {
    const e = setup();
    let release!: () => void;
    e.createGate.wait = new Promise<void>((r) => { release = r; });
    const started = START(e);
    await settle();
    (e.recorders[0] as FakeRecorder).emit(5, 6); // Notiz wird noch angelegt
    await settle();
    release();
    await started;
    await settle();
    await e.session.stop();
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([5, 6]);
  });

  it("stop ohne Audiodaten meldet no-audio sichtbar", async () => {
    const e = setup();
    await START(e);
    await e.session.stop();
    expect(e.last().model.state).toBe("failed");
    expect(e.last().model.error).toBe("no-audio");
  });

  it("Rückkehr in den Vordergrund fordert den Wake Lock neu an, öffnet aber kein Mikrofon", async () => {
    const e = setup();
    await START(e);
    expect(e.wake.requested).toBe(1);
    await e.session.handleVisibility(true);
    expect(e.wake.requested).toBe(2);
    expect(e.wake.released).toBe(1);
    expect(e.getUserMedia).toHaveBeenCalledTimes(1);
    await e.session.stop();
    expect(e.wake.released).toBe(2);
  });

  describe("App-Wechsel (iPhone): Track stumm, Seite verdeckt", () => {
    it("Rückkehr nach stummem Track bucht eine Unterbrechung und schließt den Rekorder", async () => {
      const e = setup();
      await START(e);
      const rec = e.recorders[0] as FakeRecorder;
      rec.emit(1, 2);
      await settle();
      const track = (e.streams[0] as FakeStream).track;
      await e.session.handleVisibility(false);
      track.mute();
      track.unmute(); // iOS meldet „unmute“ oft schon vor der Rückkehr; die Lücke bleibt
      await e.session.handleVisibility(true);
      await settle();
      expect(e.last().model.state).toBe("interrupted");
      expect(rec.state).toBe("inactive");
      const manifest = JSON.parse(new TextDecoder().decode(e.store.files.get(`${e.folder}/${JOURNAL_DIR}/manifest.json`))) as { events: { kind: string }[] };
      expect(manifest.events.map((x) => x.kind)).toContain("interrupted");
    });

    it("ein noch stummer Track bei der Rückkehr zählt ebenso", async () => {
      const e = setup();
      await START(e);
      await settle();
      (e.streams[0] as FakeStream).track.mute();
      await e.session.handleVisibility(true);
      await settle();
      expect(e.last().model.state).toBe("interrupted");
    });

    it("beendeter Track bei der Rückkehr zählt ebenso", async () => {
      const e = setup();
      await START(e);
      await settle();
      (e.streams[0] as FakeStream).track.readyState = "ended";
      await e.session.handleVisibility(true);
      await settle();
      expect(e.last().model.state).toBe("interrupted");
    });

    it("Rückkehr ohne Auffälligkeit lässt die Aufnahme laufen", async () => {
      const e = setup();
      await START(e);
      await settle();
      await e.session.handleVisibility(false);
      await e.session.handleVisibility(true);
      await settle();
      expect(e.last().model.state).toBe("recording");
      expect((e.recorders[0] as FakeRecorder).state).toBe("recording");
    });

    it("nach der Buchung kann fortgesetzt werden und der Merker ist zurückgesetzt", async () => {
      const e = setup();
      await START(e);
      await settle();
      (e.streams[0] as FakeStream).track.mute();
      await e.session.handleVisibility(true);
      await settle();
      await e.session.resume();
      await settle();
      expect(e.last().model.state).toBe("recording");
      await e.session.handleVisibility(true);
      await settle();
      expect(e.last().model.state).toBe("recording"); // neuer Track, nichts gesehen
      expect((e.streams[0] as FakeStream).track.listeners("mute")).toBe(0);
    });

    it("Stopp im Fenster, in dem der Rekorder noch ausläuft, verliert den letzten Chunk nicht", async () => {
      const e = setup();
      await START(e);
      const rec = e.recorders[0] as FakeRecorder;
      rec.emit(1);
      rec.tail = new Blob([new Uint8Array([9])]);
      await settle();
      (e.streams[0] as FakeStream).track.mute();
      const visible = e.session.handleVisibility(true); // beginnt, den Rekorder zu beenden
      await e.session.stop(); // Nutzer tippt noch im selben Augenblick auf Stopp
      await visible;
      await settle();
      expect(e.last().model.state).toBe("done");
      expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 9]);
    });

    it("nach dem Fortsetzen hört die Sitzung am neuen Track mit", async () => {
      const e = setup();
      await START(e);
      await settle();
      (e.streams[0] as FakeStream).track.mute();
      await e.session.handleVisibility(true);
      await settle();
      await e.session.resume();
      await settle();
      const second = (e.streams[1] as FakeStream).track;
      expect(second.listeners("mute")).toBe(1);
      second.mute();
      await e.session.handleVisibility(true);
      await settle();
      expect(e.last().model.state).toBe("interrupted");
    });

    it("Pause und Fortsetzen setzen den Merker zurück, wenn der Track wieder spricht", async () => {
      const e = setup();
      await START(e);
      await settle();
      const track = (e.streams[0] as FakeStream).track;
      e.session.pause();
      await settle();
      track.mute();
      track.unmute();
      e.session.pause(); // bleibt paused (kein Zustandswechsel), nur zur Klarheit
      await e.session.resume();
      await settle();
      expect(e.last().model.state).toBe("recording");
      await e.session.handleVisibility(true);
      await settle();
      expect(e.last().model.state).toBe("recording");
    });

    it("pausiert: ein stummer Track ist kein Befund", async () => {
      const e = setup();
      await START(e);
      await settle();
      e.session.pause();
      await settle();
      (e.streams[0] as FakeStream).track.mute();
      await e.session.handleVisibility(true);
      await settle();
      expect(e.last().model.state).toBe("paused");
    });
  });

  it("startFromDraft nimmt den Titel des Entwurfs (Befehl und Panel teilen ihn) und benennt danach Ordner und Notiz", async () => {
    const e = setup();
    e.session.setDraft({ title: "  Test Mac ", announced: true });
    expect(e.session.getDraft()).toEqual({ title: "  Test Mac ", announced: true });
    await e.session.startFromDraft();
    await settle();
    expect(e.last().folder).toBe("Protocol Droid/2026-11-02 1430 Test Mac");
    expect(e.notes.get("Protocol Droid/2026-11-02 1430 Test Mac/2026-11-02 1430 Test Mac.md")?.frontmatter["recording_announced"]).toBe(true);
  });

  it("ohne Titel im Entwurf heißt die Besprechung „Besprechung“", async () => {
    const e = setup();
    await e.session.startFromDraft();
    await settle();
    expect(e.last().folder).toBe("Protocol Droid/2026-11-02 1430 Besprechung");
  });

  it("ohne keepScreenOn kein Wake Lock", async () => {
    const e = setup({ keepScreenOn: false });
    await START(e);
    await e.session.handleVisibility(true);
    expect(e.wake.requested).toBe(0);
  });

  it("zweite Besprechung gleicher Minute und gleichen Titels bekommt einen eigenen Ordner", async () => {
    const e = setup();
    await START(e);
    (e.recorders[0] as FakeRecorder).emit(1);
    await settle();
    await e.session.stop();
    await e.session.start("Sitzung", true);
    expect(e.last().folder).toBe(`${e.folder}-2`);
    expect(e.notes.has(`${e.folder}-2/2026-11-02 1430 Sitzung-2.md`)).toBe(true);
  });

  it("recoverAll: Wiederherstellung ohne Manifest schnüffelt den Container (mp4 wird .m4a)", async () => {
    const e = setup();
    const dir = "Protocol Droid/2026-11-02 1500 Alt";
    e.store.dirs.add("Protocol Droid");
    e.store.dirs.add(dir);
    e.store.dirs.add(`${dir}/${JOURNAL_DIR}`);
    // 4 Bytes beliebig, dann „ftyp“ — der Kopf eines MP4
    e.store.files.set(`${dir}/${JOURNAL_DIR}/1-1.part`, bytes(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2));
    const res = await recoverAll(e.deps, "Protocol Droid");
    // Das Audio ist da; die Notiz fehlt in diesem Aufbau, und das sagt die Meldung (P4 B6), statt still zu bleiben.
    expect(res).toEqual([{ folder: dir, files: [`${dir}/aufnahme.m4a`], error: expect.stringMatching(/^note-update-failed: .*aufnahme\.m4a/) as string }]);
    expect(e.store.files.has(`${dir}/aufnahme.m4a`)).toBe(true);
  });

  it("recoverAll: ein Manifest mit unbekanntem Mime lässt die Endung aus dem Container nehmen (mp4-Kopf wird .m4a, nicht .webm)", async () => {
    const e = setup();
    const dir = "Protocol Droid/2026-11-02 1500 Unbekannt";
    e.store.dirs.add("Protocol Droid");
    e.store.dirs.add(dir);
    const journal = await openJournal(e.store, dir, () => new Date("2026-11-02T15:00:00Z"));
    const segment = await journal.beginSegment("application/octet-stream", 0);
    await journal.appendPart(segment, bytes(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2));
    const res = await recoverAll(e.deps, "Protocol Droid");
    expect(res.map((r) => r.files)).toEqual([[`${dir}/aufnahme.m4a`]]);
    expect(e.store.files.has(`${dir}/aufnahme.m4a`)).toBe(true);
    expect(e.store.files.has(`${dir}/aufnahme.webm`)).toBe(false);
  });

  it("recoverAll: ein kaputter Ordner blockiert die anderen nicht und meldet no-audio", async () => {
    const e = setup();
    e.store.dirs.add("Protocol Droid");
    e.store.dirs.add("Protocol Droid/leer");
    e.store.dirs.add(`Protocol Droid/leer/${JOURNAL_DIR}`);
    e.store.dirs.add("Protocol Droid/gut");
    e.store.dirs.add(`Protocol Droid/gut/${JOURNAL_DIR}`);
    e.store.files.set(`Protocol Droid/gut/${JOURNAL_DIR}/1-1.part`, bytes(0x1a, 0x45, 0xdf, 0xa3, 1));
    const res = await recoverAll(e.deps, "Protocol Droid");
    expect(res.find((r) => r.folder === "Protocol Droid/leer")?.error).toBe("no-audio");
    expect(res.find((r) => r.folder === "Protocol Droid/gut")?.files).toEqual(["Protocol Droid/gut/aufnahme.webm"]);
  });

  // — Befunde der Task-Prüfung (I1–I4) —

  it("Stopp und Neustart während der Berechtigungsabfrage öffnen genau ein lebendes Mikrofon (I1)", async () => {
    const answers: ((s: FakeStream) => void)[] = [];
    const streams: FakeStream[] = [];
    const e = setup({ getUserMedia: () => new Promise((res) => { answers.push((s) => { streams.push(s); res(s); }); }) });
    const first = START(e); // Abfrage 1 offen
    await e.session.stop();
    const second = START(e); // Nutzer startet erneut, solange Abfrage 1 offen ist
    answers[0]?.(new FakeStream());
    await settle();
    answers[1]?.(new FakeStream());
    await Promise.all([first, second]);
    await settle();
    expect(e.last().model.state).toBe("recording");
    const live = streams.filter((s) => s.track.readyState === "live");
    expect(live).toHaveLength(1);
    live[0]?.track.end(); // das Mikrofon der laufenden Aufnahme fällt weg: es muss bemerkt werden
    await settle();
    expect(e.last().model.state).toBe("interrupted");
  });

  it("Stopp beim Fortsetzen hängt nicht hinter der offenen Berechtigungsabfrage (Segment ≥ 1)", async () => {
    let calls = 0;
    const first = new FakeStream();
    let answerSecond!: (s: FakeStream) => void;
    const e = setup({
      getUserMedia: () => {
        calls++;
        return calls === 1 ? Promise.resolve(first) : new Promise((res) => { answerSecond = (s) => res(s); });
      },
    });
    await START(e);
    (e.recorders[0] as FakeRecorder).emit(1, 2);
    await settle();
    first.track.end(); // Mikrofon weg: Unterbrechung
    await settle();
    expect(e.last().model.state).toBe("interrupted");
    void e.session.resume(); // Abfrage 2 bleibt offen
    await settle();
    expect(e.last().model.state).toBe("starting");
    await e.session.stop(); // darf nicht auf die Antwort warten
    await settle();
    expect(e.last().model.state).toBe("done");
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 2]);
    const late = new FakeStream();
    answerSecond(late); // die späte Antwort öffnet nichts mehr
    await settle();
    expect(e.last().model.state).not.toBe("recording");
    expect(late.track.readyState).toBe("ended"); // das spät geöffnete Mikrofon ist wieder zu
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 2]);
  });

  it("ein Schreibfehler im Nachlauf des Stopps wird nicht als „gespeichert“ gemeldet (I2)", async () => {
    const e = setup();
    await START(e);
    const rec = e.recorders[0] as FakeRecorder;
    rec.emit(1, 2, 3);
    await settle();
    rec.tail = new Blob([new Uint8Array([4])]);
    e.store.failWrite = /\.part$/;
    await e.session.stop();
    expect(e.last().model.state).toBe("failed");
    expect(e.last().model.error).toMatch(/^write-failed/);
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 2, 3]); // die Datei existiert, das Ende fehlt
  });

  it("start während des Zusammensetzens der vorigen Aufnahme ist wirkungslos (I3)", async () => {
    const e = setup();
    await START(e);
    const rec = e.recorders[0] as FakeRecorder;
    rec.emit(1);
    await settle();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const read = e.store.readBinary.bind(e.store);
    e.store.readBinary = async (p: string) => { await gate; return read(p); };
    e.store.failWrite = /\.part$/;
    rec.emit(2); // Schreibfehler -> failed, close-recorder/finalize laufen
    await settle();
    expect(e.last().model.state).toBe("failed");
    const before = e.getUserMedia.mock.calls.length;
    await e.session.start("Zweite", false);
    expect(e.getUserMedia.mock.calls.length).toBe(before);
    e.store.failWrite = null;
    release();
    await settle();
    expect(e.notes.get(`${e.folder}/2026-11-02 1430 Sitzung.md`)?.frontmatter["audio"]).toEqual([`[[${e.folder}/aufnahme.webm]]`]);
  });

  it("recoverAll lässt den Ordner der laufenden Aufnahme unangetastet (I4)", async () => {
    const e = setup();
    await START(e);
    const rec = e.recorders[0] as FakeRecorder;
    rec.emit(1);
    await settle();
    expect(e.session.activeFolder()).toBe(e.folder);
    expect(await recoverAll(e.deps, "Protocol Droid", [e.session.activeFolder()])).toEqual([]);
    rec.emit(2);
    await settle();
    await e.session.stop();
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 2]);
    expect(e.session.activeFolder()).toBeNull();
  });

  // — Befunde des Schluss-Reviews (I-1 bis I-5, M1, M2) —

  it("Wurzelordner „/“ und Titel in NFD: recoverAll lässt die laufende Aufnahme in Ruhe (I-1)", async () => {
    for (const [root, title] of [["/", "Sitzung"], ["Protocol Droid", "Mu\u0308ller"]] as const) {
      const e = setup({ root, norm: true });
      await e.session.start(title, true);
      (e.recorders[0] as FakeRecorder).emit(1, 2);
      await settle();
      const found = await findUnfinished(e.store, root);
      expect(found).toHaveLength(1);
      expect(e.session.isActive(found[0] as string)).toBe(true);
      expect(await recoverAll(e.deps, root, [e.session.activeFolder()])).toEqual([]);
      (e.recorders[0] as FakeRecorder).emit(3);
      await settle();
      await e.session.stop();
      expect(e.last().model.state).toBe("done");
      expect(arr(e.mem.files.get(`${found[0]}/aufnahme.webm`))).toEqual([1, 2, 3]);
    }
  });

  it("nach gescheitertem Zusammensetzen gibt die Sitzung den Ordner frei, und recoverAll stellt ihn wieder her (I-4)", async () => {
    const e = setup();
    await START(e);
    const rec = e.recorders[0] as FakeRecorder;
    rec.emit(1, 2, 3);
    await settle();
    e.store.failWrite = /\.(part|webm)$/;
    rec.emit(4);
    await settle();
    expect(e.last().model.state).toBe("failed");
    expect(e.session.activeFolder()).toBeNull();
    e.store.failWrite = null;
    const res = await recoverAll(e.deps, "Protocol Droid", [e.session.activeFolder()]);
    expect(res).toHaveLength(1);
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 2, 3]);
  });

  it("scheitert nur die Notiz, ist das Audio gespeichert und die Meldung sagt es (I-5)", async () => {
    const e = setup({ noteFails: true });
    await START(e);
    (e.recorders[0] as FakeRecorder).emit(1, 2);
    await settle();
    await e.session.stop();
    expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 2]);
    expect(e.last().model.state).toBe("failed");
    expect(e.last().model.error).toMatch(/^note-update-failed: /);
    expect(e.last().model.error).toContain(`${e.folder}/aufnahme.webm`);
    expect(await findUnfinished(e.store, "Protocol Droid")).toEqual([]);
  });

  it("ein Wake Lock, der erst nach dem Stopp eintrifft, wird gleich freigegeben (M1)", async () => {
    let release!: () => void;
    const e = setup({ wakeDelay: new Promise<void>((r) => { release = r; }) });
    await START(e);
    (e.recorders[0] as FakeRecorder).emit(1);
    await settle();
    await e.session.stop();
    release();
    await settle();
    expect(e.wake.requested).toBe(1);
    expect(e.wake.released).toBe(1);
  });

  it("Rückkehr in den Vordergrund bucht einen ohne Ereignis beendeten Rekorder als Unterbrechung (I-2)", async () => {
    const e = setup();
    await START(e);
    (e.recorders[0] as FakeRecorder).emit(1);
    await settle();
    // der Rekorder ist zu Ende, ohne der Sitzung ein Ereignis gemeldet zu haben (Seite eingefroren): `stop()` des Handles ohne Sitzung
    await (e.session as unknown as { handle: { stop(): Promise<void> } }).handle.stop();
    expect(e.last().model.state).toBe("recording");
    await e.session.handleVisibility(true);
    await settle();
    expect(e.last().model.state).toBe("interrupted");
  });
});

describe("RecordingSession — Plan 2, Aufgabe 7", () => {
  const logOf = (e: ReturnType<typeof setup>): ReturnType<typeof parseRecordingLog> => {
    const raw = e.store.files.get(`${e.folder}/${RECORDING_LOG_FILE}`);
    return raw === undefined ? null : parseRecordingLog(new TextDecoder().decode(raw));
  };

  describe("aufnahme.json", () => {
    it("zusammensetzen schreibt aufnahme.json mit segmenten und ereignissen vor dem löschen des journals", async () => {
      const e = setup();
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1, 2, 3);
      await settle();
      let logBeforeDelete: boolean | null = null;
      const check = (p: string): void => {
        if (logBeforeDelete === null && (p.endsWith(".part") || p.endsWith(JOURNAL_DIR))) logBeforeDelete = e.store.files.has(`${e.folder}/${RECORDING_LOG_FILE}`);
      };
      const remove = e.store.remove.bind(e.store);
      const rmdir = e.store.rmdir.bind(e.store);
      e.store.remove = async (p: string) => { check(p); return remove(p); };
      e.store.rmdir = async (p: string, r: boolean) => { check(p); return rmdir(p, r); };
      await e.session.stop();
      expect(logBeforeDelete).toBe(true);
      const log = logOf(e);
      expect(log?.source).toBe("recording");
      expect(log?.startedAt).toBe(new Date(2026, 10, 2, 14, 30).toISOString());
      expect(log?.segments).toEqual([{ file: "aufnahme.webm", mime: "audio/webm;codecs=opus", bytes: 3 }]);
      expect(log?.events.map((x) => x.kind)).toEqual(["start", "segment", "stop"]);
      expect(await e.store.exists(`${e.folder}/${JOURNAL_DIR}`)).toBe(false);
    });

    it("zwei segmente stehen in reihenfolge, mit ihren dateinamen und bytes", async () => {
      const e = setup();
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1, 2);
      await settle();
      (e.streams[0] as FakeStream).track.end();
      await settle();
      await e.session.resume();
      await settle();
      (e.recorders[1] as FakeRecorder).emit(9);
      await settle();
      await e.session.stop();
      expect(logOf(e)?.segments.map((s) => [s.file, s.bytes])).toEqual([["aufnahme.webm", 2], ["aufnahme-2.webm", 1]]);
      expect(logOf(e)?.events.map((x) => x.kind)).toContain("interrupted");
    });

    it("wiederherstellung schreibt aufnahme.json aus dem manifest", async () => {
      const e = setup({ mp4: true });
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1, 2);
      await settle();
      await e.session.pause();
      await e.session.unload();
      await recoverAll(e.deps, "Protocol Droid");
      const log = logOf(e);
      expect(log?.segments).toEqual([{ file: "aufnahme.m4a", mime: "audio/mp4", bytes: 2 }]);
      expect(log?.events.map((x) => x.kind)).toEqual(["start", "segment", "pause", "stop", "recovered"]);
      expect(log?.startedAt).toBe(new Date(2026, 10, 2, 14, 30).toISOString());
    });

    it("vorhandene aufnahme.json wird nicht überschrieben (Zusammensetzen und Wiederherstellung)", async () => {
      const e = setup();
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1);
      await settle();
      const mine = new TextEncoder().encode(JSON.stringify({ schema: "protocol-droid/recording", version: 1, startedAt: "2020-01-01T00:00:00.000Z", source: "import", segments: [], events: [] })).buffer as ArrayBuffer;
      await e.store.writeBinary(`${e.folder}/${RECORDING_LOG_FILE}`, mine);
      await e.session.stop();
      expect(logOf(e)?.startedAt).toBe("2020-01-01T00:00:00.000Z");

      const f = setup();
      await START(f);
      (f.recorders[0] as FakeRecorder).emit(1);
      await settle();
      await f.store.writeBinary(`${f.folder}/${RECORDING_LOG_FILE}`, mine);
      await recoverAll(f.deps, "Protocol Droid");
      expect(logOf(f)?.startedAt).toBe("2020-01-01T00:00:00.000Z");
    });

    it("ein abgeschnittenes aufnahme.json wird ersetzt (P4 B5)", async () => {
      const e = setup();
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1);
      await settle();
      await e.store.writeBinary(`${e.folder}/${RECORDING_LOG_FILE}`, new TextEncoder().encode("{\"schema\": \"protocol-dr").buffer as ArrayBuffer);
      await recoverAll(e.deps, "Protocol Droid");
      expect(logOf(e)?.segments).toEqual([{ file: "aufnahme.webm", mime: "audio/webm;codecs=opus", bytes: 1 }]);
    });

    it("scheitert nur das Schreiben von aufnahme.json, ist das Audio trotzdem gespeichert und die Meldung sagt es", async () => {
      const e = setup();
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1, 2);
      await settle();
      e.store.failWrite = /aufnahme\.json$/;
      await e.session.stop();
      expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 2]);
      expect(e.last().model.state).toBe("done");
      expect(e.last().warning).toMatch(/^log-write-failed: /);
    });
  });

  describe("Reste aus Plan 1", () => {
    it("activeFolder gilt schon, während Ordner und Notiz angelegt werden (vor dem Journal)", async () => {
      const e = setup();
      let release!: () => void;
      e.createGate.wait = new Promise<void>((r) => { release = r; });
      const started = START(e);
      await settle(); // die Notiz wird gerade angelegt, das Journal gibt es noch nicht
      expect(e.session.activeFolder()).toBe(e.folder);
      expect(e.session.isActive(e.folder)).toBe(true);
      release();
      await started;
      await settle();
      expect(e.session.activeFolder()).toBe(e.folder);
    });

    it("Gegenprobe: scheitert das Anlegen, ist activeFolder danach wieder frei", async () => {
      const e = setup();
      e.deps.createNote = async () => { throw new Error("vault closed"); };
      await START(e);
      expect(e.session.activeFolder()).toBeNull();
    });

    it("entladen während createMeeting räumt leeres journal und leere notiz auf", async () => {
      const e = setup();
      let release!: () => void;
      e.createGate.wait = new Promise<void>((r) => { release = r; });
      void START(e);
      await settle(); // die Notiz wird gerade angelegt
      await e.session.unload();
      release();
      await settle();
      expect(e.last().model.state).toBe("idle");
      expect(e.removedNotes).toEqual([`${e.folder}/2026-11-02 1430 Sitzung.md`]);
      expect(await e.store.exists(`${e.folder}/${JOURNAL_DIR}`)).toBe(false);
      expect(await e.store.exists(e.folder)).toBe(false);
      expect(await findUnfinished(e.store, "Protocol Droid")).toEqual([]);
      expect(e.session.activeFolder()).toBeNull();
      expect((e.streams[0] as FakeStream).track.readyState).toBe("ended"); // das Mikrofon ist zu
    });

    it("scheitert das Anlegen der Notiz, bleibt kein Ordner zurück", async () => {
      const e = setup();
      e.deps.createNote = async () => { throw new Error("vault closed"); };
      await START(e);
      expect(e.last().model.state).toBe("failed");
      expect(await e.store.exists(e.folder)).toBe(false);
    });

    it("activeFolder ist nach finalize-fehler wieder frei", async () => {
      const e = setup({ noteFails: true });
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1);
      await settle();
      expect(e.session.activeFolder()).toBe(e.folder);
      await e.session.stop();
      expect(e.last().model.state).toBe("failed");
      expect(e.session.activeFolder()).toBeNull();

      const g = setup();
      await START(g);
      g.store.failWrite = /\.webm$/;
      (g.recorders[0] as FakeRecorder).emit(1);
      await settle();
      await g.session.stop();
      expect(g.last().model.error).toMatch(/^finalize-failed: /);
      expect(g.session.activeFolder()).toBeNull();
    });

    it("recoverAll nutzt readManifest und übersteht ungültiges startedAt", async () => {
      const e = setup();
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1, 2);
      await settle();
      const mpath = `${e.folder}/${JOURNAL_DIR}/manifest.json`;
      const manifest = JSON.parse(new TextDecoder().decode(e.store.files.get(mpath))) as { startedAt: string; events: { at: string; kind: string }[] };
      manifest.startedAt = "kaputt";
      manifest.events.push({ at: "auch kaputt", kind: "stop" });
      e.store.files.set(mpath, new TextEncoder().encode(JSON.stringify(manifest)).buffer as ArrayBuffer);
      const res = await recoverAll(e.deps, "Protocol Droid");
      expect(res).toEqual([{ folder: e.folder, files: [`${e.folder}/aufnahme.webm`] }]);
      expect(e.notes.get(`${e.folder}/2026-11-02 1430 Sitzung.md`)?.frontmatter["audio"]).toEqual([`[[${e.folder}/aufnahme.webm]]`]);
      expect(logOf(e)?.startedAt).toBe(new Date(2026, 10, 2, 14, 30).toISOString()); // Rückfall: jetzt
    });

    it("start bleibt während des zusammensetzens gesperrt und sagt warum", async () => {
      const e = setup();
      await START(e);
      const rec = e.recorders[0] as FakeRecorder;
      rec.emit(1);
      await settle();
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const read = e.store.readBinary.bind(e.store);
      e.store.readBinary = async (p: string) => { await gate; return read(p); };
      const stopping = e.session.stop();
      await settle();
      expect(e.last().model.state).toBe("finalizing");
      const before = e.getUserMedia.mock.calls.length;
      await e.session.start("Zweite", false);
      expect(e.getUserMedia.mock.calls.length).toBe(before);
      expect(e.last().warning).toBe("busy");
      release();
      await stopping;
      await settle();
      expect(e.last().model.state).toBe("done");
      expect(e.last().warning).toBeNull(); // nach dem Speichern ist der Hinweis erledigt
    });

    it("fehler eines abonnenten bleibt sichtbar und lässt finalizing nicht hängen (M10)", async () => {
      const e = setup();
      const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      e.session.subscribe(() => { throw new Error("panel kaputt"); });
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1);
      await settle();
      await e.session.stop();
      expect(e.last().model.state).toBe("done");
      expect(spy).toHaveBeenCalled();
      expect(String(spy.mock.calls[0]?.[0])).toContain("subscriber");
      spy.mockRestore();
    });

    it("fehler bei setAnnounced erscheint als meldung (M11)", async () => {
      const e = setup({ noteFails: true });
      await START(e);
      await e.session.setAnnounced(false);
      expect(e.last().warning).toMatch(/^announce-failed: /);
    });

    it("ordner mit offenem journal bleibt nach ordnerwechsel wiederherstellbar (M9)", async () => {
      const e = setup();
      await START(e);
      expect(e.remembered).toEqual(["Protocol Droid"]);
      (e.recorders[0] as FakeRecorder).emit(1);
      await settle();
      await e.session.unload();
      // Einstellung wechselt auf einen anderen Ordner: der alte bleibt in den gemerkten
      const roots = recoveryRoots("Neuer Ordner", e.remembered);
      expect(roots).toEqual(["Neuer Ordner", "Protocol Droid"]);
      expect(await findUnfinishedIn(e.store, roots)).toEqual([e.folder]);
      const res = await recoverAllIn(e.deps, roots);
      expect(res.map((r) => r.folder)).toEqual([e.folder]);
      expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1]);
    });

    it("recoverAll fragt den Schutz der laufenden Aufnahme je Ordner neu (P4 B4)", async () => {
      const e = setup();
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1);
      await settle();
      await e.session.unload();
      let asked = 0;
      const res = await recoverAll(e.deps, "Protocol Droid", () => { asked++; return [e.folder]; });
      expect(asked).toBeGreaterThan(0);
      expect(res).toEqual([]); // der geschützte Ordner bleibt liegen
      expect(await findUnfinished(e.store, "Protocol Droid")).toEqual([e.folder]);
    });

    it("recoveryRoots: normalisiert, ohne Doppelte, eingestellter Ordner zuerst", () => {
      expect(recoveryRoots("A/", ["A", "/B/", "B"])).toEqual(["A", "B"]);
      expect(recoveryRoots("A", undefined)).toEqual(["A"]);
    });

    it("nach gespeichert zeigt das panel einen link auf die notiz (M8)", async () => {
      const e = setup();
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1);
      await settle();
      expect(savedNotePath(e.last())).toBeNull(); // während der Aufnahme kein Link
      await e.session.stop();
      expect(savedNotePath(e.last())).toBe(`${e.folder}/2026-11-02 1430 Sitzung.md`);
    });

    it("notiz wird über die datei verfolgt, umbenennen während der aufnahme bricht audio nicht", async () => {
      const e = setup();
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1, 2);
      await settle();
      e.renameNote(`${e.folder}/2026-11-02 1430 Sitzung.md`, `${e.folder}/Umbenannt.md`);
      await e.session.stop();
      expect(e.last().model.state).toBe("done");
      expect(arr(e.store.files.get(`${e.folder}/aufnahme.webm`))).toEqual([1, 2]);
      expect(e.notes.get(`${e.folder}/Umbenannt.md`)?.frontmatter["audio"]).toEqual([`[[${e.folder}/aufnahme.webm]]`]);
      expect(savedNotePath(e.last())).toBe(`${e.folder}/Umbenannt.md`);
    });

    it("entwurf: titel und ankündigung werden nach ende der aufnahme zurückgesetzt", async () => {
      const e = setup();
      e.session.setDraft({ title: "Sitzung", announced: true });
      await e.session.startFromDraft();
      (e.recorders[0] as FakeRecorder).emit(1);
      await settle();
      expect(e.session.getDraft()).toEqual({ title: "Sitzung", announced: true }); // während der Aufnahme bleibt er
      await e.session.stop();
      expect(e.session.getDraft()).toEqual({ title: "", announced: false });
    });
  });

  describe("zwei Panels (Seitenleiste und Tab) teilen den Entwurf", () => {
    it("der zuletzt in irgendeinem Panel getippte Titel gilt, auch wenn im anderen Panel auf Start geklickt wird", async () => {
      const e = setup();
      const a = makeFakeEl();
      const b = makeFakeEl();
      new RecordingPanel(e.session, () => undefined).mount(a);
      new RecordingPanel(e.session, () => undefined).mount(b);
      const typed = (el: ReturnType<typeof makeFakeEl>, text: string): void => {
        const input = el.querySelector(".pd-title") as unknown as { value: string; dispatchEvent(ev: { type: string }): boolean };
        input.value = text;
        input.dispatchEvent({ type: "input" });
      };
      typed(a, "Erst in A");
      typed(b, "Zuletzt in B");
      expect((a.querySelector(".pd-title") as unknown as { value: string }).value).toBe("Zuletzt in B");
      a.querySelector(".pd-primary")?.click();
      await settle();
      expect([...e.notes.keys()].some((k) => k.includes("Zuletzt in B"))).toBe(true);
      expect([...e.notes.keys()].some((k) => k.includes("Erst in A"))).toBe(false);
    });
  });

  describe("Aufnahmeformat und Bitrate", () => {
    it("rekorder bekommt mimePreference mit audio/mp4 zuerst und 48 kbit/s", async () => {
      supported = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
      const e = setup();
      supported = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]; // setup() setzt die Liste neu
      await START(e);
      const rec = e.recorders[0] as FakeRecorder;
      expect(rec.mimeType).toBe("audio/mp4");
      expect(rec.options.audioBitsPerSecond).toBe(48000);
      expect(RECORDER_MIME_PREFERENCE[0]).toBe("audio/mp4");
      expect(RECORDER_MIME_PREFERENCE).toContain("audio/webm;codecs=opus");
      expect(RECORDER_BITS_PER_SECOND).toBe(48000);
    });

    it("fällt auf WebM zurück, wenn audio/mp4 fehlt; ohne jedes Format meldet start unsupported", async () => {
      const e = setup();
      await START(e);
      expect((e.recorders[0] as FakeRecorder).mimeType).toBe("audio/webm;codecs=opus");
      const f = setup();
      supported = [];
      await f.session.start("x", false);
      expect(f.last().model.error).toMatch(/^unsupported/);
    });
  });

  describe("Modell-VAD in der Aufnahme (Aufgabe 10)", () => {
    function fakeVad(enabled: boolean, verdict: { speech: boolean; ageMs: number } | null, now: () => number) {
      const calls = { start: 0, stop: 0, contexts: 0 };
      const starts: (boolean | undefined)[] = [];
      const unavailable: string[] = [];
      const ctx = new FakeCtx();
      const vad = {
        unavailable: (reason: string) => { unavailable.push(reason); },
        enabled: () => enabled,
        createAudioContext: () => { calls.contexts++; return ctx as unknown as AudioContext; },
        start: (opts?: { resume: boolean }) => { calls.start++; starts.push(opts?.resume); },
        feed: () => undefined,
        stop: () => { calls.stop++; },
        verdict: () => (verdict === null ? null : { speech: verdict.speech, at: now() - verdict.ageMs }),
      };
      return { vad, calls, ctx, unavailable, starts };
    }
    const speakingAfterFrames = async (e: ReturnType<typeof setup>): Promise<boolean | undefined> => {
      await START(e);
      for (let i = 0; i < 30; i++) e.frame(100);
      return e.last().quality?.speaking;
    };

    it("ein frisches vad-urteil ersetzt das energie-gate", async () => {
      const h: { e: ReturnType<typeof setup> | null } = { e: null };
      const now = (): number => h.e?.deps.now().getTime() ?? 0;
      const f = fakeVad(true, { speech: true, ageMs: 50 }, now);
      const e = setup({ vad: f.vad });
      h.e = e;
      // Ein gleichbleibender Pegel ist für das Energie-Gate keine Sprache (der Rauschboden folgt ihm); das Modell sagt Sprache
      expect(await speakingAfterFrames(e)).toBe(true);
      expect(f.calls.start).toBe(1);
      expect(f.calls.contexts).toBe(1); // der 16-kHz-Kontext kommt vom Baustein der VAD
      expect(e.audioContexts.n).toBe(0);
    });

    it("der erste Start ist keine Fortsetzung, das Öffnen nach einer Unterbrechung schon (Live-Text bleibt stehen, P6 k2)", async () => {
      const h: { e: ReturnType<typeof setup> | null } = { e: null };
      const now = (): number => h.e?.deps.now().getTime() ?? 0;
      const f = fakeVad(true, { speech: true, ageMs: 50 }, now);
      const e = setup({ vad: f.vad });
      h.e = e;
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1);
      await settle();
      (e.streams[0] as FakeStream).track.end(); // Unterbrechung
      await settle();
      await e.session.resume();
      await settle();
      expect(f.starts).toEqual([false, true]);
    });

    it("veraltete vad-entscheidung fällt auf das energie-gate zurück", async () => {
      const h: { e: ReturnType<typeof setup> | null } = { e: null };
      const now = (): number => h.e?.deps.now().getTime() ?? 0;
      const f = fakeVad(true, { speech: true, ageMs: 1000 }, now);
      const e = setup({ vad: f.vad });
      h.e = e;
      expect(await speakingAfterFrames(e)).toBe(false); // das alte Urteil „Sprache“ zählt nicht: das Energie-Gate entscheidet (hier: keine Sprache)
    });

    it("auf dem iPhone bleibt der rekorder ohne onPcm und 16-kHz-kontext", async () => {
      const h: { e: ReturnType<typeof setup> | null } = { e: null };
      const now = (): number => h.e?.deps.now().getTime() ?? 0;
      const f = fakeVad(false, { speech: true, ageMs: 0 }, now);
      const e = setup({ vad: f.vad });
      h.e = e;
      expect(await speakingAfterFrames(e)).toBe(false); // Energie-Gate; das Urteil des Modells wird nicht einmal gelesen
      expect(f.calls).toEqual({ start: 0, stop: 0, contexts: 0 });
      expect(e.audioContexts.n).toBe(1); // der Standardkontext
    });

    it("ein fehlender pcm-abgriff wird der vad gemeldet, die aufnahme läuft weiter", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const f = fakeVad(true, null, () => 0);
      const e = setup({ vad: f.vad });
      await START(e);
      await settle();
      expect(f.unavailable).toEqual(["no AudioWorklet support"]); // die Fakes tragen keinen Worklet-Weg
      expect(e.last().model.state).toBe("recording");
    });

    it("die vad wird mit dem ende der aufnahme beendet", async () => {
      const f = fakeVad(true, null, () => 0);
      const e = setup({ vad: f.vad });
      await START(e);
      (e.recorders[0] as FakeRecorder).emit(1);
      await settle();
      await e.session.stop();
      expect(f.calls.stop).toBeGreaterThanOrEqual(1);
    });

    it("micProcessing off schaltet Echo-, Rausch- und Pegelautomatik nur aus, wenn die Modell-VAD läuft; sonst bleibt die Browser-Verarbeitung", async () => {
      const audioOf = (e: ReturnType<typeof setup>) => ((e.getUserMedia.mock.calls as unknown as unknown[][])[0]?.[0] as { audio: Record<string, unknown> | boolean }).audio;
      const f = fakeVad(true, null, () => 0);
      const off = setup({ micProcessing: "off", vad: f.vad });
      await START(off);
      expect(audioOf(off)).toMatchObject({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });
      // off, aber ohne laufende VAD (iPhone, kein vad-Set, Schalter aus): die Browser-Verarbeitung bleibt
      const noVad = setup({ micProcessing: "off" });
      await START(noVad);
      const a1 = audioOf(noVad);
      expect(typeof a1 === "object" ? a1["noiseSuppression"] : undefined).toBeUndefined();
      const disabled = fakeVad(false, null, () => 0);
      const idle = setup({ micProcessing: "off", vad: disabled.vad });
      await START(idle);
      const a2 = audioOf(idle);
      expect(typeof a2 === "object" ? a2["noiseSuppression"] : undefined).toBeUndefined();
      const browser = setup({ micProcessing: "browser", vad: fakeVad(true, null, () => 0).vad });
      await START(browser);
      const a3 = audioOf(browser);
      expect(typeof a3 === "object" ? a3["noiseSuppression"] : undefined).toBeUndefined();
    });
  });
});

describe("RecordingSession — Ordner wird während der Aufnahme umbenannt (Welle 34)", () => {
  /** Obsidian benennt den Ordner samt Inhalt um (Notiz, Teile, Journal wandern mit); danach kommt das `rename`-Ereignis. */
  function renameFolder(e: ReturnType<typeof setup>, from: string, to: string): void {
    const re = (p: string): string => (p === from ? to : p.startsWith(`${from}/`) ? to + p.slice(from.length) : p);
    const note = `${e.folder}/2026-11-02 1430 Sitzung.md`;
    e.renameNote(note, re(note));
    for (const [k, v] of [...e.mem.files]) { e.mem.files.delete(k); e.mem.files.set(re(k), v); }
    for (const d of [...e.mem.dirs]) { e.mem.dirs.delete(d); e.mem.dirs.add(re(d)); }
  }

  it("die Aufnahme folgt dem umbenannten Ordner und endet gespeichert mit allem Audio", async () => {
    const e = setup();
    await START(e);
    const rec = e.recorders[0] as FakeRecorder;
    rec.emit(1, 2);
    await settle();
    const neu = "Protocol Droid/Umbenannt";
    renameFolder(e, e.folder, neu);
    await e.session.onRename(e.folder, neu);
    expect(e.session.activeFolder()).toBe(neu);
    rec.emit(3);
    rec.tail = new Blob([new Uint8Array([4])]);
    await settle();
    await e.session.stop();
    await settle();
    expect(e.last().model.state).toBe("done");
    expect(e.last().model.error).toBeNull();
    expect(arr(e.store.files.get(`${neu}/aufnahme.webm`))).toEqual([1, 2, 3, 4]);
    const imAlten = [...e.mem.files.keys(), ...e.mem.dirs].filter((p) => p === e.folder || p.startsWith(`${e.folder}/`));
    expect(imAlten).toEqual([]);
    expect(e.notes.get(`${neu}/2026-11-02 1430 Sitzung.md`)?.frontmatter["audio"]).toEqual([`[[${neu}/aufnahme.webm]]`]);
    expect(parseRecordingLog(new TextDecoder().decode(e.store.files.get(`${neu}/${RECORDING_LOG_FILE}`)))).not.toBeNull();
  });

  it("auch der Wurzelordner darüber darf umbenannt werden", async () => {
    const e = setup();
    await START(e);
    const rec = e.recorders[0] as FakeRecorder;
    rec.emit(1);
    await settle();
    const alt = "Protocol Droid";
    const neu = "Besprechungen";
    renameFolder(e, alt, neu);
    await e.session.onRename(alt, neu);
    expect(e.session.activeFolder()).toBe(`${neu}/2026-11-02 1430 Sitzung`);
    rec.emit(2);
    await settle();
    await e.session.stop();
    await settle();
    expect(e.last().model.state).toBe("done");
    expect(arr(e.store.files.get(`${neu}/2026-11-02 1430 Sitzung/aufnahme.webm`))).toEqual([1, 2]);
  });

  it("ein anderer Ordner oder eine Geschwisternotiz lässt die Aufnahme unberührt", async () => {
    const e = setup();
    await START(e);
    await e.session.onRename("Protocol Droid/anderer", "Protocol Droid/noch-ein-anderer");
    await e.session.onRename(`${e.folder}x`, `${e.folder}y`);
    await e.session.onRename(`${e.folder}/2026-11-02 1430 Sitzung.md`, `${e.folder}/Neu.md`);
    expect(e.session.activeFolder()).toBe(e.folder);
    expect(e.last().warning).toBeNull();
  });

  it("findet das Ziel das Journal nicht, bleibt der alte Pfad und eine Meldung", async () => {
    const e = setup();
    await START(e);
    await e.session.onRename(e.folder, "Protocol Droid/nirgends");
    expect(e.session.activeFolder()).toBe(e.folder);
    expect(e.last().warning).toMatch(/^folder-follow-failed: /);
  });
});
