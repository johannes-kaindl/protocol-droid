// vendored from obsidian-kit@0.160.0, src/apps/protocol-droid/obsidian/recording-session.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { createSignal } from "../../../code-kit/typed-emitter";
import {
  JOURNAL_DIR,
  openJournal,
  type BinaryStore,
  type FinalizedSegment,
  type Journal,
} from "../../../code-kit/chunk-journal";
import {
  createQualityState,
  frameStats,
  qualitySnapshot,
  updateQuality,
  type QualitySnapshot,
  type QualityState,
} from "../../../code-kit/audio-quality";
import {
  DEFAULT_MIME_PREFERENCE,
  startRecorder,
  type RecorderDeps,
  type RecorderEndReason,
  type RecorderHandle,
  type RecorderStartError,
} from "../../../code-kit/recorder";
import { joinVaultPath } from "../../../kit/vault-path";
import { meetingBaseName, meetingBody, meetingFrontmatter } from "../core/meeting";
import { initialSession, reduceSession, tick, type SessionEffect, type SessionInput, type SessionModel } from "../core/session-machine";
import { buildRecordingLog } from "../core/recording-log";
import { createMeetingFolder, type NoteRef } from "./meeting-folder";
import { extensionForMime, mimeForFileName } from "../../../code-kit/audio-mime";
import { errorMessage } from "../../../code-kit/error-message";
import { canonVaultDir } from "../../../kit/vault-path";
import { pathAfterRename } from "../../../code-kit/rel-path";
import { audioFileName, logEvents, writeRecordingLog } from "./recovery";

export { recoverAll } from "./recovery";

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
  | "note-update-failed"
  | "announce-failed"
  | "log-write-failed"
  | "folder-follow-failed"
  | "busy";

export const TIMESLICE_MS = 5000;
export const FRAME_MS = 100;
/** `audio/mp4` (→ `.m4a`) vor WebM: Obsidian ordnet `.webm` den Videos zu, und Obsidian Sync überträgt Videos nur, wenn sie eingeschaltet sind. Die Aufnahme vom iPhone
 *  kam deshalb ohne Audiodatei am Mac an (Plan 1b, B1). Geht `audio/mp4` nicht, gilt der Rest der Vorgabe des Rekorder-Bausteins. */
export const RECORDER_MIME_PREFERENCE: readonly string[] = ["audio/mp4", ...DEFAULT_MIME_PREFERENCE];
/** 48 kbit/s: Sprache, rund 22 MB je Stunde (Spec §3). */
export const RECORDER_BITS_PER_SECOND = 48000;

export interface SessionView {
  model: SessionModel;
  quality: QualitySnapshot | null;
  folder: string | null;
  /** Pfad der Notiz zur Aufnahme, solange sie bekannt ist (folgt einer Umbenennung); das Panel verlinkt sie nach dem Speichern. */
  notePath: string | null;
  /** Meldung, die nicht den Aufnahmezustand ändert (Ankündigung nicht gespeichert, Start gesperrt, Protokoll nicht geschrieben): Code wie `SessionErrorCode`. */
  warning: string | null;
}

export type { NoteRef };

export interface RecordingSessionDeps {
  store: BinaryStore;
  recorderDeps: RecorderDeps;
  now(): Date;
  createNote(path: string, frontmatter: Record<string, unknown>, body: string): Promise<NoteRef>;
  /** Ordnername nach der Dateinamen-Richtlinie (`createMeetingFolder`). */
  safeFolderName?(name: string): string;
  /** Räumt eine leere, nie benutzte Notiz weg (Entladen während des Anlegens). Fehlt es, bleibt sie liegen. */
  removeNote?(note: NoteRef): Promise<void>;
  liveVad?: LiveVad;
  /** Merkt den Wurzelordner einer Aufnahme (M9): eine offene Aufnahme bleibt nach einem Ordnerwechsel in den Einstellungen auffindbar. */
  rememberRoot?(root: string): void | Promise<void>;
  /** Kit `frontmatter-patch`: setzt die genannten Schlüssel, der Rest der Notiz bleibt byte-gleich. */
  updateFrontmatter(path: string, patch: Record<string, unknown>): Promise<void>;
  /** `null`, wenn nicht verfügbar. */
  wakeLock(): Promise<{ release(): Promise<void> } | null>;
}

