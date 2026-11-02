import {
  findUnfinished,
  JOURNAL_DIR,
  openJournal,
  recoverJournal,
  type BinaryStore,
  type FinalizedSegment,
  type Journal,
  type JournalManifest,
} from "../vendor/code-kit/chunk-journal";
import {
  createQualityState,
  frameStats,
  qualitySnapshot,
  updateQuality,
  type QualitySnapshot,
  type QualityState,
} from "../vendor/code-kit/audio-quality";
import {
  extensionForMime,
  sniffMime,
  startRecorder,
  type RecorderDeps,
  type RecorderEndReason,
  type RecorderHandle,
  type RecorderStartError,
} from "../vendor/code-kit/recorder";
import { localTime } from "../vendor/code-kit/local-stamp";
import { joinVaultPath, normalizeVaultDir } from "../vendor/kit/vault-path";
import { meetingBaseName, meetingBody, meetingFrontmatter } from "../core/meeting";
import { initialSession, reduceSession, tick, type SessionEffect, type SessionInput, type SessionModel } from "../core/session-machine";

/** Aufnahme-Sitzung: verdrahtet den reinen Automaten (`core/session-machine`) mit Rekorder, Journal, Notiz und Wake Lock.
 *  Importiert `obsidian` nicht; alles Äußere kommt über `RecordingSessionDeps` (testbar mit Fakes).
 *  Der Automat ist die einzige Quelle für Zustandswechsel: die Sitzung speist Eingaben ein und führt die zurückgegebenen Effekte der Reihe nach aus. */

/** Fehlercodes in `SessionModel.error`: `"<code>"` oder `"<code>: <Detail>"`. Die Oberfläche (Task 10) übersetzt sie. */
export type SessionErrorCode =
  | "permission-denied"
  | "no-device"
  | "unsupported"
  | "start-failed"
  | "write-failed"
  | "no-audio"
  | "finalize-failed"
  | "note-update-failed";

export const TIMESLICE_MS = 5000;
export const FRAME_MS = 100;

export interface SessionView {
  model: SessionModel;
  quality: QualitySnapshot | null;
  folder: string | null;
}

export interface RecordingSessionDeps {
  store: BinaryStore;
  recorderDeps: RecorderDeps;
  now(): Date;
  createNote(path: string, frontmatter: Record<string, unknown>, body: string): Promise<void>;
  /** Kit `frontmatter-patch`: setzt die genannten Schlüssel, der Rest der Notiz bleibt byte-gleich. */
  updateFrontmatter(path: string, patch: Record<string, unknown>): Promise<void>;
  /** `null`, wenn nicht verfügbar. */
  wakeLock(): Promise<{ release(): Promise<void> } | null>;
}

