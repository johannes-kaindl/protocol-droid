import { describe, expect, it } from "vitest";
import { EngineHost, type Clock, type WorkerLike } from "../../src/obsidian/engine-host";
import { AssetIntegrityError, type AssetFile, type AssetProgress, type AssetStatus } from "../../src/vendor/code-kit/asset-store";
import type { ModelAssetSet } from "../../src/core/engine-manifest";
import type { WorkerRequest, WorkerResponse } from "../../src/core/worker-protocol";
import { MODEL_REMOTE_HOST } from "../../src/core/worker-protocol";
import { PYANNOTE_31_CLUSTERING } from "../../src/vendor/code-kit/diarization";

const file = (key: string, fileName: string, extra: Partial<AssetFile> & { modelId?: string; path?: string } = {}): AssetFile & { modelId?: string; path?: string } => ({
  key, fileName, bytes: 10, sha256: "a".repeat(64), license: "MIT", ...extra,
});

const RUNTIME: ModelAssetSet = { id: "runtime", assets: [file("worker", "pd-worker.js"), file("wasm", "ort.wasm")] };
const DIAR: ModelAssetSet = {
  id: "diarization",
  assets: [
    file("seg-model", "seg.onnx", { modelId: "org/seg", path: "onnx/model.onnx" }),
    file("seg-config", "seg.json", { modelId: "org/seg", path: "config.json" }),
  ],
};
const asrSet = (id: string): ModelAssetSet => ({ id, assets: [file(`${id}-model`, `${id}.onnx`, { modelId: `org/${id}`, path: "onnx/model.onnx" })] });
const SETS: Record<string, ModelAssetSet> = { runtime: RUNTIME, diarization: DIAR, "asr-small": asrSet("asr-small"), "asr-large-v3-turbo": asrSet("asr-large-v3-turbo") };

class FakeStore {
  /** Datei (key), die ihre Prüfsumme nicht trägt: getVerified wirft AssetIntegrityError. */
  badKey: string | null = null;
  verifiedReads: string[] = [];
  discarded: string[] = [];
  downloads: string[] = [];
  async status(set: ModelAssetSet): Promise<AssetStatus> { void set; return "complete"; }
  async download(set: ModelAssetSet, onProgress: (p: AssetProgress) => void, signal: AbortSignal): Promise<void> {
    void signal; this.downloads.push(set.id);
    onProgress({ fileIndex: 1, totalFiles: 1, fileName: "x", receivedBytes: 10, overallReceived: 10, overallTotal: 10 });
  }
  async getVerified(set: ModelAssetSet, key: string): Promise<ArrayBuffer> {
    this.verifiedReads.push(`${set.id}/${key}`);
    if (this.badKey === key) {
      const f = set.assets.find((a) => a.key === key);
      throw new AssetIntegrityError(f?.fileName ?? key, "e".repeat(64), "f".repeat(64));
    }
    return new TextEncoder().encode(key === "worker" ? "worker-source" : `buf:${key}`).buffer as ArrayBuffer;
  }
  async discard(set: ModelAssetSet, key: string): Promise<void> { this.discarded.push(`${set.id}/${key}`); }
  removed: { set: string; keepAlive: string[] }[] = [];
  async remove(set: ModelAssetSet, keepAlive: ModelAssetSet[] = []): Promise<void> { this.removed.push({ set: set.id, keepAlive: keepAlive.map((s) => s.id) }); }
}