export interface SessionSettings {
  rootFolder: string;
  deviceId?: string;
  keepScreenOn: boolean;
  /** Verarbeitung des Browsers am Mikrofon: `browser` = Vorgabe des Browsers, `off` = Echo-, Rausch- und Pegelautomatik aus (Plan 2, Aufgabe 10). */
  micProcessing?: "browser" | "off";
}

/** Modell-VAD während der Aufnahme (nur Desktop, geladenes Set, Einstellung): ein 16-kHz-Kontext, der PCM-Abgriff geht an den Worker, dessen Sprachurteil
 *  ersetzt in der Qualitätsmessung die Energie-Hysterese. Fehlt der Teil oder ist `enabled()` falsch (iPhone), bleibt der Rekorder ohne `onPcm` und ohne 16-kHz-Kontext. */
export interface LiveVad {
  enabled(): boolean;
  createAudioContext(): AudioContext;
  /** `resume`: Fortsetzen nach einer Unterbrechung (Segment ≥ 1), der Live-Text derselben Aufnahme bleibt stehen (P6 k2). */
  start(opts?: { resume: boolean }): void;
  feed(block: Float32Array): void;
  /** Lädt das Live-Modell vor dem Aufnahmestart vor (Panel geöffnet, Live-Text eingeschaltet); ohne Live-Text geschieht nichts. */
  warm?(): void;
  /** Der PCM-Abgriff kam nicht zustande (kein AudioWorklet, Frist, Ablehnung): die Aufnahme läuft ohne Modell-Urteil weiter, der Live-Text meldet die Pause. */
  unavailable?(reason: string): void;
  stop(): void;
  /** Letztes Urteil mit dem Zeitpunkt (ms, Uhr von `deps.now()`), zu dem es eintraf. */
  verdict(): { speech: boolean; at: number } | null;
}

/** Ein Urteil, das älter ist, zählt nicht: die Qualitätsmessung fällt dann auf das Energie-Gate zurück. */
export const VAD_FRESH_MS = 300;