export interface SessionSettings {
  rootFolder: string;
  deviceId?: string;
  keepScreenOn: boolean;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
/** Ordnerpfad in der Form, die Obsidians Adapter zurückgibt (ohne Rand-Schrägstriche, NFC); für Vergleiche, nie für Namen auf der Platte. */
const canon = (path: string): string => normalizeVaultDir(path).normalize("NFC");

function startErrorText(r: RecorderStartError): string {
  return r.kind === "failed" ? `start-failed: ${r.message}` : `${r.kind}: ${r.message}`;
}

/** Segment 1 `aufnahme.<ext>`, ab 2 `aufnahme-<n>.<ext>` (Spec §3: Dateinamen nie überschreiben). */
function audioFileName(segment: number, ext: string): string {
  return segment <= 1 ? `aufnahme.${ext}` : `aufnahme-${segment}.${ext}`;
}

function extFor(mime: string): string | null {
  return mime === "application/octet-stream" ? null : extensionForMime(mime);
}

async function ensureDir(store: BinaryStore, dir: string): Promise<void> {
  let acc = "";
  for (const part of normalizeVaultDir(dir).split("/").filter((p) => p !== "")) {
    acc = acc === "" ? part : `${acc}/${part}`;
    if (!(await store.exists(acc))) await store.mkdir(acc);
  }
}

interface Cycle {
  /** Wird frei, sobald das Segment dieses Rekorderlaufs im Journal angelegt ist; Chunks warten darauf. */
  ready: Promise<void>;
  resolve(): void;
  reject(e: unknown): void;
  segment: number;
}

function newCycle(): Cycle {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const ready = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  ready.catch(() => undefined);
  return { ready, resolve, reject, segment: 0 };
}

export class RecordingSession {
  private model: SessionModel = initialSession();
  private qualityState: QualityState = createQualityState();
  private snapshot: QualitySnapshot | null = null;
  private handle: RecorderHandle | null = null;
  private journal: Journal | null = null;
  private cycle: Cycle | null = null;
  private folder: string | null = null;
  private notePath: string | null = null;
  private title = "";
  private announced = false;
  private startedAt: Date = new Date(0);
  private stoppedAt: Date | null = null;
  private lock: { release(): Promise<void> } | null = null;
  private readonly listeners = new Set<(v: SessionView) => void>();
  private pending = 0;
  private tail: Promise<void> = Promise.resolve();
  /** Zählt jeden Start und jedes Fortsetzen nach Unterbrechung: ein Öffnungs-Effekt, dessen Epoche überholt ist, gehört zu einem verworfenen Start. */
  private epoch = 0;
  /** Erster Schreibfehler eines Chunks: auch dann sichtbar, wenn er erst im Nachlauf des Stopps auftritt (Zustand finalizing). */
  private chunkError: string | null = null;
  /** Titel und Ankündigung, wie das Panel sie gerade zeigt: der Befehl „starten oder stoppen“ startet damit, statt mit leerem Titel (Plan 1b, B3). */
  private draft: { title: string; announced: boolean } = { title: "", announced: false };

  /** Die Tracks des laufenden Rekorders: iOS meldet einen App-Wechsel oder Anruf als `mute` am Track, nicht als Ende (Plan 1b, B2). */
  private trackWatch: { tracks: MediaStreamTrack[]; sawMute: boolean; off(): void } | null = null;

  constructor(private readonly deps: RecordingSessionDeps, private readonly settings: () => SessionSettings) {}

  /** Meldet sofort den aktuellen Stand und danach jede Änderung. */
  subscribe(fn: (v: SessionView) => void): () => void {
    this.listeners.add(fn);
    fn(this.view());
    return () => { this.listeners.delete(fn); };
  }

  async start(title: string, announced: boolean): Promise<void> {
    const step = reduceSession(this.model, { type: "start" });
    if (step.model === this.model) return; // Doppelstart (Review Focus 5)
    // Nach einem Fehler oder Ende läuft u. U. noch das Zusammensetzen der vorigen Aufnahme; ein neuer Start würde dessen Felder überschreiben.
    if (this.pending > 0 && (this.model.state === "failed" || this.model.state === "done")) return;
    this.epoch++;
    this.chunkError = null;
    this.title = title;
    this.announced = announced;
    this.startedAt = this.deps.now();
    this.stoppedAt = null;
    this.qualityState = createQualityState();
    this.snapshot = null;
    this.folder = null;
    this.notePath = null;
    this.journal = null;
    this.model = step.model;
    this.publish();
    await this.enqueue(step.effects);
  }

  setDraft(patch: Partial<{ title: string; announced: boolean }>): void {
    this.draft = { ...this.draft, ...patch };
  }

  getDraft(): { title: string; announced: boolean } { return { ...this.draft }; }

  startFromDraft(): Promise<void> {
    return this.start(this.draft.title.trim(), this.draft.announced);
  }

  /** Aktueller Zustand (für Befehle, die je nach Zustand verschieden wirken). */
  state(): SessionModel["state"] { return this.model.state; }

  pause(): void { void this.dispatch({ type: "pause" }); }

  async resume(): Promise<void> {
    if (this.model.state === "interrupted") this.epoch++;
    await this.dispatch({ type: "resume" });
  }

