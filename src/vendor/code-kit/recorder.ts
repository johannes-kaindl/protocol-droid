// vendored from code-kit@0.106.1, src/ts/web/recorder.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Mikrofon aufnehmen — Mime-Aushandlung, Teile in Reihenfolge, Pegel-Frames (obsidian-frei).
 *
 *  Der Rekorder öffnet das Mikrofon, nimmt mit `MediaRecorder` in Zeitscheiben auf und liefert
 *  zwei Ströme: `onChunk` (Container-Bytes, strikt in Reihenfolge, nacheinander abgewartet — der
 *  Aufrufer schreibt sie weg) und `onFrame` (rohe Samples aus einem `AnalyserNode` samt der
 *  tatsächlich vergangenen Zeit — der Aufrufer rechnet damit, etwa mit `frameStats`). Alles
 *  Browser-Eigene kommt über `RecorderDeps` herein, damit das Modul in Node testbar bleibt.
 *
 *  Zusagen:
 *  - Fehler beim Start sind Werte (`RecorderStartError`), nie Ausnahmen. Der Mime wird VOR
 *    `getUserMedia` ausgehandelt: ohne unterstützten Typ geht kein Mikrofon auf. Scheitert etwas
 *    nach dem Öffnen, sind Tracks gestoppt und der AudioContext geschlossen, bevor der Wert
 *    zurückkommt.
 *  - `onEnded` kommt genau einmal je Handle. `"stopped"` nach einem regulären `stop()`,
 *    `"track-ended"` wenn das Gerät wegfällt (Anruf, Kopfhörer gezogen) — beides erst, nachdem
 *    der letzte Chunk dieses Rekorders über `onChunk` abgeliefert ist; `"error"` bei einem
 *    Recorder-Fehler oder wenn ein `onChunk`-Promise ablehnt (dann endet die Aufnahme sofort,
 *    es folgt kein Chunk mehr). Bei jedem Ende: Intervall gestoppt, Tracks gestoppt,
 *    AudioContext geschlossen. Eine Fortsetzung nach „track-ended“ ist ein NEUER Rekorder.
 *  - `stop()` löst erst auf, wenn das Stop-Ereignis des Recorders da war UND der letzte
 *    `onChunk` fertig ist. Echte Browser setzen `state` in `stop()` sofort auf "inactive" und
 *    liefern letztes `dataavailable` und `stop` erst später; darum beendet nur das Stop-Ereignis
 *    (oder der Wächter), nie der Anhalte-Aufruf selbst, und mehrfaches Anhalten ist harmlos.
 *    Kommt das Stop-Ereignis binnen `STOP_TIMEOUT_MS` nicht, endet der Lauf trotzdem.
 *  - Der AudioContext entsteht synchron vor `getUserMedia` (iOS: die Nutzeraktivierung ist nach
 *    dem await weg, der Kontext bliebe suspendiert und liefert Nullen) und wird bei jedem
 *    Start-Fehler geschlossen.
 *  - Frames: `dtMs` ist die echte Differenz von `deps.now()`, nicht `frameMs` (gedrosselte
 *    Timer, Hintergrund-Tabs). In der Pause kommen keine Frames, und nach `resume()` zählt die
 *    Pause nicht mit.
 *  - Der Analyser hängt NICHT am Ausgang des AudioContext (sonst hört man sich selbst).
 *
 *  Die Callbacks sind Aufrufer-Code und werden nicht abgeschirmt, abgesehen davon, dass ein
 *  ablehnender `onChunk` als `"error"` zählt und ein werfender `onPcm` verschluckt wird.
 *  Echo-Unterdrückung, Rauschfilter und Automatik-Pegel bleiben auf den Browser-Vorgaben,
 *  solange `processing` sie nicht setzt (nur gesetzte Felder gehen in die Constraints).
 *
 *  Optional (K2a, 2026-11-03): `mimePreference`, `audioBitsPerSecond`, `processing` und der
 *  lückenlose PCM-Abgriff `onPcm` (AudioWorklet am selben Quellknoten wie der Analyser, ohne
 *  Ausgang). Der Abgriff ist Zugabe: fehlt der Worklet-Weg, scheitert `addModule` oder kommt
 *  es nicht binnen `PCM_SETUP_TIMEOUT_MS` zurück, läuft die Aufnahme ohne `onPcm` weiter und
 *  meldet das einmal über `onPcmUnavailable` — die Aufnahme und die Teile-Zustellung wiegen
 *  schwerer als Live-Text.
 *
 *  Ursprung: neu für protocol-droid (REGISTRY § Audio). `extensionForMime` und `sniffMime`
 *  wohnen in `pure/audio-mime` (hier wieder exportiert), weil dieselbe Mime-Frage bei jeder
 *  Aufnahme (auch Video) wiederkehrt und das Journal sie ohne Browser braucht. */