function startErrorText(r: RecorderStartError): string {
  return r.kind === "failed" ? `start-failed: ${r.message}` : `${r.kind}: ${r.message}`;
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
  /** `true`, solange `createMeeting` läuft: Ordner und Notiz existieren schon, das Journal noch nicht. */
  private creating = false;
  private note: NoteRef | null = null;
  private warning: string | null = null;
  private title = "";
  private announced = false;
  private startedAt: Date = new Date(0);
  private stoppedAt: Date | null = null;
  private lock: { release(): Promise<void> } | null = null;
  private readonly changes = createSignal<SessionView>({ onListenerError: (e) => { console.error("protocol-droid: a session subscriber failed", e); } });
  private pending = 0;
  private tail: Promise<void> = Promise.resolve();
  /** Zählt jeden Start und jedes Fortsetzen nach Unterbrechung: ein Öffnungs-Effekt, dessen Epoche überholt ist, gehört zu einem verworfenen Start. */
  private epoch = 0;
  /** Erster Schreibfehler eines Chunks: auch dann sichtbar, wenn er erst im Nachlauf des Stopps auftritt (Zustand finalizing). */
  private chunkError: string | null = null;
  /** Titel und Ankündigung, wie das Panel sie gerade zeigt: der Befehl „starten oder stoppen“ startet damit, statt mit leerem Titel (Plan 1b, B3). */
  private draft: { title: string; announced: boolean } = { title: "", announced: false };

  /** Die Tracks des laufenden Rekorders: iOS meldet einen App-Wechsel oder Anruf als `mute` am Track, nicht als Ende (Plan 1b, B2). */
  private activeVad: LiveVad | null = null;
  private trackWatch: { tracks: MediaStreamTrack[]; sawMute: boolean; off(): void } | null = null;

  constructor(private readonly deps: RecordingSessionDeps, private readonly settings: () => SessionSettings) {}

  /** Meldet sofort den aktuellen Stand und danach jede Änderung. */
  subscribe(fn: (v: SessionView) => void): () => void {
    const off = this.changes.on(fn);
    try { fn(this.view()); } catch (e) { console.error("protocol-droid: a session subscriber failed", e); }
    return off;
  }

  async start(title: string, announced: boolean): Promise<void> {
    const step = reduceSession(this.model, { type: "start" });
    if (step.model === this.model) {
      // Doppelstart (Review Focus 5); nur während des Zusammensetzens sagt die Sitzung, warum nichts passiert.
      if (this.model.state === "finalizing") this.setWarning("busy");
      return;
    }
    // Nach einem Fehler oder Ende läuft u. U. noch das Zusammensetzen der vorigen Aufnahme; ein neuer Start würde dessen Felder überschreiben.
    if (this.pending > 0 && (this.model.state === "failed" || this.model.state === "done")) { this.setWarning("busy"); return; }
    this.warning = null;
    this.epoch++;
    this.chunkError = null;
    this.title = title;
    this.announced = announced;
    this.startedAt = this.deps.now();
    this.stoppedAt = null;
    this.qualityState = createQualityState();
    this.snapshot = null;
    this.folder = null;
    this.note = null;
    this.journal = null;
    this.model = step.model;
    this.publish();
    await this.enqueue(step.effects);
  }

  /** Ändert den Entwurf. Eine echte Änderung geht an alle Panels (Seitenleiste und Tab zeigen denselben Entwurf, der zuletzt getippte gilt). */
  setDraft(patch: Partial<{ title: string; announced: boolean }>): void {
    const next = { ...this.draft, ...patch };
    if (next.title === this.draft.title && next.announced === this.draft.announced) return;
    this.draft = next;
    this.publish();
  }

  getDraft(): { title: string; announced: boolean } { return { ...this.draft }; }

  startFromDraft(): Promise<void> {
    return this.start(this.draft.title.trim(), this.draft.announced);
  }

  /** Aktueller Zustand (für Befehle, die je nach Zustand verschieden wirken). */
  state(): SessionModel["state"] { return this.model.state; }

  /** Aufgenommene Zeit der laufenden oder zuletzt beendeten Aufnahme (ohne Pausen). */
  elapsedMs(): number { return this.model.elapsedMs; }

  pause(): void { void this.dispatch({ type: "pause" }); }

  async resume(): Promise<void> {
    if (this.model.state === "interrupted") this.epoch++;
    await this.dispatch({ type: "resume" });
  }

  /** Obsidians `rename`-Ereignis: wird der Besprechungsordner (oder ein Ordner darüber) während der Aufnahme umbenannt oder verschoben, wandert er samt
   *  `.recording-parts` mit; das Journal schreibt ab dem nächsten Teil in den neuen Pfad (`Journal.rebase`, reiht sich hinter den laufenden Schreibvorgang ein).
   *  Ein Teil, der genau zwischen Umbenennen und Ereignis geschrieben wird, scheitert weiter am alten Pfad (Fenster von Millisekunden, die Aufnahme endet dann als
   *  „Failed“ mit wiederherstellbaren Teilen). Scheitert das Nachführen selbst, bleibt eine Meldung und der alte Pfad. */
  async onRename(oldPath: string, newPath: string): Promise<void> {
    const folder = this.folder;
    if (folder === null) return;
    const next = pathAfterRename(canonVaultDir(folder), canonVaultDir(oldPath), canonVaultDir(newPath));
    if (next === null) return;
    const j = this.journal;
    if (j === null) {
      this.folder = next; // Anlegen läuft noch oder die Aufnahme ist beim Zusammensetzen: der Ordner heißt jetzt so
      return;
    }
    try {
      await j.rebase(next);
      this.folder = next;
    } catch (e) {
      this.setWarning(`folder-follow-failed: ${errorMessage(e)}`);
    }
  }

  /** Ordner der Aufnahme, deren Journal diese Sitzung gerade hält (sonst `null`): `recoverAll` darf ihn nicht anfassen. */
  activeFolder(): string | null {
    // Auch während des Anlegens: der Ordner steht dann schon im Vault, das Journal noch nicht, und `recover` darf ihn nicht für eine unfertige Aufnahme halten.
    return this.journal !== null || this.creating ? this.folder : null;
  }

  /** Gehört `folder` (wie ihn `findUnfinished` meldet) zur laufenden Aufnahme? Vergleicht normalisiert: Wurzel „/“, doppelte Schrägstriche und NFC/NFD machen aus demselben Ordner sonst zwei Namen. */
  isActive(folder: string): boolean {
    const active = this.activeFolder();
    return active !== null && canonVaultDir(active) === canonVaultDir(folder);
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

  /** Ändert die Ankündigung der laufenden Aufnahme in der Notiz. Scheitert das Schreiben, erscheint es als Meldung (`warning`), nicht als verlorenes Versprechen (M11). */
  async setAnnounced(v: boolean): Promise<void> {
    this.announced = v;
    if (this.note === null) return;
    try {
      await this.deps.updateFrontmatter(this.note.path(), { recording_announced: v });
    } catch (e) {
      this.setWarning(`announce-failed: ${errorMessage(e)}`);
    }
  }

  private setWarning(w: string | null): void {
    if (w === "busy" && this.warning !== null) return; // eine ernstere Meldung (Protokoll nicht geschrieben …) wird nicht überdeckt
    this.warning = w;
    this.publish();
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
    return { model: this.model, quality: this.snapshot, folder: this.folder, notePath: this.note?.path() ?? null, warning: this.warning };
  }

  /** Ein Abonnent, der wirft, darf weder die anderen noch den Ablauf der Sitzung (finalizing!) anhalten; der Fehler bleibt in der Konsole sichtbar (M10). */
  private publish(): void {
    const v = this.view();
    this.changes.emit(v);
  }

  private dispatch(input: SessionInput): Promise<void> {
    // Stopp, während das Mikrofon beim Fortsetzen (Segment ≥ 1) noch auf die Berechtigung wartet: die Teile der früheren Segmente sind sicher, Abschließen und Zusammensetzen
    // dürfen nicht hinter dem offenen `getUserMedia` in der Warteschlange stehen. Die späte Antwort wird als verirrter Rekorder verworfen (`current()` in `openRecorder`).
    const overtakes = input.type === "stop" && this.model.state === "starting" && this.model.segment >= 1;
    const step = reduceSession(this.model, input);
    if (step.model === this.model && step.effects.length === 0) return Promise.resolve();
    this.model = step.model;
    this.publish();
    return overtakes ? this.runEffects(step.effects) : this.enqueue(step.effects);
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
        this.stopVad();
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
    const vad = this.deps.liveVad?.enabled() === true ? this.deps.liveVad : null;
    this.stopVad();
    const recorderDeps: RecorderDeps = {
      ...base,
      getUserMedia: async (c) => { const st = await base.getUserMedia(c); opened.stream = st; return st; },
      ...(vad !== null ? { createAudioContext: () => vad.createAudioContext() } : {}),
    };
    if (vad !== null) { vad.start({ resume: !first }); this.activeVad = vad; }
    const r = await startRecorder(
      {
        deviceId: s.deviceId,
        timesliceMs: TIMESLICE_MS,
        frameMs: FRAME_MS,
        mimePreference: RECORDER_MIME_PREFERENCE,
        audioBitsPerSecond: RECORDER_BITS_PER_SECOND,
        // Roh nur mit der Modell-VAD (gemessen mit Silero am M5); ohne sie (iPhone, kein vad-Set) bleibt die Browser-Verarbeitung.
        ...(s.micProcessing === "off" && vad !== null ? { processing: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } } : {}),
        ...(vad !== null ? {
          onPcm: (block: Float32Array, rate: number) => { if (rate === 16000) vad.feed(block.slice()); },
          onPcmUnavailable: (reason: string) => { console.warn("protocol-droid: PCM tap unavailable, the energy gate stays in charge:", reason); vad.unavailable?.(reason); },
        } : {}),
        onChunk: (data) => this.onChunk(cycle, data),
        onFrame: (samples, dtMs) => this.onFrame(samples, dtMs),
        onEnded: (reason, detail) => this.onEnded(cycle, reason, detail),
      },
      recorderDeps,
    );
    const current = (): boolean => this.epoch === epoch && this.cycle === cycle && this.model.state === "starting";
    if ("kind" in r) {
      this.stopVad();
      if (current()) await this.dispatchInline({ type: "start-failed", reason: startErrorText(r) });
      return;
    }
    if (!current()) return this.discard(cycle, r);
    if (first) {
      try {
        await this.createMeeting();
      } catch (e) {
        await this.discard(cycle, r);
        await this.abandonMeeting();
        if (this.model.state === "starting") await this.dispatchInline({ type: "start-failed", reason: `start-failed: ${errorMessage(e)}` });
        return;
      }
      if (!current()) {
        // Entladen oder Stopp, während Ordner, Notiz und Journal entstanden: nichts davon wurde je benutzt.
        await this.discard(cycle, r);
        return this.abandonMeeting();
      }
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

  private stopVad(): void {
    const v = this.activeVad;
    this.activeVad = null;
    if (v !== null) { try { v.stop(); } catch { /* best effort */ } }
  }

  /** Ein Rekorder, den niemand mehr braucht (Start verworfen, Anlegen gescheitert): schließen, ohne Zustand zu ändern. */
  private async discard(cycle: Cycle, h: RecorderHandle): Promise<void> {
    cycle.reject(new Error("discarded"));
    try { await h.stop(); } catch { /* best effort */ }
    this.stopVad();
  }

  /** Ordner, Notiz und Journal erst anlegen, wenn das Mikrofon wirklich läuft (Review Focus 1). Nie in einen bestehenden Ordner schreiben.
   *  Jeder Schritt trägt sein Ergebnis sofort ein, damit `abandonMeeting` auch einen halb fertigen Anfang aufräumt. */
  private async createMeeting(): Promise<void> {
    this.creating = true;
    try {
      await this.createMeetingFolderAndJournal();
    } finally {
      this.creating = false;
    }
  }

  private async createMeetingFolderAndJournal(): Promise<void> {
    const { store } = this.deps;
    const made = await createMeetingFolder(
      this.deps,
      this.settings().rootFolder,
      meetingBaseName(this.startedAt, this.title),
      () => meetingFrontmatter({ start: this.startedAt, title: this.title, announced: this.announced, audio: [] }),
      meetingBody(),
      (folder) => { this.folder = folder; },
    );
    this.note = made.note;
    try { await this.deps.rememberRoot?.(made.root); } catch (e) { console.error("protocol-droid: remembering the recording folder failed", e); }
    this.journal = await openJournal(store, made.folder, () => this.deps.now());
  }

  /** Räumt Ordner, Notiz und Journal einer Aufnahme weg, die nie Audio bekommen hat (Entladen oder Fehler während des Anlegens).
   *  Alles Best-Effort und nur, was leer ist: ein Journal mit Teilen, ein Ordner mit fremden Dateien bleibt unberührt. */
  private async abandonMeeting(): Promise<void> {
    const { store } = this.deps;
    const folder = this.folder;
    const note = this.note;
    const journal = this.journal;
    this.journal = null;
    this.folder = null;
    this.note = null;
    if (folder === null) return;
    try {
      if (journal !== null && journal.manifest.segments.some((seg) => seg.parts.length > 0)) { this.journal = journal; this.folder = folder; this.note = note; return; }
      const jdir = joinVaultPath(folder, JOURNAL_DIR);
      if (await store.exists(jdir)) await store.rmdir(jdir, true);
      if (note !== null && this.deps.removeNote !== undefined) await this.deps.removeNote(note);
      const left = await store.list(folder);
      if (left.files.length === 0 && left.folders.length === 0) await store.rmdir(folder, false);
    } catch (e) {
      console.error("protocol-droid: cleaning up an unused recording folder failed", e);
    }
  }

  private async onChunk(cycle: Cycle, data: ArrayBuffer): Promise<void> {
    await cycle.ready; // ein Chunk kann vor dem Anlegen des Segments eintreffen
    const j = this.journal;
    if (j === null) throw new Error("no journal");
    try {
      await j.appendPart(cycle.segment, data);
    } catch (e) {
      // Kein Wiederholen (das Teil wäre doppelt). Nicht abwarten: der Fehler stoppt den Rekorder, und close-recorder wartet auf dessen Ende.
      this.chunkError ??= `write-failed: ${errorMessage(e)}`;
      void this.dispatch({ type: "write-failed", reason: `write-failed: ${errorMessage(e)}` });
      throw e;
    }
  }

  private onFrame(samples: Float32Array, dtMs: number): void {
    if (this.model.state !== "recording") return;
    this.model = tick(this.model, dtMs);
    const stats = frameStats(samples);
    const verdict = this.activeVad?.verdict() ?? null;
    // Das Modell-Urteil gilt nur, solange es frisch ist; sonst entscheidet das Energie-Gate wie ohne Modell.
    if (verdict !== null && this.deps.now().getTime() - verdict.at <= VAD_FRESH_MS) stats.speech = verdict.speech;
    this.qualityState = updateQuality(this.qualityState, stats, dtMs);
    this.snapshot = qualitySnapshot(this.qualityState);
    this.publish();
  }

  private onEnded(cycle: Cycle, reason: RecorderEndReason, _detail?: string): void {
    if (cycle !== this.cycle || reason === "stopped") return;
    // Mikrofon- oder Rekorderfehler ist eine Unterbrechung: die Teile bleiben, Fortsetzen oder Stopp bleiben möglich.
    this.handle = null;
    this.stopVad();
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
      await this.dispatchInline({ type: "write-failed", reason: `write-failed: ${errorMessage(e)}` });
    }
  }

  /** `aufnahme.json` aus dem Journal schreiben, solange es noch da ist (danach liefert nur noch die Wiederherstellung Ereignisse). Ein vorhandenes bleibt unverändert.
   *  Das Protokoll ist Zugabe: scheitert das Schreiben, wird trotzdem zusammengesetzt, und die Meldung sagt es. */
  private async writeLog(j: Journal): Promise<void> {
    const segments = j.manifest.segments
      .filter((seg) => seg.parts.length > 0)
      .map((seg) => {
        const file = audioFileName(seg.index, extensionForMime(seg.mimeType) ?? "webm");
        return {
          file,
          mime: seg.mimeType !== "application/octet-stream" ? seg.mimeType : (mimeForFileName(file) ?? "application/octet-stream"),
          bytes: seg.parts.reduce((sum, part) => sum + part.bytes, 0),
        };
      });
    if (segments.length === 0 || this.folder === null) return;
    try {
      await writeRecordingLog(this.deps.store, this.folder, buildRecordingLog({
        startedAt: this.startedAt.toISOString(),
        source: "recording",
        segments,
        events: logEvents(j.manifest),
      }));
    } catch (e) {
      this.warning = `log-write-failed: ${errorMessage(e)}`;
    }
  }

  private async finalize(): Promise<void> {
    const j = this.journal;
    try {
      if (j === null) return await this.finalFail("no-audio");
      let segments: FinalizedSegment[];
      try {
        await this.writeLog(j);
        segments = await j.finalize((segment, mime) => audioFileName(segment, extensionForMime(mime) ?? "webm"));
      } catch (e) {
        this.journal = null; // die Sitzung hält den Ordner nicht mehr; die Teile bleiben und `recover` darf ihn anfassen
        return await this.finalFail(`finalize-failed: ${errorMessage(e)}`);
      }
      this.journal = null;
      if (segments.length === 0) return await this.finalFail("no-audio");
      const note = this.note;
      if (note !== null) {
        const end = this.stoppedAt ?? this.deps.now();
        const fm = meetingFrontmatter({ start: this.startedAt, title: this.title, announced: this.announced, audio: segments.map((s) => s.path), end });
        try {
          // Der Pfad der Notiz wird jetzt gelesen, nicht beim Anlegen: eine Umbenennung während der Aufnahme bricht das Ergänzen nicht.
          await this.deps.updateFrontmatter(note.path(), { audio: fm["audio"], end: fm["end"], duration_min: fm["duration_min"] });
        } catch (e) {
          // Das Audio ist gespeichert; nur die Notiz ließ sich nicht ergänzen (z. B. gelöscht). Die Meldung nennt, wo die Datei liegt.
          return await this.finalFail(`note-update-failed: ${segments.map((x) => x.path).join(", ")} (${errorMessage(e)})`);
        }
      }
      // Ein Chunk des Nachlaufs konnte nicht geschrieben werden: die Datei existiert, aber das Ende fehlt. Nie „gespeichert“ melden.
      if (this.chunkError !== null) return await this.finalFail(this.chunkError);
      await this.dispatchInline({ type: "finalized" });
      // Die Aufnahme ist gespeichert: Titel und Ankündigung gehören zu ihr, nicht zur nächsten (Plan 1b).
      this.draft = { title: "", announced: false };
    } finally {
      this.unwatchTracks();
      this.stopVad();
      await this.releaseLock();
      if (this.warning === "busy") this.warning = null;
      if (this.model.state === "done") this.snapshot = null;
      this.publish();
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