  /** Ordner der Aufnahme, deren Journal diese Sitzung gerade hält (sonst `null`): `recoverAll` darf ihn nicht anfassen. */
  activeFolder(): string | null {
    return this.journal !== null ? this.folder : null;
  }

  /** Gehört `folder` (wie ihn `findUnfinished` meldet) zur laufenden Aufnahme? Vergleicht normalisiert: Wurzel „/“, doppelte Schrägstriche und NFC/NFD machen aus demselben Ordner sonst zwei Namen. */
  isActive(folder: string): boolean {
    const active = this.activeFolder();
    return active !== null && canon(active) === canon(folder);
  }

  async stop(): Promise<void> {
    const s = this.model;
    if (s.state === "recording" || s.state === "paused" || s.state === "interrupted" || (s.state === "starting" && s.segment >= 1)) this.stoppedAt = this.deps.now();
    await this.dispatch({ type: "stop" });
  }

  /** Schreibt das stop-Ereignis und stoppt den Rekorder, finalisiert nicht: die geschriebenen Teile sind die Sicherung (Review Focus 3). */
  async unload(): Promise<void> {
    this.unwatchTracks();
    await this.dispatch({ type: "unload" });
    await this.releaseLock();
    this.journal = null;
  }

  async setAnnounced(v: boolean): Promise<void> {
    this.announced = v;
    if (this.notePath !== null) await this.deps.updateFrontmatter(this.notePath, { recording_announced: v });
  }

  /** Rückkehr in den Vordergrund: nur den Wake Lock neu anfordern. Das Mikrofon öffnet erst ein Klick auf Fortsetzen (Nutzergeste für iOS). */
  async handleVisibility(visible: boolean): Promise<void> {
    const s = this.model.state;
    if (visible && (s === "recording" || s === "paused") && this.handle?.state === "stopped") {
      // Der Rekorder ist ohne Ereignis an uns zu Ende gegangen (z. B. in der Zeit, in der die Seite eingefroren war): als Unterbrechung buchen.
      this.handle = null;
      void this.dispatch({ type: "track-ended" });
    } else if (visible && s === "recording" && this.handle !== null && this.captureWasLost()) {
      // App-Wechsel am iPhone: der Track war stumm (oder ist es noch), der Rekorder läuft weiter und schriebe Stille. Beenden und als Unterbrechung buchen,
      // damit Fortsetzen ein neues Segment (mit Nutzergeste) öffnet, statt eine Lücke als „Aufnahme läuft“ auszugeben.
      // `handle` bleibt bis zum Ende von `stop()` gesetzt: ein Stopp des Nutzers in diesem Fenster wartet dann auf dasselbe Ende (close-recorder), und der letzte Chunk
      // kommt vor dem Zusammensetzen im Journal an.
      const h = this.handle;
      try { await h.stop(); } catch { /* best effort */ }
      if (this.handle === h && this.model.state === "recording") {
        this.handle = null;
        this.unwatchTracks();
        await this.dispatch({ type: "track-ended" });
      }
    }
    if (visible && (s === "starting" || s === "recording" || s === "paused" || s === "interrupted")) {
      await this.acquireLock(true);
      // Gestoppt, während die Anforderung lief: nicht für immer wach halten.
      const after = this.model.state;
      if (after !== "starting" && after !== "recording" && after !== "paused" && after !== "interrupted") await this.releaseLock();
    }
  }

  /** Stumm gewesen (Ereignis `mute` seit dem Öffnen), noch stumm oder beendet? */
  private captureWasLost(): boolean {
    const w = this.trackWatch;
    if (w === null) return false;
    return w.sawMute || w.tracks.some((t) => t.muted || t.readyState === "ended");
  }

  private watchTracks(stream: MediaStream | null): void {
    this.unwatchTracks();
    if (stream === null) return;
    const tracks = stream.getAudioTracks();
    const watch = { tracks, sawMute: false, off: (): void => undefined };
    const onMute = (): void => { watch.sawMute = true; };
    for (const t of tracks) t.addEventListener("mute", onMute);
    watch.off = (): void => { for (const t of tracks) t.removeEventListener("mute", onMute); };
    this.trackWatch = watch;
  }