class FakeWorker implements WorkerLike {
  sent: WorkerRequest[] = [];
  terminated = false;
  onmessage: ((e: { data: WorkerResponse }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  silent = false;
  respond: ((m: WorkerRequest, w: FakeWorker) => void) | null = null;
  postMessage(m: WorkerRequest): void {
    this.sent.push(m);
    if (this.silent) return;
    if (this.respond) { this.respond(m, this); return; }
    if (m.type === "init") queueMicrotask(() => this.emit({ type: "ready" }));
    if (m.type === "load") queueMicrotask(() => this.emit({ type: "loaded", set: m.set }));
  }
  terminate(): void { this.terminated = true; }
  emit(d: WorkerResponse): void { this.onmessage?.({ data: d }); }
}

class FakeClock implements Clock {
  timers = new Map<number, { fn: () => void; ms: number }>();
  next = 1;
  setTimeout(fn: () => void, ms: number): number { const id = this.next++; this.timers.set(id, { fn, ms }); return id; }
  clearTimeout(id: number): void { this.timers.delete(id); }
  fireAll(minMs = 0): void { for (const [id, t] of [...this.timers]) if (t.ms >= minMs) { this.timers.delete(id); t.fn(); } }
}

function make(opts: { onWorker?: (w: FakeWorker) => void } = {}) {
  const store = new FakeStore();
  const clock = new FakeClock();
  const workers: FakeWorker[] = [];
  const sources: string[] = [];
  const host = new EngineHost({
    store: store as never,
    makeWorker: (source) => { sources.push(source); const w = new FakeWorker(); opts.onWorker?.(w); workers.push(w); return w; },
    clock,
    idleMs: 1000,
    initTimeoutMs: 500,
    sets: (id) => SETS[id],
  });
  return { host, store, clock, workers, sources };
}

const PCM = new Float32Array(16000);
const O = { stepSec: 1 as const, embeddingDevice: "wasm" as const, clustering: PYANNOTE_31_CLUSTERING };

describe("EngineHost", () => {
  it("prüfsummenfehler startet keinen worker und nennt die datei", async () => {
    const { host, store, workers } = make();
    store.badKey = "wasm";
    await expect(host.ensure(["runtime", "diarization"])).rejects.toThrow(/ort\.wasm/);
    expect(workers).toHaveLength(0);
    expect(store.discarded).toEqual(["runtime/wasm"]); // die abweichende Datei wird entfernt, der nächste Klick lädt sie neu
  });

  it("ensure verifiziert vor dem start, startet den worker aus dem cache, init mit wasm, dann load je menge", async () => {
    const { host, store, workers, sources } = make();
    await host.ensure(["runtime", "diarization"]);
    expect(store.verifiedReads).toEqual(["runtime/worker", "runtime/wasm", "diarization/seg-model", "diarization/seg-config"]);
    expect(sources).toEqual(["worker-source"]);
    const sent = workers[0]?.sent ?? [];
    expect(sent[0]?.type).toBe("init");
    const load = sent.find((m) => m.type === "load");
    expect(load && load.type === "load" && load.set).toBe("diarization");
    if (load && load.type === "load") {
      expect(load.files.map((f) => f.requestUrl)).toEqual([`${MODEL_REMOTE_HOST}org/seg/resolve/main/onnx/model.onnx`, `${MODEL_REMOTE_HOST}org/seg/resolve/main/config.json`]);
    }
    await host.ensure(["runtime", "diarization"]);
    expect(workers).toHaveLength(1);
    expect(sent.filter((m) => m.type === "load")).toHaveLength(1);
    expect(store.verifiedReads).toHaveLength(4); // nichts zweimal gelesen, solange der Worker läuft
  });

  it("liveWarm lädt die Menge und schickt danach live-warm; mit laufendem Strom tut es nichts", async () => {
    const { host, workers } = make();
    const options = { vad: true, model: "asr-small" as const, device: "wasm" as const, language: "de", modelId: "org/asr-small", dtype: { encoder_model: "q8" as const, decoder_model_merged: "q8" as const } };
    await host.liveWarm("asr-small", options);
    const sent = workers[0]?.sent.map((m) => m.type) ?? [];
    expect(sent).toEqual(["init", "load", "live-warm"]);
    expect(workers[0]?.sent[2]).toEqual({ type: "live-warm", options });
    host.liveStart({ vad: true }, () => undefined);
    await host.liveWarm("asr-small", options);
    expect(workers[0]?.sent.filter((m) => m.type === "live-warm")).toHaveLength(1);
  });

  it("remove beendet den worker (er hält die Modelle) und lässt Dateien anderer vollständiger Mengen im Speicher", async () => {
    const { host, store, workers } = make();
    await host.ensure(["runtime", "diarization"]);
    await host.remove("diarization", ["runtime"]);
    expect(workers[0]?.terminated).toBe(true);
    expect(store.removed).toEqual([{ set: "diarization", keepAlive: ["runtime"] }]);
    await host.ensure(["runtime", "diarization"]); // der nächste Lauf lädt neu
    expect(workers).toHaveLength(2);
  });

  it("remove einer fremden menge lässt einen laufenden transcribe-auftrag leben, die Dateien gehen trotzdem", async () => {
    const { host, store, workers } = make();
    await host.ensure(["runtime", "asr-small"]);
    const job = host.transcribe(PCM, { language: "de", device: "wasm", modelId: "org/asr-small", dtype: { encoder_model: "q8", decoder_model_merged: "q8" } });
    await host.remove("asr-large-v3-turbo", ["runtime", "asr-small"]);
    expect(workers[0]?.terminated).toBe(false);
    expect(store.removed.map((r) => r.set)).toEqual(["asr-large-v3-turbo"]);
    const sent = workers[0]?.sent.find((m) => m.type === "transcribe");
    workers[0]?.emit({ type: "transcribed", id: sent && "id" in sent ? sent.id : -1, segments: [], timingsMs: {} });
    await expect(job).resolves.toEqual({ segments: [], timingsMs: {} });
    // die geladene Menge zu entfernen beendet den Worker weiterhin
    await host.remove("asr-small", ["runtime"]);
    expect(workers[0]?.terminated).toBe(true);
  });

  it("init-zeitlimit beendet den worker mit meldung", async () => {
    const { host, clock, workers } = make({ onWorker: (w) => { w.silent = true; } });
    const p = host.ensure(["runtime"]);
    await new Promise((r) => setTimeout(r, 5));
    clock.fireAll(500);
    await expect(p).rejects.toThrow(/init/);
    expect(workers[0]?.terminated).toBe(true);
  });

  it("untätiger worker wird nach idleMs freigegeben", async () => {
    const { host, clock, workers } = make();
    await host.ensure(["runtime"]);
    expect(clock.timers.size).toBe(1);
    clock.fireAll(1000);
    expect(workers[0]?.terminated).toBe(true);
    await host.ensure(["runtime"]);
    expect(workers).toHaveLength(2);
  });

  it("diarize liefert turns und reicht fortschritt durch", async () => {
    const { host, workers } = make({
      onWorker: (w) => {
        w.respond = (m, self) => {
          if (m.type === "init") queueMicrotask(() => self.emit({ type: "ready" }));
          if (m.type === "load") queueMicrotask(() => self.emit({ type: "loaded", set: m.set }));
          if (m.type === "diarize") {
            queueMicrotask(() => {
              self.emit({ type: "progress", id: m.id, stage: "segmentation", done: 1, total: 2 });
              self.emit({ type: "diarized", id: m.id, turns: [{ start: 0, end: 1, speaker: 0 }], timingsMs: { total: 5 } });
            });
          }
        };
      },
    });
    await host.ensure(["runtime", "diarization"]);
    const seen: string[] = [];
    const r = await host.diarize(PCM, O, (p) => seen.push(`${p.stage}:${p.done}/${p.total}`));
    expect(r.turns).toEqual([{ start: 0, end: 1, speaker: 0 }]);
    expect(r.timingsMs).toEqual({ total: 5 });
    expect(seen).toEqual(["segmentation:1/2"]);
    expect(workers[0]?.sent.some((m) => m.type === "diarize")).toBe(true);
  });

  it("worker-fehler lehnt den auftrag ab und lässt den host neu starten", async () => {
    const { host, workers } = make({
      onWorker: (w) => {
        w.respond = (m, self) => {
          if (m.type === "init") queueMicrotask(() => self.emit({ type: "ready" }));
          if (m.type === "load") queueMicrotask(() => self.emit({ type: "loaded", set: m.set }));
          if (m.type === "diarize") queueMicrotask(() => self.emit({ type: "error", id: m.id, message: "boom" }));
        };
      },
    });
    await host.ensure(["runtime", "diarization"]);
    await expect(host.diarize(PCM, O)).rejects.toThrow(/boom/);
    await host.ensure(["runtime", "diarization"]);
    expect(workers.length).toBeGreaterThanOrEqual(1);
  });

  it("abbruch beendet den worker", async () => {
    const { host, workers } = make({
      onWorker: (w) => {
        w.respond = (m, self) => {
          if (m.type === "init") queueMicrotask(() => self.emit({ type: "ready" }));
          if (m.type === "load") queueMicrotask(() => self.emit({ type: "loaded", set: m.set }));
        };
      },
    });
    await host.ensure(["runtime", "diarization"]);
    const ctrl = new AbortController();
    const p = host.diarize(PCM, O, undefined, ctrl.signal);
    await new Promise((r) => setTimeout(r, 1));
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]?.terminated).toBe(true);
  });

  it("die geprüften bytes sind die an den worker gesendeten", async () => {
    const { host, workers } = make();
    await host.ensure(["runtime", "diarization"]);
    const load = workers[0]?.sent.find((m) => m.type === "load");
    if (!load || load.type !== "load") throw new Error("kein load");
    expect(new TextDecoder().decode(load.files[0]?.data)).toBe("buf:seg-model");
  });

  it("dispose während ensure startet keinen worker", async () => {
    const { host, workers } = make();
    const p = host.ensure(["runtime", "diarization"]);
    host.dispose();
    await expect(p).rejects.toThrow(/disposed/);
    expect(workers).toHaveLength(0);
    await expect(host.ensure(["runtime"])).rejects.toThrow(/disposed/);
  });

  it("abbruch eines auftrags lehnt andere offene aufträge ab, statt sie hängen zu lassen", async () => {
    const { host } = make({
      onWorker: (w) => {
        w.respond = (m, self) => {
          if (m.type === "init") queueMicrotask(() => self.emit({ type: "ready" }));
          if (m.type === "load") queueMicrotask(() => self.emit({ type: "loaded", set: m.set }));
        };
      },
    });
    await host.ensure(["runtime", "diarization"]);
    const ctrl = new AbortController();
    const first = host.diarize(PCM, O, undefined, ctrl.signal);
    const second = host.diarize(PCM, O);
    await new Promise((r) => setTimeout(r, 1));
    ctrl.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(second).rejects.toThrow(/aborted/);
  });

  it("download reicht fortschritt und abbruch an den store", async () => {
    const { host, store } = make();
    const seen: AssetProgress[] = [];
    await host.download(["runtime", "diarization"], (p) => seen.push(p), new AbortController().signal);
    expect(store.downloads).toEqual(["runtime", "diarization"]);
    expect(seen.length).toBe(2);
  });
});