export const DEFAULT_MIME_PREFERENCE: readonly string[] = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
];

/** The supported candidates of `preference`, one at a time, in its order. A candidate for which `isTypeSupported` throws counts as not
 *  supported. Lazy on purpose: `negotiateMime` stops at the first hit and asks nothing further, as it always did. */
function* supportedInOrder(isTypeSupported: (t: string) => boolean, preference: readonly string[]): Generator<string, void, undefined> {
  for (const t of preference) {
    let ok = false;
    try { ok = isTypeSupported(t); } catch { ok = false; }
    if (ok) yield t;
  }
}

/** Der erste unterstützte Typ der Vorgabe-Liste, `null` wenn keiner geht. */
export function negotiateMime(
  isTypeSupported: (t: string) => boolean,
  preference: readonly string[] = DEFAULT_MIME_PREFERENCE,
): string | null {
  return supportedInOrder(isTypeSupported, preference).next().value ?? null;
}

/**
 * ALL supported candidates of `preference`, in the order of the list (not in the order the browser would name them), without duplicates;
 * `[]` when none is supported. A candidate for which `isTypeSupported` throws counts as not supported, the same rule as in
 * {@link negotiateMime}, whose result is the first element of this list (or `null` for an empty one).
 *
 * Why a list: `MediaRecorder.isTypeSupported` sometimes says yes to a type the platform then refuses at `new MediaRecorder(stream, { mimeType })`
 * (perlin-studio walks the supported ones until the constructor succeeds). A caller that has to fall back needs the next candidate, and
 * `negotiateMime` only has the first. Example: `for (const mime of supportedMimes((t) => MediaRecorder.isTypeSupported(t), ["video/mp4", "video/webm"])) { try { return new MediaRecorder(stream, { mimeType: mime }); } catch { continue; } }`.
 */
export function supportedMimes(
  isTypeSupported: (t: string) => boolean,
  preference: readonly string[] = DEFAULT_MIME_PREFERENCE,
): string[] {
  return [...new Set(supportedInOrder(isTypeSupported, preference))];
}

export interface InputDevice { deviceId: string; label: string }

/** Audio-Eingänge. Ohne erteilte Mikrofon-Berechtigung sind die Labels leer. Fehler → `[]`. */
export async function listInputDevices(md: Pick<MediaDevices, "enumerateDevices">): Promise<InputDevice[]> {
  try {
    const all = await md.enumerateDevices();
    return all.filter((d) => d.kind === "audioinput").map((d) => ({ deviceId: d.deviceId, label: d.label }));
  } catch {
    return [];
  }
}

export type RecorderEndReason = "stopped" | "track-ended" | "error";
export type RecorderStartError = { kind: "permission-denied" | "no-device" | "unsupported" | "failed"; message: string };

/** So lange wartet der Rekorder nach `recorder.stop()` auf dessen Stop-Ereignis, dann beendet er
 *  trotzdem (mit dem vorgemerkten Grund) — ein Browser, der es nie feuert, darf `stop()` und
 *  das Entladen des Plugins nicht aufhängen. */