  private unwatchTracks(): void {
    this.trackWatch?.off();
    this.trackWatch = null;
  }

  // — Eingaben und Effekte —

  private view(): SessionView {
    return { model: this.model, quality: this.snapshot, folder: this.folder };
  }

  private publish(): void {
    const v = this.view();
    for (const fn of [...this.listeners]) fn(v);
  }

  private dispatch(input: SessionInput): Promise<void> {
    const step = reduceSession(this.model, input);
    if (step.model === this.model && step.effects.length === 0) return Promise.resolve();
    this.model = step.model;
    this.publish();
    return this.enqueue(step.effects);
  }

  /** Aus einem Effekt heraus: reduzieren und die Folgeeffekte gleich ausführen (über die Warteschlange liefe es in eine Selbstsperre). */
  private async dispatchInline(input: SessionInput): Promise<void> {
    const step = reduceSession(this.model, input);
    this.model = step.model;
    this.publish();
    await this.runEffects(step.effects);
  }

  /** Effekte laufen streng nacheinander. Ist nichts in Arbeit, beginnt der erste Effekt SYNCHRON im Aufrufstapel (iOS: `startRecorder`
   *  muss vor dem ersten `await` im Klick laufen). */
  private enqueue(effects: SessionEffect[]): Promise<void> {
    if (effects.length === 0) return Promise.resolve();
    const run = (): Promise<void> => this.runEffects(effects);
    const p = this.pending === 0 ? run() : this.tail.then(run);
    this.pending++;
    this.tail = p.then(
      () => undefined,
      () => undefined,
    ).then(() => { this.pending--; });
    return this.tail;
  }

  private async runEffects(effects: SessionEffect[]): Promise<void> {
    for (const e of effects) await this.runEffect(e);
  }

  private async runEffect(e: SessionEffect): Promise<void> {
    switch (e.type) {
      case "open-recorder": return this.openRecorder();
      case "pause-recorder": this.handle?.pause(); return;
      case "resume-recorder":
        this.handle?.resume();
        // Eine Stummschaltung während der Pause ist erledigt, wenn der Track wieder spricht; sonst bucht die nächste Rückkehr eine Unterbrechung.
        if (this.trackWatch !== null) this.trackWatch.sawMute = this.trackWatch.tracks.some((t) => t.muted);
        return;
      case "close-recorder": {
        const h = this.handle;
        this.handle = null;
        if (h !== null) await h.stop();
        return;
      }
      case "journal-event": return this.journalEvent(e.kind);
      case "finalize": return this.finalize();
      case "show-error": return; // die Meldung steht in model.error und ist veröffentlicht
    }
  }

