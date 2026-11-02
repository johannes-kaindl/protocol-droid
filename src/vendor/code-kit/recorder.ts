// vendored from code-kit@0.46.0, src/ts/web/recorder.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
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
 *  ablehnender `onChunk` als `"error"` zählt. Echo-Unterdrückung, Rauschfilter und
 *  Automatik-Pegel bleiben auf den Browser-Vorgaben; ob das taugt, ist eine Messfrage.
 *
 *  Ursprung: neu für protocol-droid (REGISTRY § Audio). `extensionForMime` und `sniffMime`
 *  stehen hier, weil dieselbe Mime-Frage bei jeder Aufnahme (auch Video) wiederkehrt. */

export const DEFAULT_MIME_PREFERENCE: readonly string[] = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
];

/** Der erste unterstützte Typ der Vorgabe-Liste, `null` wenn keiner geht. */
export function negotiateMime(
  isTypeSupported: (t: string) => boolean,
  preference: readonly string[] = DEFAULT_MIME_PREFERENCE,
): string | null {
  for (const t of preference) {
    let ok = false;
    try { ok = isTypeSupported(t); } catch { ok = false; }
    if (ok) return t;
  }
  return null;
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

export interface RecorderOptions {
  deviceId?: string;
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

export async function startRecorder(
  opts: RecorderOptions,
  deps: RecorderDeps,
): Promise<RecorderHandle | RecorderStartError> {
  const mime = negotiateMime((t) => deps.MediaRecorderCtor.isTypeSupported(t));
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
    stream = await deps.getUserMedia({
      audio: opts.deviceId ? { deviceId: { exact: opts.deviceId } } : true,
    });
  } catch (e) {
    closeContext(ctx);
    return mapStartError(e);
  }

  let recorder: MediaRecorder;
  let analyser: AnalyserNode;
  let buf: Float32Array<ArrayBuffer>;
  try {
    recorder = new deps.MediaRecorderCtor(stream, { mimeType: mime });
    const source = ctx.createMediaStreamSource(stream);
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

  const end = (reason: RecorderEndReason, detail?: string): void => {
    if (ended) return;
    ended = true;
    state = "stopped";
    try { deps.clearInterval(timer); } catch { /* best effort */ }
    disarmWatchdog();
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

/** Dateiendung zu einem Mime-Typ (Parameter nach „;“ und Groß-/Kleinschreibung egal). */
export function extensionForMime(mime: string): string | null {
  const base = (mime.split(";")[0] ?? "").trim().toLowerCase();
  switch (base) {
    case "audio/mp4": return "m4a";
    case "video/mp4": return "mp4";
    case "audio/webm":
    case "video/webm": return "webm";
    case "audio/ogg": return "ogg";
    case "audio/mpeg": return "mp3";
    case "audio/wav":
    case "audio/wave":
    case "audio/x-wav": return "wav";
    default: return null;
  }
}

/** Container aus den ersten Bytes erkennen (für Dateien, deren Mime verloren ging). */
export function sniffMime(head: Uint8Array): string | null {
  const at = (i: number, s: string): boolean => {
    if (head.length < i + s.length) return false;
    for (let k = 0; k < s.length; k++) if (head[i + k] !== s.charCodeAt(k)) return false;
    return true;
  };
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "audio/webm";
  if (at(4, "ftyp")) return "audio/mp4";
  if (at(0, "OggS")) return "audio/ogg";
  if (at(0, "RIFF") && at(8, "WAVE")) return "audio/wav";
  return null;
}
