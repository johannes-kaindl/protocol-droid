// vendored from obsidian-kit@0.160.0, src/apps/protocol-droid/worker/pd-worker.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// pd-worker: der eine Web-Worker, in dem alle Modelle laufen (Plan 2, Spec §9). Wird als Release-Asset geladen, gegen SHA-256
// geprüft und als Blob-Modul gestartet. Der Netz-Wächter ist der ALLERERSTE Import (ESM wertet in Importreihenfolge aus).
import "./network-guard-install";
import { env } from "@huggingface/transformers";
import { errorMessage } from "../../../code-kit/error-message";
import { MODEL_REMOTE_HOST, type TranscribeOptions, type WorkerRequest, type WorkerResponse } from "../core/worker-protocol";
import { Diarizer } from "./diarize";
import { Transcriber } from "./transcribe";
import { LiveStream } from "./live";
import { Vad } from "./vad";

const scope = self as unknown as { postMessage(m: WorkerResponse, transfer?: Transferable[]): void; onmessage: ((e: { data: WorkerRequest }) => void) | null };
const post = (m: WorkerResponse): void => scope.postMessage(m);

/** Modelldateien, die der Host nach der Prüfsumme geschickt hat; transformers.js liest sie hier statt aus dem Netz. */
const memory = new Map<string, ArrayBuffer>();
const cancelled = new Set<number>();
const diarizer = new Diarizer();
const transcriber = new Transcriber();
const vad = new Vad();
let live: LiveStream | null = null;
/** Live-Aufträge laufen der Reihe nach, damit die Wahrscheinlichkeiten in der Reihenfolge der Blöcke entstehen. */
let liveTail: Promise<void> = Promise.resolve();

function configure(wasm: ArrayBuffer): void {
  // allowRemoteModels bleibt true, weil transformers.js „lokal UND remote aus“ als Konfigurationsfehler wirft; Treffer kommen aus dem
  // Speicher-Cache, alles andere scheitert am Netz-Wächter.
  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.remoteHost = MODEL_REMOTE_HOST;
  env.useBrowserCache = false;
  env.useFSCache = false;
  env.useWasmCache = false;
  env.useCustomCache = true;
  env.customCache = {
    match: (key: string): Promise<Response | undefined> => {
      const data = memory.get(key);
      return Promise.resolve(data ? new Response(data.slice(0)) : undefined);
    },
    put: (): Promise<void> => Promise.resolve(),
  };
  const ort = env.backends.onnx.wasm;
  if (!ort) throw new Error("onnx wasm backend missing");
  ort.wasmBinary = new Uint8Array(wasm);
  ort.numThreads = 1;
  ort.proxy = false;
  // transformers.js trägt als Vorgabe einen jsDelivr-Pfad ein; ohne Überschreibung nutzt ONNX Runtime seine eingebettete Fabrik und `wasmBinary`.
  ort.wasmPaths = undefined;
  // Zwei Schalter, an denen das ORT-Laden still wieder ins Netz laufen würde (Review P1 G3): ein gesetzter wasmPaths-Wert lässt ORT eine URL importieren.
  if (ort.wasmPaths !== undefined || env.useWasmCache) throw new Error("pd-worker: wasmPaths/useWasmCache müssen aus sein");
}

async function handle(msg: WorkerRequest): Promise<void> {
  switch (msg.type) {
    case "init":
      configure(msg.wasm);
      post({ type: "ready" });
      return;
    case "load":
      for (const f of msg.files) memory.set(f.requestUrl, f.data);
      post({ type: "loaded", set: msg.set });
      return;
    case "cancel":
      cancelled.add(msg.id);
      return;
    case "probe-segmentation": {
      const t = performance.now();
      const shape = await diarizer.probeSegmentation(msg.pcm);
      post({ type: "probed", id: msg.id, shape, timingsMs: { totalMs: performance.now() - t } });
      return;
    }
    case "diarize": {
      const r = await diarizer.run(msg.pcm, msg.options, (stage, done, total) => post({ type: "progress", id: msg.id, stage, done, total }), () => cancelled.has(msg.id));
      post({ type: "diarized", id: msg.id, turns: r.turns, timingsMs: r.timingsMs });
      return;
    }
    case "vad": {
      const r = await vad.run(msg.pcm, (done, total) => post({ type: "progress", id: msg.id, stage: "vad", done, total }), () => cancelled.has(msg.id));
      post({ type: "vad-result", id: msg.id, probs: r.probs, frameSec: r.frameSec });
      return;
    }
    case "live-start":
      liveTail = liveTail.then(async () => {
        live?.stop();
        live = null;
        const o = msg.options;
        const wantsText = o.model !== undefined && o.modelId !== undefined && o.dtype !== undefined;
        if (!o.vad && !wantsText) return;
        // Das Modell der Spracherkennung wird erst hier angefasst: der Strom (Sprachurteil) steht auch, wenn es scheitert.
        const asrOptions: TranscribeOptions | null = wantsText
          ? { language: o.language === "de" || o.language === "en" ? o.language : "auto", device: o.device ?? "wasm", modelId: o.modelId ?? "", dtype: o.dtype ?? { encoder_model: "q8", decoder_model_merged: "q8" } }
          : null;
        const asr = asrOptions === null ? null : {
          warm: () => transcriber.warm(asrOptions),
          run: async (pcm: Float32Array): Promise<string> => (await transcriber.run(pcm, asrOptions, () => undefined, () => false)).segments.map((s) => s.text).join(" "),
        };
        live = new LiveStream(await vad.stream(), asr, post);
      });
      await liveTail;
      return;
    case "live-warm":
      liveTail = liveTail.then(async () => {
        const o = msg.options;
        if (o.model === undefined || o.modelId === undefined || o.dtype === undefined) return;
        // Best effort: scheitert das Vorladen, meldet der Start der Aufnahme es (`live-error`) mit demselben Modell.
        try { await transcriber.warm({ language: o.language === "de" || o.language === "en" ? o.language : "auto", device: o.device ?? "wasm", modelId: o.modelId, dtype: o.dtype }); } catch (e) { console.warn("protocol-droid: live model warm-up failed", e); }
      });
      await liveTail;
      return;
    case "live-feed": {
      const pcm = msg.pcm;
      liveTail = liveTail.then(async () => { await live?.feed(pcm); });
      await liveTail;
      return;
    }
    case "live-stop":
      liveTail = liveTail.then(() => { live?.stop(); live = null; });
      await liveTail;
      return;
    case "transcribe": {
      const r = await transcriber.run(msg.pcm, msg.options, (done, total) => post({ type: "progress", id: msg.id, stage: "asr", done, total }), () => cancelled.has(msg.id));
      post({ type: "transcribed", id: msg.id, segments: r.segments, timingsMs: r.timingsMs });
      return;
    }
  }
}

scope.onmessage = (e) => {
  const msg = e.data;
  void handle(msg).catch((err: unknown) => {
    const id = "id" in msg ? msg.id : undefined;
    const message = errorMessage(err);
    post(id === undefined ? { type: "error", message } : { type: "error", id, message });
  });
};
