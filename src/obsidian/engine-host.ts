// Engine-Host (Plan 2, Aufgabe 3): hält den einen pd-worker, prüft die Assets vor dem ersten Start gegen SHA-256
// und übersetzt Worker-Nachrichten in Promises/Fortschritt. Muster: audio-interface/src/obsidian/engines/piper-engine.ts.
// Worker, Store und Uhr sind injiziert, damit alles Node-testbar bleibt.
import { assetSet as defaultAssetSet, modelRequestUrl, type AssetSetId, type ModelAssetSet } from "../core/engine-manifest";
import type { DiarizeOptions, WorkerProgress, WorkerRequest, WorkerResponse } from "../core/worker-protocol";
import type { AssetProgress, AssetStatus, AssetStore } from "../vendor/code-kit/asset-store";
import type { SpeakerTurn } from "../vendor/code-kit/diarization";

export type { WorkerProgress };

export interface WorkerLike {
  postMessage(message: WorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: { data: WorkerResponse }) => void) | null;
  onerror: ((e: { message: string }) => void) | null;
}

export interface Clock {
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

export interface EngineHostDeps {
  store: Pick<AssetStore, "status" | "download" | "verify" | "getText" | "getBuffer">;
  makeWorker(source: string): WorkerLike;
  clock: Clock;
  /** Worker nach Untätigkeit freigeben (Modelle im Speicher). Vorgabe 5 min. */
  idleMs?: number;
  /** Init-Zeitlimit. Vorgabe 60 s. */
  initTimeoutMs?: number;
  /** Mengen-Auflösung; Vorgabe das generierte Manifest. */
  sets?: (id: string) => ModelAssetSet | undefined;
}

function abortError(): Error {
  return new DOMException("aborted", "AbortError");
}

interface Job {
  resolve(msg: WorkerResponse): void;
  reject(e: Error): void;
  onProgress?: ((p: WorkerProgress) => void) | undefined;
  done(msg: WorkerResponse): boolean;
}

export class EngineHost {
  private worker: WorkerLike | null = null;
  private workerReady: Promise<void> | null = null;
  private readonly loaded = new Set<string>();
  private idleTimer: number | null = null;
  private nextId = 1;
  private readonly jobs = new Map<number, Job>();
  private readonly waiters = new Map<string, { resolve(): void; reject(e: Error): void }[]>();

  constructor(private readonly deps: EngineHostDeps) {}

  private setOf(id: string): ModelAssetSet {
    const s = (this.deps.sets ?? defaultAssetSet)(id);
    if (!s) throw new Error(`unknown asset set: ${id}`);
    return s;
  }

  status(set: AssetSetId): Promise<AssetStatus> {
    return this.deps.store.status(this.setOf(set));
  }

  async download(sets: AssetSetId[], onProgress: (p: AssetProgress) => void, signal: AbortSignal): Promise<void> {
    for (const id of sets) await this.deps.store.download(this.setOf(id), onProgress, signal);
  }

  /** verify → Blob-Worker starten → init → load je Menge. Wirft mit Dateinamen bei Prüfsummenfehler. */
  async ensure(sets: AssetSetId[]): Promise<void> {
    this.clearIdle();
    const ordered: string[] = sets.includes("runtime") ? sets : ["runtime", ...sets];
    for (const id of ordered) {
      const verdict = await this.deps.store.verify(this.setOf(id));
      if (!verdict.ok) {
        throw new Error(`checksum mismatch: ${verdict.fileName} (expected ${verdict.expected.slice(0, 12)}…, got ${verdict.actual.slice(0, 12)}…)`);
      }
    }
    await this.startWorker();
    for (const id of ordered) {
      if (id === "runtime" || this.loaded.has(id)) continue;
      await this.loadSet(id);
    }
    this.armIdle();
  }

  private startWorker(): Promise<void> {
    if (this.workerReady) return this.workerReady;
    const ready = (async (): Promise<void> => {
      const runtime = this.setOf("runtime");
      const [source, wasm] = await Promise.all([this.deps.store.getText(runtime, "worker"), this.deps.store.getBuffer(runtime, "wasm")]);
      const worker = this.deps.makeWorker(source);
      this.worker = worker;
      worker.onmessage = (e) => this.onMessage(e.data);
      worker.onerror = (e) => this.onFatal(`worker error: ${e.message}`);
      await new Promise<void>((resolve, reject) => {
        const timeout = this.deps.clock.setTimeout(() => {
          const msg = "worker init timeout";
          this.onFatal(msg);
        }, this.deps.initTimeoutMs ?? 60_000);
        this.addWaiter("ready", {
          resolve: () => { this.deps.clock.clearTimeout(timeout); resolve(); },
          reject: (err) => { this.deps.clock.clearTimeout(timeout); reject(err); },
        });
        worker.postMessage({ type: "init", wasm }, [wasm]);
      });
    })();
    this.workerReady = ready;
    ready.catch(() => { if (this.workerReady === ready) this.workerReady = null; });
    return ready;
  }