export const STOP_TIMEOUT_MS = 5000;
const WATCHDOG_POLL_MS = 250;
/** So lange darf das Einrichten des PCM-Abgriffs (`addModule`) dauern, dann startet die Aufnahme ohne ihn. */
export const PCM_SETUP_TIMEOUT_MS = 3000;
const WORKLET_NAME = "pd-pcm";
const PCM_BLOCK_SAMPLES = 4096;
/** Der Worklet sammelt die 128er-Quanten zu Blöcken (weniger Nachrichten) und schickt sie ohne Lücke; Besitz geht per Transfer über. */
const WORKLET_SOURCE = `class PdPcm extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${PCM_BLOCK_SAMPLES}); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i];
      if (this.n === this.buf.length) { const out = this.buf; this.buf = new Float32Array(this.buf.length); this.n = 0; this.port.postMessage(out, [out.buffer]); }
    }
    return true;
  }
}
registerProcessor("${WORKLET_NAME}", PdPcm);`;

export interface RecorderProcessing {
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
}

export interface RecorderOptions {
  deviceId?: string;
  /** Reihenfolge der Container-Typen für `negotiateMime`. Vorgabe {@link DEFAULT_MIME_PREFERENCE}. */
  mimePreference?: readonly string[];
  /** Ziel-Datenrate für den `MediaRecorder`; ohne Angabe gilt die Browser-Vorgabe. */
  audioBitsPerSecond?: number;
  /** Verarbeitung des Browsers; nur gesetzte Felder gehen in die Constraints. */
  processing?: RecorderProcessing;
  /** Lückenloser PCM-Abgriff (Mono-Block, Abtastrate des AudioContext), nur während der Aufnahme, nicht in der Pause. */
  onPcm?: (block: Float32Array, sampleRate: number) => void;
  /** Wird höchstens einmal gerufen, wenn `onPcm` gesetzt war, der Abgriff aber nicht zustande kam. */
  onPcmUnavailable?: (reason: string) => void;
  timesliceMs: number;
  frameMs: number;
  /** Reihenfolge garantiert, der nächste Chunk erst nach dem Ende des vorigen Aufrufs. */
  onChunk(data: ArrayBuffer): Promise<void>;
  /** `dtMs` = tatsächlich vergangene Zeit seit dem vorigen Frame (bzw. seit Start/Fortsetzen). */
  onFrame(samples: Float32Array, dtMs: number): void;
  onEnded(reason: RecorderEndReason, detail?: string): void;
}

export interface RecorderDeps {
  getUserMedia(c: MediaStreamConstraints): Promise<MediaStream>;
  MediaRecorderCtor: typeof MediaRecorder;
  createAudioContext(): AudioContext;
  setInterval(fn: () => void, ms: number): number;
  clearInterval(id: number): void;
  now(): number;
  /** Blob-URL für ein Worklet-Modul aus dem Quelltext; ohne sie gibt es keinen PCM-Abgriff. */
  createWorkletModuleUrl?(source: string): string;
  /** Konstruktor für den Worklet-Knoten (`AudioWorkletNode`); ohne ihn gibt es keinen PCM-Abgriff. */
  AudioWorkletNodeCtor?: typeof AudioWorkletNode;
}

export interface RecorderHandle {
  /** Aus `recorder.mimeType` (was der Browser wirklich schreibt), nicht aus der Wahl. */
  readonly mimeType: string;
  readonly state: "recording" | "paused" | "stopped";
  pause(): void;
  resume(): void;
  /** Löst auf, wenn der Recorder gestoppt und der letzte `onChunk` fertig ist. */
  stop(): Promise<void>;
}

function messageOf(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) {
    const m = (e as { message?: unknown }).message;
    if (typeof m === "string" && m) return m;
  }
  return String(e);
}

function mapStartError(e: unknown): RecorderStartError {
  const name = e && typeof e === "object" && "name" in e ? String((e as { name?: unknown }).name) : "";
  const message = messageOf(e);
  if (name === "NotAllowedError" || name === "SecurityError") return { kind: "permission-denied", message };
  if (name === "NotFoundError" || name === "OverconstrainedError") return { kind: "no-device", message };
  return { kind: "failed", message };
}

