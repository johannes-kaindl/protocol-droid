import { describe, expect, it } from "vitest";
import { EngineHost, type Clock, type WorkerLike } from "../../src/obsidian/engine-host";
import type { AssetFile, AssetProgress, AssetStatus, VerifyResult } from "../../src/vendor/code-kit/asset-store";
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
const SETS: Record<string, ModelAssetSet> = { runtime: RUNTIME, diarization: DIAR };

class FakeStore {
  verifyResult: VerifyResult = { ok: true };
  verifyCalls: string[] = [];
  downloads: string[] = [];
  async status(set: ModelAssetSet): Promise<AssetStatus> { void set; return "complete"; }
  async download(set: ModelAssetSet, onProgress: (p: AssetProgress) => void, signal: AbortSignal): Promise<void> {
    void signal; this.downloads.push(set.id);
    onProgress({ fileIndex: 1, totalFiles: 1, fileName: "x", receivedBytes: 10, overallReceived: 10, overallTotal: 10 });
  }
  async verify(set: ModelAssetSet): Promise<VerifyResult> { this.verifyCalls.push(set.id); return this.verifyResult; }
  async getText(set: ModelAssetSet, key: string): Promise<string> { void set; return `text:${key}`; }
  async getBuffer(set: ModelAssetSet, key: string): Promise<ArrayBuffer> { void set; return new TextEncoder().encode(`buf:${key}`).buffer as ArrayBuffer; }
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
    store.verifyResult = { ok: false, fileName: "ort.wasm", expected: "e".repeat(64), actual: "f".repeat(64) };
    await expect(host.ensure(["runtime", "diarization"])).rejects.toThrow(/ort\.wasm/);
    expect(workers).toHaveLength(0);
  });

  it("ensure verifiziert vor dem start, startet den worker aus dem cache, init mit wasm, dann load je menge", async () => {
    const { host, store, workers, sources } = make();
    await host.ensure(["runtime", "diarization"]);
    expect(store.verifyCalls).toEqual(["runtime", "diarization"]);
    expect(sources).toEqual(["text:worker"]);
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

  it("download reicht fortschritt und abbruch an den store", async () => {
    const { host, store } = make();
    const seen: AssetProgress[] = [];
    await host.download(["runtime", "diarization"], (p) => seen.push(p), new AbortController().signal);
    expect(store.downloads).toEqual(["runtime", "diarization"]);
    expect(seen.length).toBe(2);
  });
});