  private async loadSet(id: string): Promise<void> {
    const set = this.setOf(id);
    const files: { requestUrl: string; data: ArrayBuffer }[] = [];
    for (const f of set.assets) {
      if (!f.modelId || !f.path) continue;
      files.push({ requestUrl: modelRequestUrl(f.modelId, f.path), data: await this.deps.store.getBuffer(set, f.key) });
    }
    const worker = this.worker;
    if (!worker) throw new Error("worker unavailable");
    await new Promise<void>((resolve, reject) => {
      this.addWaiter(`loaded:${id}`, { resolve, reject });
      worker.postMessage({ type: "load", set: id, files }, files.map((f) => f.data));
    });
    this.loaded.add(id);
  }

  private addWaiter(key: string, w: { resolve(): void; reject(e: Error): void }): void {
    const list = this.waiters.get(key) ?? [];
    list.push(w);
    this.waiters.set(key, list);
  }

  private settle(key: string): void {
    for (const w of this.waiters.get(key) ?? []) w.resolve();
    this.waiters.delete(key);
  }

  private onMessage(msg: WorkerResponse): void {
    switch (msg.type) {
      case "ready": this.settle("ready"); return;
      case "loaded": this.settle(`loaded:${msg.set}`); return;
      case "error": {
        if (msg.id === undefined) { this.onFatal(msg.message); return; }
        const job = this.jobs.get(msg.id);
        this.jobs.delete(msg.id);
        job?.reject(new Error(msg.message));
        return;
      }
      case "progress": this.jobs.get(msg.id)?.onProgress?.(msg); return;
      default: {
        const id = "id" in msg ? msg.id : undefined;
        if (id === undefined) return;
        const job = this.jobs.get(id);
        if (job && job.done(msg)) { this.jobs.delete(id); job.resolve(msg); }
      }
    }
  }

  private onFatal(message: string): void {
    const err = new Error(message);
    for (const list of this.waiters.values()) for (const w of list) w.reject(err);
    this.waiters.clear();
    for (const job of this.jobs.values()) job.reject(err);
    this.jobs.clear();
    this.terminate();
  }

  private terminate(): void {
    this.clearIdle();
    this.worker?.terminate();
    this.worker = null;
    this.workerReady = null;
    this.loaded.clear();
  }

  private clearIdle(): void {
    if (this.idleTimer !== null) { this.deps.clock.clearTimeout(this.idleTimer); this.idleTimer = null; }
  }

  private armIdle(): void {
    this.clearIdle();
    if (this.jobs.size > 0) return;
    this.idleTimer = this.deps.clock.setTimeout(() => { this.idleTimer = null; if (this.jobs.size === 0) this.terminate(); }, this.deps.idleMs ?? 300_000);
  }

  private request<T extends WorkerResponse>(
    make: (id: number) => WorkerRequest,
    transfer: Transferable[],
    done: (m: WorkerResponse) => m is T,
    onProgress: ((p: WorkerProgress) => void) | undefined,
    signal: AbortSignal | undefined,
  ): Promise<T> {
    const worker = this.worker;
    if (!worker) return Promise.reject(new Error("worker unavailable"));
    if (signal?.aborted) return Promise.reject(abortError());
    this.clearIdle();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => {
        this.jobs.delete(id);
        // Der Worker kennt keinen Abbruch mitten in der Inferenz: beenden, der nächste Aufruf startet neu.
        this.terminate();
        reject(abortError());
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      const finish = (): void => { signal?.removeEventListener("abort", onAbort); this.armIdle(); };
      this.jobs.set(id, {
        resolve: (m) => { finish(); resolve(m as T); },
        reject: (e) => { finish(); reject(e); },
        onProgress,
        done: (m) => done(m),
      });
      worker.postMessage(make(id), transfer);
    });
  }

  async diarize(pcm: Float32Array, o: DiarizeOptions, onProgress?: (p: WorkerProgress) => void, signal?: AbortSignal): Promise<{ turns: SpeakerTurn[]; timingsMs: Record<string, number> }> {
    const res = await this.request(
      (id) => ({ type: "diarize", id, pcm, options: o }),
      [],
      (m): m is Extract<WorkerResponse, { type: "diarized" }> => m.type === "diarized",
      onProgress,
      signal,
    );
    return { turns: res.turns, timingsMs: res.timingsMs };
  }

  /** Nur für die Ladeprobe: ein Segmentierungsaufruf, Ausgabeform und Zeit zurück. */
  async probeSegmentation(pcm: Float32Array, signal?: AbortSignal): Promise<{ shape: number[]; timingsMs: Record<string, number> }> {
    const res = await this.request(
      (id) => ({ type: "probe-segmentation", id, pcm }),
      [],
      (m): m is Extract<WorkerResponse, { type: "probed" }> => m.type === "probed",
      undefined,
      signal,
    );
    return { shape: res.shape, timingsMs: res.timingsMs };
  }

  dispose(): void {
    this.onFatal("engine host disposed");
  }
}