/** Kleinste Zweierpotenz >= Abtastwerte je Frame, geklemmt auf den Bereich des AnalyserNode. */
function fftSizeFor(sampleRate: number, frameMs: number): number {
  const want = (sampleRate * frameMs) / 1000;
  let size = 32;
  while (size < want && size < 32768) size *= 2;
  return size;
}

function closeContext(ctx: AudioContext): void {
  try { void Promise.resolve(ctx.close()).catch(() => undefined); } catch { /* best effort */ }
}

/** Schließt, was nach dem Öffnen des Mikrofons hängen kann; wirft nie. */
function release(stream: MediaStream, ctx: AudioContext): void {
  try { for (const t of stream.getTracks()) t.stop(); } catch { /* best effort */ }
  closeContext(ctx);
}

/** `true`, wenn nichts zu sagen ist; sonst nur die gesetzten Felder (kein `undefined` in den Constraints). */
function audioConstraints(opts: RecorderOptions): true | MediaTrackConstraints {
  const c: MediaTrackConstraints = {};
  if (opts.deviceId) c.deviceId = { exact: opts.deviceId };
  const p = opts.processing;
  if (p?.echoCancellation !== undefined) c.echoCancellation = p.echoCancellation;
  if (p?.noiseSuppression !== undefined) c.noiseSuppression = p.noiseSuppression;
  if (p?.autoGainControl !== undefined) c.autoGainControl = p.autoGainControl;
  return Object.keys(c).length === 0 ? true : c;
}