  private async openRecorder(): Promise<void> {
    // Ein Öffnungs-Effekt, der hinter einem laufenden wartete, während der Nutzer stoppte: nichts mehr zu öffnen.
    if (this.model.state !== "starting") return;
    const epoch = this.epoch;
    const cycle = newCycle();
    this.cycle = cycle;
    const first = this.model.segment === 0;
    const s = this.settings();
    this.unwatchTracks();
    // Den Strom mitschneiden, den der Rekorder öffnet: sein Track meldet den App-Wechsel (`mute`).
    const opened: { stream: MediaStream | null } = { stream: null };
    const base = this.deps.recorderDeps;
    const recorderDeps: RecorderDeps = { ...base, getUserMedia: async (c) => { const st = await base.getUserMedia(c); opened.stream = st; return st; } };
    const r = await startRecorder(
      {
        deviceId: s.deviceId,
        timesliceMs: TIMESLICE_MS,
        frameMs: FRAME_MS,
        onChunk: (data) => this.onChunk(cycle, data),
        onFrame: (samples, dtMs) => this.onFrame(samples, dtMs),
        onEnded: (reason, detail) => this.onEnded(cycle, reason, detail),
      },
      recorderDeps,
    );
    const current = (): boolean => this.epoch === epoch && this.cycle === cycle && this.model.state === "starting";
    if ("kind" in r) {
      if (current()) await this.dispatchInline({ type: "start-failed", reason: startErrorText(r) });
      return;
    }
    if (!current()) return this.discard(cycle, r);
    if (first) {
      try {
        await this.createMeeting();
      } catch (e) {
        await this.discard(cycle, r);
        if (this.model.state === "starting") await this.dispatchInline({ type: "start-failed", reason: `start-failed: ${message(e)}` });
        return;
      }
      if (!current()) return this.discard(cycle, r);
    }
    this.handle = r;
    this.watchTracks(opened.stream);
    await this.dispatchInline({ type: "started", mimeType: r.mimeType });
    // Das Mikrofon kann zwischen Öffnen und `started` verschwunden sein (Anlegen dauerte): als Unterbrechung buchen.
    // (`this.model` hat sich während des `await` geändert; die Typprüfung sieht das nicht, daher über den Getter.)
    if (r.state === "stopped" && this.handle === r && this.state() === "recording") {
      this.handle = null;
      void this.dispatch({ type: "track-ended" });
    }
    if (this.state() === "recording" && this.lock === null) void this.acquireLock(false);
  }

  /** Ein Rekorder, den niemand mehr braucht (Start verworfen, Anlegen gescheitert): schließen, ohne Zustand zu ändern. */
  private async discard(cycle: Cycle, h: RecorderHandle): Promise<void> {
    cycle.reject(new Error("discarded"));
    try { await h.stop(); } catch { /* best effort */ }
  }

  /** Ordner, Notiz und Journal erst anlegen, wenn das Mikrofon wirklich läuft (Review Focus 1). Nie in einen bestehenden Ordner schreiben. */
  private async createMeeting(): Promise<void> {
    const { store } = this.deps;
    const root = normalizeVaultDir(this.settings().rootFolder);
    await ensureDir(store, root);
    const base = meetingBaseName(this.startedAt, this.title);
    let name = base;
    let n = 1;
    while (await store.exists(joinVaultPath(root, name))) name = `${base}-${++n}`;
    const folder = joinVaultPath(root, name);
    await store.mkdir(folder);
    const notePath = joinVaultPath(folder, `${name}.md`);
    await this.deps.createNote(
      notePath,
      meetingFrontmatter({ start: this.startedAt, title: this.title, announced: this.announced, audio: [] }),
      meetingBody(),
    );
    this.journal = await openJournal(store, folder, () => this.deps.now());
    this.folder = folder;
    this.notePath = notePath;
  }

  private async onChunk(cycle: Cycle, data: ArrayBuffer): Promise<void> {
    await cycle.ready; // ein Chunk kann vor dem Anlegen des Segments eintreffen
    const j = this.journal;
    if (j === null) throw new Error("no journal");
    try {
      await j.appendPart(cycle.segment, data);
    } catch (e) {
      // Kein Wiederholen (das Teil wäre doppelt). Nicht abwarten: der Fehler stoppt den Rekorder, und close-recorder wartet auf dessen Ende.
      this.chunkError ??= `write-failed: ${message(e)}`;
      void this.dispatch({ type: "write-failed", reason: `write-failed: ${message(e)}` });
      throw e;
    }
  }

  private onFrame(samples: Float32Array, dtMs: number): void {
    if (this.model.state !== "recording") return;
    this.model = tick(this.model, dtMs);
    this.qualityState = updateQuality(this.qualityState, frameStats(samples), dtMs);
    this.snapshot = qualitySnapshot(this.qualityState);
    this.publish();
  }

  private onEnded(cycle: Cycle, reason: RecorderEndReason, _detail?: string): void {
    if (cycle !== this.cycle || reason === "stopped") return;
    // Mikrofon- oder Rekorderfehler ist eine Unterbrechung: die Teile bleiben, Fortsetzen oder Stopp bleiben möglich.
    this.handle = null;
    this.unwatchTracks();
    void this.dispatch({ type: "track-ended" });
  }

