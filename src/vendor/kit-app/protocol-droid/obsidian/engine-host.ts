// vendored from obsidian-kit@0.128.0, src/apps/protocol-droid/obsidian/engine-host.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Engine-Host (Plan 2, Aufgabe 3): hält den einen pd-worker, prüft die Assets vor dem ersten Start gegen SHA-256
// und übersetzt Worker-Nachrichten in Promises/Fortschritt. Muster: audio-interface/src/obsidian/engines/piper-engine.ts.
// Worker, Store und Uhr sind injiziert, damit alles Node-testbar bleibt.
import { assetSet as defaultAssetSet, modelRequestUrl, type AssetSetId, type ModelAssetSet } from "../core/engine-manifest";
import type { DiarizeOptions, LiveOptions, TranscribeOptions, WorkerProgress, WorkerRequest, WorkerResponse } from "../core/worker-protocol";
import { AssetIntegrityError, type AssetProgress, type AssetStatus, type AssetStore } from "../../../code-kit/asset-store";
import type { SpeakerTurn, TimedText } from "../../../code-kit/diarization";
import { abortError } from "../../../code-kit/race-abort";

export type { WorkerProgress };

export interface LiveListeners {
  onText?: (m: Extract<WorkerResponse, { type: "live-text" }>) => void;
  onError?: (e: Error) => void;
}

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
  store: Pick<AssetStore, "status" | "download" | "getVerified" | "discard" | "remove">;
  makeWorker(source: string): WorkerLike;
  clock: Clock;
  /** Worker nach Untätigkeit freigeben (Modelle im Speicher). Vorgabe 5 min. */
  idleMs?: number;
  /** Init-Zeitlimit. Vorgabe 60 s. */
  initTimeoutMs?: number;
  /** Mengen-Auflösung; Vorgabe das generierte Manifest. */
  sets?: (id: string) => ModelAssetSet | undefined;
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
  private disposed = false;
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

  /** Entfernt die Dateien der Menge aus dem Speicher; Dateien, die eine andere vollständige Menge aus `keepAlive` braucht, bleiben.
   *  Der Worker wird nur beendet, wenn er die Menge hält (geladen, oder die Laufzeit selbst; der nächste Lauf lädt neu), dann scheitern laufende Aufträge mit „models removed“.
   *  Eine fremde Menge lässt Aufträge und den Live-Strom leben. */
  async remove(set: AssetSetId, keepAlive: readonly AssetSetId[] = []): Promise<void> {
    this.assertLive();
    if (this.worker !== null && (set === "runtime" || this.loaded.has(set))) this.onFatal("models removed");
    await this.deps.store.remove(this.setOf(set), keepAlive.map((id) => this.setOf(id)));
  }

  /** Prüft, was gebraucht wird (die geprüften Bytes sind zugleich die verwendeten), startet den Blob-Worker, schickt `init` und je Menge `load`.
   *  Eine Datei, die ihre Prüfsumme nicht trägt, wird entfernt (der nächste Klick lädt sie neu) und mit Dateinamen gemeldet. */
  async ensure(sets: AssetSetId[]): Promise<void> {
    this.assertLive();
    this.clearIdle();
    const wanted: string[] = sets.includes("runtime") ? sets : ["runtime", ...sets];
    const needRuntime = this.worker === null;
    const needSets = wanted.filter((id) => id !== "runtime" && !this.loaded.has(id));
    // Alles lesen und prüfen, bevor ein Worker entsteht: ein Fehler startet nichts.
    const runtime = needRuntime ? await this.readVerified("runtime", ["worker", "wasm"]) : null;
    const models = new Map<string, Map<string, ArrayBuffer>>();
    for (const id of needSets) {
      const keys = this.setOf(id).assets.filter((f) => f.modelId && f.path).map((f) => f.key);
      models.set(id, await this.readVerified(id, keys));
    }
    this.assertLive();
    if (runtime) await this.startWorker(runtime);
    for (const [id, buffers] of models) await this.loadSet(id, buffers);
    this.armIdle();
  }

  private async readVerified(setId: string, keys: string[]): Promise<Map<string, ArrayBuffer>> {
    const set = this.setOf(setId);
    const out = new Map<string, ArrayBuffer>();
    for (const key of keys) {
      try {
        out.set(key, await this.deps.store.getVerified(set, key));
      } catch (e) {
        if (e instanceof AssetIntegrityError) await this.deps.store.discard(set, key);
        throw e;
      }
    }
    return out;
  }

  private assertLive(): void {
    if (this.disposed) throw new Error("engine host disposed");
  }

  private startWorker(runtime: Map<string, ArrayBuffer>): Promise<void> {
    if (this.workerReady) return this.workerReady;
    const ready = (async (): Promise<void> => {
      const source = new TextDecoder().decode(runtime.get("worker"));
      const wasm = runtime.get("wasm");
      if (!wasm) throw new Error("runtime wasm missing");
      const worker = this.deps.makeWorker(source);
      this.worker = worker;
      worker.onmessage = (e) => this.onMessage(e.data);
      worker.onerror = (e) => this.onFatal(`worker error: ${e.message}`);
      await new Promise<void>((resolve, reject) => {
        const timeout = this.deps.clock.setTimeout(() => {
          this.onFatal("worker init timeout");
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

  private async loadSet(id: string, buffers: Map<string, ArrayBuffer>): Promise<void> {
    const set = this.setOf(id);
    const files: { requestUrl: string; data: ArrayBuffer }[] = [];
    for (const f of set.assets) {
      if (!f.modelId || !f.path) continue;
      const data = buffers.get(f.key);
      if (!data) throw new Error(`model file missing: ${f.fileName}`);
      files.push({ requestUrl: modelRequestUrl(f.modelId, f.path), data });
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
      case "live-speech": this.liveListener?.(msg); return;
      case "live-text": this.liveExtra.onText?.(msg); return;
      case "live-error": this.liveExtra.onError?.(new Error(msg.message)); return;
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
    // Der Live-Strom endet mit dem Worker; wer ihn hört (Live-Text), erfährt es, die Aufnahme selbst läuft weiter.
    if (this.liveListener !== null) this.liveExtra.onError?.(err);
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
    if (this.jobs.size > 0 || this.liveListener !== null) return; // ein Strom für die Aufnahme hält den Worker wach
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
    if (this.disposed || !worker) return Promise.reject(new Error(this.disposed ? "engine host disposed" : "worker unavailable"));
    if (signal?.aborted) return Promise.reject(abortError());
    this.clearIdle();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => {
        this.jobs.delete(id);
        // Der Worker kennt keinen Abbruch mitten in der Inferenz: beenden, der nächste Aufruf startet neu. Andere Aufträge und Wartende
        // desselben Workers lehnt `onFatal` ab, statt sie hängen zu lassen.
        this.onFatal("job aborted");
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

  /** Sprachaktivität für das ganze Audio: eine Wahrscheinlichkeit je 32 ms. */
  async vad(pcm: Float32Array, onProgress?: (p: WorkerProgress) => void, signal?: AbortSignal): Promise<{ probs: Float32Array; frameSec: number }> {
    const res = await this.request(
      (id) => ({ type: "vad", id, pcm }),
      [],
      (m): m is Extract<WorkerResponse, { type: "vad-result" }> => m.type === "vad-result",
      onProgress,
      signal,
    );
    return { probs: res.probs, frameSec: res.frameSec };
  }

  private liveListener: ((m: Extract<WorkerResponse, { type: "live-speech" }>) => void) | null = null;
  private liveExtra: LiveListeners = {};

  /** Strom für die Aufnahme: Sprachurteil je gefüttertem Block (Antwort `live-speech`), mit Live-Modell auch Phrasen (`onText`). `onError` kommt, wenn der Worker
   *  stirbt oder die Spracherkennung ausfällt. Nur ein Strom zugleich. */
  liveStart(options: LiveOptions, onSpeech: (m: Extract<WorkerResponse, { type: "live-speech" }>) => void, extra: LiveListeners = {}): void {
    if (this.disposed || !this.worker) throw new Error("worker unavailable");
    this.liveListener = onSpeech;
    this.liveExtra = extra;
    this.clearIdle();
    this.worker.postMessage({ type: "live-start", options });
  }

  /** Lädt das Live-Modell im Worker vor (Aufwärmen, Task „Live-Text“): erst die Mengen prüfen und laden, dann `live-warm`. Läuft schon ein Strom, ist das Modell warm. */
  async liveWarm(set: AssetSetId, options: LiveOptions): Promise<void> {
    if (this.liveListener !== null) return;
    await this.ensure(["runtime", set]);
    this.worker?.postMessage({ type: "live-warm", options });
  }

  /** Der Block gehört danach dem Worker (übertragen); die Aufrufstelle behält keine Kopie. */
  liveFeed(pcm: Float32Array): void {
    this.worker?.postMessage({ type: "live-feed", pcm }, [pcm.buffer]);
  }

  liveStop(): void {
    this.liveListener = null;
    this.liveExtra = {};
    this.worker?.postMessage({ type: "live-stop" });
    this.armIdle();
  }

  /** Spracherkennung: Segmente mit Zeiten auf der Achse des übergebenen Audios. */
  async transcribe(pcm: Float32Array, o: TranscribeOptions, onProgress?: (p: WorkerProgress) => void, signal?: AbortSignal): Promise<{ segments: TimedText[]; timingsMs: Record<string, number> }> {
    const res = await this.request(
      (id) => ({ type: "transcribe", id, pcm, options: o }),
      [],
      (m): m is Extract<WorkerResponse, { type: "transcribed" }> => m.type === "transcribed",
      onProgress,
      signal,
    );
    return { segments: res.segments, timingsMs: res.timingsMs };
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
    this.disposed = true;
    this.onFatal("engine host disposed");
  }
}