/** Richtet den PCM-Abgriff ein. Gibt den Knoten zurück oder den Grund, warum es ihn nicht gibt; wirft nie. */
async function setupPcmTap(
  ctx: AudioContext,
  source: MediaStreamAudioSourceNode,
  deps: RecorderDeps,
  deliver: (block: Float32Array) => void,
): Promise<{ node: AudioWorkletNode } | { reason: string }> {
  if (!deps.createWorkletModuleUrl || !deps.AudioWorkletNodeCtor) return { reason: "no AudioWorklet support" };
  let timer = 0;
  try {
    const url = deps.createWorkletModuleUrl(WORKLET_SOURCE);
    let timedOut = false;
    const limit = new Promise<"timeout">((resolve) => {
      const deadline = deps.now() + PCM_SETUP_TIMEOUT_MS;
      timer = deps.setInterval(() => {
        if (deps.now() >= deadline) { timedOut = true; resolve("timeout"); }
      }, WATCHDOG_POLL_MS);
    });
    const loaded = ctx.audioWorklet.addModule(url).then(() => "loaded" as const);
    loaded.catch(() => undefined); // nach der Frist darf ein spätes Scheitern keine unbehandelte Ablehnung werden
    const outcome = await Promise.race([loaded, limit]);
    if (outcome === "timeout" || timedOut) return { reason: "timeout while loading the audio worklet" };
    // Mono-Eingang mit explizitem Downmix: sonst käme nur Kanal 0 (links) an
    const node = new deps.AudioWorkletNodeCtor(ctx, WORKLET_NAME, { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
    node.port.onmessage = (ev: MessageEvent): void => deliver(ev.data as Float32Array);
    source.connect(node);
    return { node };
  } catch (e) {
    return { reason: messageOf(e) };
  } finally {
    // Das Fristintervall endet auf jedem Weg (Erfolg, Frist, Ablehnung, synchroner Wurf).
    if (timer !== 0) { try { deps.clearInterval(timer); } catch { /* best effort */ } }
  }
}

export async function startRecorder(
  opts: RecorderOptions,
  deps: RecorderDeps,
): Promise<RecorderHandle | RecorderStartError> {
  const mime = negotiateMime((t) => deps.MediaRecorderCtor.isTypeSupported(t), opts.mimePreference);
  if (!mime) return { kind: "unsupported", message: "no supported audio mime type" };

  // Den AudioContext VOR dem ersten await anlegen: auf iOS gilt die Nutzeraktivierung nur
  // synchron, ein danach erzeugter Kontext bliebe suspendiert und liefert Nullen (falsches „still“).
  let ctx: AudioContext;
  try {
    ctx = deps.createAudioContext();
  } catch (e) {
    return { kind: "failed", message: messageOf(e) };
  }
  const resumeCtx = (): void => {
    if (ctx.state !== "suspended") return;
    try { void Promise.resolve(ctx.resume()).catch(() => undefined); } catch { /* best effort */ }
  };
  resumeCtx();

  let stream: MediaStream;
  try {
    stream = await deps.getUserMedia({ audio: audioConstraints(opts) });
  } catch (e) {
    closeContext(ctx);
    return mapStartError(e);
  }

  let recorder: MediaRecorder;
  let source: MediaStreamAudioSourceNode;
  let analyser: AnalyserNode;
  let buf: Float32Array<ArrayBuffer>;
  try {
    recorder = new deps.MediaRecorderCtor(stream, opts.audioBitsPerSecond !== undefined ? { mimeType: mime, audioBitsPerSecond: opts.audioBitsPerSecond } : { mimeType: mime });
    source = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = fftSizeFor(ctx.sampleRate, opts.frameMs);
    source.connect(analyser); // bewusst nicht weiter: kein Rückspiel über die Lautsprecher
    buf = new Float32Array(analyser.fftSize);
    resumeCtx();
  } catch (e) {
    release(stream, ctx);
    return { kind: "failed", message: messageOf(e) };
  }

  const audioCtx = ctx;
  let state: "recording" | "paused" | "stopped" = "recording";
  let ended = false;
  let chunkFailed = false;
  let pending: { reason: RecorderEndReason; detail?: string } | null = null;
  let queue: Promise<void> = Promise.resolve();
  let timer = 0;
  let watchdog: number | null = null;
  let stopRequested = false;
  let last = deps.now();
  let resolveDone!: () => void;
  const done = new Promise<void>((r) => { resolveDone = r; });

  let pcmNode: AudioWorkletNode | null = null;
  const dropPcmTap = (): void => {
    const node = pcmNode;
    pcmNode = null;
    if (!node) return;
    try { node.port.onmessage = null; } catch { /* best effort */ }
    try { node.disconnect(); } catch { /* best effort */ }
  };

  const end = (reason: RecorderEndReason, detail?: string): void => {
    if (ended) return;
    ended = true;
    state = "stopped";
    try { deps.clearInterval(timer); } catch { /* best effort */ }
    disarmWatchdog();
    dropPcmTap();
    release(stream, audioCtx);
    try { opts.onEnded(reason, detail); } finally { resolveDone(); }
  };

  /** Das Ende erst nach dem letzten abgelieferten Chunk melden. */
  const finishAfterDrain = (): void => {
    void queue.then(() => {
      const p = pending ?? { reason: "error" as const, detail: "recorder stopped unexpectedly" };
      end(p.reason, p.detail);
    });
  };

  const disarmWatchdog = (): void => {
    if (watchdog === null) return;
    const id = watchdog;
    watchdog = null;
    try { deps.clearInterval(id); } catch { /* best effort */ }
  };

  /** Feuert das Stop-Ereignis nicht binnen `STOP_TIMEOUT_MS`, wird trotzdem beendet. */
  const armWatchdog = (): void => {
    if (watchdog !== null || ended) return;
    const deadline = deps.now() + STOP_TIMEOUT_MS;
    watchdog = deps.setInterval(() => {
      if (ended) { disarmWatchdog(); return; }
      if (deps.now() < deadline) return;
      disarmWatchdog();
      finishAfterDrain();
    }, WATCHDOG_POLL_MS);
  };

  /** Den Recorder anhalten und das Ende vormerken. Idempotent. Beendet wird NIE hier, sondern
   *  im Stop-Ereignis (nach dem letzten dataavailable; echte Browser setzen `state` in `stop()`
   *  sofort auf "inactive" und liefern beides erst in einer späteren Aufgabe) — oder vom
   *  Wächter. Direkt beendet nur, wenn `recorder.stop()` wirft. */
  const halt = (): void => {
    state = "stopped";
    if (stopRequested) return;
    stopRequested = true;
    if (recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        finishAfterDrain();
        return;
      }
    }
    // War der Recorder schon inaktiv (er hat sich selbst gestoppt, oder das error-Ereignis kam
    // nach dem Wechsel auf "inactive"), steht sein Stop-Ereignis noch aus oder ist schon da.
    armWatchdog();
  };

  recorder.ondataavailable = (ev: BlobEvent): void => {
    const data = ev.data;
    if (!data || data.size === 0) return;
    // Synchron einreihen: die Reihenfolge der Ereignisse ist die Reihenfolge der Chunks.
    queue = queue.then(async () => {
      if (ended || chunkFailed) return;
      try {
        const bytes = await data.arrayBuffer();
        if (ended || chunkFailed) return;
        await opts.onChunk(bytes);
      } catch (e) {
        chunkFailed = true;
        if (ended) return;
        pending = { reason: "error", detail: messageOf(e) };
        state = "stopped";
        try { if (recorder.state !== "inactive") recorder.stop(); } catch { /* egal */ }
        end("error", pending.detail);
      }
    });
  };

  recorder.onstop = (): void => {
    if (!pending) {
      const gone = stream.getAudioTracks().some((t) => t.readyState === "ended");
      pending = gone ? { reason: "track-ended" } : { reason: "error", detail: "recorder stopped unexpectedly" };
    }
    finishAfterDrain();
  };

  recorder.onerror = (ev: Event): void => {
    if (ended || pending) return;
    const inner = (ev as { error?: unknown }).error;
    pending = { reason: "error", detail: messageOf(inner ?? ev) };
    halt();
  };

  for (const track of stream.getAudioTracks()) {
    track.onended = (): void => {
      if (ended || pending) return;
      pending = { reason: "track-ended" };
      halt();
    };
  }

  try {
    recorder.start(opts.timesliceMs);
  } catch (e) {
    recorder.ondataavailable = null;
    recorder.onstop = null;
    recorder.onerror = null;
    release(stream, audioCtx);
    return { kind: "failed", message: messageOf(e) };
  }

  timer = deps.setInterval(() => {
    if (ended || state !== "recording") return;
    analyser.getFloatTimeDomainData(buf);
    const now = deps.now();
    const dtMs = now - last;
    last = now;
    opts.onFrame(buf.slice(), dtMs);
  }, opts.frameMs);

  // Nach dem Start, nicht davor: ein hängendes `addModule` darf keine Sekunde der Aufnahme kosten.
  const onPcm = opts.onPcm;
  if (onPcm) {
    void setupPcmTap(audioCtx, source, deps, (block) => {
      if (ended || state !== "recording") return;
      try { onPcm(block, audioCtx.sampleRate); } catch { /* Verbraucher-Fehler stoppt die Aufnahme nicht */ }
    }).then((res) => {
      if ("reason" in res) {
        try { opts.onPcmUnavailable?.(res.reason); } catch { /* best effort */ }
        return;
      }
      if (ended) {
        try { res.node.port.onmessage = null; res.node.disconnect(); } catch { /* best effort */ }
        return;
      }
      pcmNode = res.node;
    });
  }

  return {
    mimeType: recorder.mimeType || mime,
    get state() { return state; },
    pause(): void {
      if (state !== "recording") return;
      try { recorder.pause(); } catch { return; }
      state = "paused";
    },
    resume(): void {
      if (state !== "paused") return;
      try { recorder.resume(); } catch { return; }
      last = deps.now(); // die Pause zählt nicht
      state = "recording";
    },
    stop(): Promise<void> {
      if (!ended) {
        if (!pending) pending = { reason: "stopped" };
        halt();
      }
      return done;
    },
  };
}

export { extensionForMime, sniffMime } from "./audio-mime";