  private async journalEvent(kind: Extract<SessionEffect, { type: "journal-event" }>["kind"]): Promise<void> {
    const j = this.journal;
    const cycle = this.cycle;
    if (j === null) return;
    try {
      if (kind === "segment") {
        const index = await j.beginSegment(this.handle?.mimeType ?? "application/octet-stream", this.model.elapsedMs);
        await j.event("segment", this.model.elapsedMs);
        this.qualityState = createQualityState();
        this.snapshot = null;
        if (cycle !== null) { cycle.segment = index; cycle.resolve(); }
      } else {
        await j.event(kind, this.model.elapsedMs);
      }
    } catch (e) {
      cycle?.reject(e);
      await this.dispatchInline({ type: "write-failed", reason: `write-failed: ${message(e)}` });
    }
  }

  private async finalize(): Promise<void> {
    const j = this.journal;
    try {
      if (j === null) return await this.finalFail("no-audio");
      let segments: FinalizedSegment[];
      try {
        segments = await j.finalize((segment, mime) => audioFileName(segment, extFor(mime) ?? "webm"));
      } catch (e) {
        this.journal = null; // die Sitzung hält den Ordner nicht mehr; die Teile bleiben und `recover` darf ihn anfassen
        return await this.finalFail(`finalize-failed: ${message(e)}`);
      }
      this.journal = null;
      if (segments.length === 0) return await this.finalFail("no-audio");
      if (this.notePath !== null) {
        const end = this.stoppedAt ?? this.deps.now();
        const fm = meetingFrontmatter({ start: this.startedAt, title: this.title, announced: this.announced, audio: segments.map((s) => s.path), end });
        try {
          await this.deps.updateFrontmatter(this.notePath, { audio: fm["audio"], end: fm["end"], duration_min: fm["duration_min"] });
        } catch (e) {
          // Das Audio ist gespeichert; nur die Notiz ließ sich nicht ergänzen (z. B. umbenannt). Die Meldung nennt, wo die Datei liegt.
          return await this.finalFail(`note-update-failed: ${segments.map((x) => x.path).join(", ")} (${message(e)})`);
        }
      }
      // Ein Chunk des Nachlaufs konnte nicht geschrieben werden: die Datei existiert, aber das Ende fehlt. Nie „gespeichert“ melden.
      if (this.chunkError !== null) return await this.finalFail(this.chunkError);
      await this.dispatchInline({ type: "finalized" });
    } finally {
      this.unwatchTracks();
      await this.releaseLock();
      if (this.model.state === "done") { this.snapshot = null; this.publish(); }
    }
  }

  /** Nach einem Schreibfehler steht der Zustand schon auf `failed`; der erste Fehler bleibt der sichtbare. */
  private async finalFail(reason: string): Promise<void> {
    await this.dispatchInline({ type: "finalize-failed", reason });
  }

  private async acquireLock(force: boolean): Promise<void> {
    if (!this.settings().keepScreenOn) return;
    if (this.lock !== null && !force) return;
    await this.releaseLock();
    let lock: { release(): Promise<void> } | null = null;
    try { lock = await this.deps.wakeLock(); } catch { lock = null; }
    // Während der Anforderung gestoppt: nicht für immer wach halten.
    const st = this.state();
    if (lock !== null && st !== "starting" && st !== "recording" && st !== "paused" && st !== "interrupted") {
      try { await lock.release(); } catch { /* best effort */ }
      return;
    }
    this.lock = lock;
  }

  private async releaseLock(): Promise<void> {
    const l = this.lock;
    this.lock = null;
    if (l !== null) { try { await l.release(); } catch { /* best effort */ } }
  }
}

/** Das Manifest lesen, bevor die Wiederherstellung das Journal löscht. Der Dateiname gehört dem Kit-Journal (`manifest.json`); fehlt oder bricht es, ist das Ergebnis `null`. */
async function readManifest(store: BinaryStore, folder: string): Promise<JournalManifest | null> {
  try {
    return JSON.parse(new TextDecoder().decode(await store.readBinary(`${folder}/${JOURNAL_DIR}/manifest.json`))) as JournalManifest;
  } catch {
    return null;
  }
}

/** Container je Segment aus dem ersten Teil erkennen. Koppelt an das Teilnamensschema des Kits (`<segment>-<seq>.part`), das `recoverAll`-Test festhält. */
async function sniffExtensions(store: BinaryStore, folder: string): Promise<Map<number, string>> {
  const firstPart = new Map<number, { seq: number; path: string }>();
  try {
    for (const path of (await store.list(`${folder}/${JOURNAL_DIR}`)).files) {
      const m = /^(\d+)-(\d+)\.part$/.exec(baseName(path));
      if (m === null) continue;
      const segment = Number(m[1]);
      const seq = Number(m[2]);
      const cur = firstPart.get(segment);
      if (cur === undefined || seq < cur.seq) firstPart.set(segment, { seq, path });
    }
  } catch {
    return new Map();
  }
  const out = new Map<number, string>();
  for (const [segment, { path }] of firstPart) {
    try {
      const head = new Uint8Array((await store.readBinary(path)).slice(0, 16));
      const mime = sniffMime(head);
      const ext = mime === null ? null : extensionForMime(mime);
      if (ext !== null) out.set(segment, ext);
    } catch { /* unlesbar: Rückfall webm */ }
  }
  return out;
}

/** Stellt jede unfertige Aufnahme unter `rootFolder` wieder her und trägt `audio` (und `end`, wenn das Journal ein stop-Ereignis hat) in die Notiz ein.
 *  Ein kaputter Ordner blockiert die anderen nicht: sein Eintrag trägt `error` (Fehlercode, siehe `SessionErrorCode`). */
export async function recoverAll(
  deps: RecordingSessionDeps,
  rootFolder: string,
  /** Ordner, die nicht angefasst werden (die laufende Aufnahme: `RecordingSession.activeFolder()`). */
  skip: readonly (string | null)[] = [],
): Promise<{ folder: string; files: string[]; error?: string }[]> {
  const out: { folder: string; files: string[]; error?: string }[] = [];
  for (const folder of (await findUnfinished(deps.store, rootFolder)).filter((f) => !skip.some((x) => x !== null && canon(x) === canon(f)))) {
    const manifest = await readManifest(deps.store, folder);
    const sniffed = await sniffExtensions(deps.store, folder);
    let segments: FinalizedSegment[];
    try {
      segments = await recoverJournal(
        deps.store,
        folder,
        (segment, mime) => audioFileName(segment, extFor(mime) ?? sniffed.get(segment) ?? "webm"),
        () => deps.now(),
      );
    } catch (e) {
      out.push({ folder, files: [], error: `finalize-failed: ${message(e)}` });
      continue;
    }
    const files = segments.map((s) => s.path);
    if (files.length === 0) {
      out.push({ folder, files, error: "no-audio" });
      continue;
    }
    const entry: { folder: string; files: string[]; error?: string } = { folder, files };
    const notePath = joinVaultPath(folder, `${baseName(folder)}.md`);
    try {
      if (await deps.store.exists(notePath)) {
        const stop = [...(manifest?.events ?? [])].reverse().find((ev) => ev.kind === "stop");
        const start = manifest?.startedAt !== undefined ? new Date(manifest.startedAt) : deps.now();
        const end = stop !== undefined ? new Date(stop.at) : undefined;
        const fm = meetingFrontmatter({ start, title: "", announced: false, audio: files, end });
        await deps.updateFrontmatter(notePath, end === undefined ? { audio: fm["audio"] } : { audio: fm["audio"], end: localTime(end), duration_min: fm["duration_min"] });
      }
    } catch (e) {
      entry.error = `finalize-failed: ${message(e)}`;
    }
    out.push(entry);
  }
  return out;
}
