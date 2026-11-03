import { Notice, Platform, Plugin, getLanguage, normalizePath } from "obsidian";
import { pickLang, setLang } from "./vendor/code-kit/i18n";
import type { RecorderDeps } from "./vendor/code-kit/recorder";
import { RecordingSession, type RecordingSessionDeps, type SessionSettings } from "./obsidian/recording-session";
import { findUnfinishedIn, listUnfinished, recoverAllIn, recoveryRoots, canon, type RecoverEntry } from "./obsidian/recovery";
import { VaultBinaryStore } from "./obsidian/vault-binary-store";
import { vaultNotes } from "./obsidian/vault-notes";
import { ProtocolDroidView, VIEW_TYPE_PROTOCOL_DROID, activateView } from "./obsidian/hub-view";
import { bindStatusBar } from "./obsidian/status-bar";
import { bindSessionNotices } from "./obsidian/session-notices";
import { errorText } from "./obsidian/recording-panel";
import { ProtocolDroidSettingTab, browserDevices } from "./obsidian/settings-tab";
import { t } from "./i18n/strings";
import type { EngineHost } from "./obsidian/engine-host";
import { createEngineHost } from "./obsidian/engine-factory";
import { readMeetingAudio, type MeetingAudio } from "./obsidian/audio-input";
import { defaultAsrModel, type AssetSetId } from "./core/engine-manifest";
import { buildStreamArea } from "./vendor/kit-obsidian/stream-area";
import { createLiveVad } from "./obsidian/live-vad";
import { createLiveText, type LiveText } from "./obsidian/live-text";
import { transcribeNote, type Stage1Env } from "./obsidian/stage1-ui";
import { importFromDevice, importFromVault, type ImportEnv } from "./obsidian/import-ui";

/** `assetBaseUrl` gibt es nur für Entwicklung und Messung (lokaler Server statt Release); die Oberfläche kennt es nicht. */
export type ProtocolDroidSettings = SessionSettings & {
  assetBaseUrl?: string;
  /** Wurzelordner, in denen Aufnahmen begonnen wurden (M9): eine offene Aufnahme bleibt nach einem Ordnerwechsel auffindbar. Fehlt bei neuen Installationen. */
  knownRoots?: string[];
  /** Sprache der Besprechungen für die Spracherkennung (Plan 2, Aufgabe 9). */
  meetingLanguage: "de" | "en" | "auto";
  /** Modell der Spracherkennung (Menge aus `ASR_MODELS`); Vorgabe nach der Messung (decisions.md). */
  asrModel: AssetSetId;
  /** Stufe 1 startet von selbst, wenn eine Aufnahme gespeichert ist. */
  autoTranscribe: boolean;
  /** Während der Aufnahme entscheidet das Modell (Silero), was Sprache ist; Desktop mit geladenem Modell. */
  modelVad: boolean;
  /** Live-Text während der Aufnahme (Plan 2, Aufgabe 11); nur am Desktop mit geladenen Modellen, flüchtig. Vorgabe aus, bis die Messung (Schritt 5) ein Modell trägt. */
  liveText: boolean;
  /** Modell des Live-Textes (`asr-base` oder `asr-small`); Gerät ist das erste des Modells (wasm). Vorgabe `asr-base`, Messung folgt. */
  liveModel: AssetSetId;
};

/** Vorgabe der Mikrofon-Verarbeitung: bleibt `browser`, weil die Regel (aus nur, wenn `noisy` ohne Verarbeitung auf C10 mindestens 80 % meldet) nicht erfüllt ist (gemessen 9 %, Plan 2, Aufgabe 10, Schritt 5; decisions.md). */
export const DEFAULT_MIC_PROCESSING: "browser" | "off" = "browser";

export const DEFAULT_SETTINGS: ProtocolDroidSettings = {
  rootFolder: "Protocol Droid", deviceId: undefined, keepScreenOn: true, meetingLanguage: "de", asrModel: defaultAsrModel(typeof navigator !== "undefined" && "gpu" in navigator), autoTranscribe: false, modelVad: true, liveText: false, liveModel: "asr-base", micProcessing: DEFAULT_MIC_PROCESSING,
};

function rawLanguage(): string | null {
  try { return getLanguage(); } catch { return null; }
}

/** Die Browser-Globale, die der Rekorder braucht (im Test durch Fakes ersetzbar). */
function browserRecorderDeps(): RecorderDeps {
  return {
    getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
    MediaRecorderCtor: window.MediaRecorder,
    createAudioContext: () => new AudioContext(),
    // PCM-Abgriff (Modell-VAD, Live-Text): ohne diese beiden bliebe `onPcm` still ("no AudioWorklet support"), gemessen 2026-11-03.
    createWorkletModuleUrl: (source) => URL.createObjectURL(new Blob([source], { type: "text/javascript" })),
    ...(typeof AudioWorkletNode !== "undefined" ? { AudioWorkletNodeCtor: AudioWorkletNode } : {}),
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (id) => window.clearInterval(id),
    now: () => performance.now(),
  };
}

export default class ProtocolDroidPlugin extends Plugin {
  settings: ProtocolDroidSettings = { ...DEFAULT_SETTINGS };
  session: RecordingSession | null = null;
  /** Ordner mit unfertiger Aufnahme, beim Laden gefunden; Task 10 bietet daraus die Wiederherstellung an. */
  unfinished: string[] = [];
  /** Modell-Laufzeit (Worker, ONNX); nur am Desktop. Plan 2, Aufgabe 3. */
  engine: EngineHost | null = null;
  /** Audio einer Besprechung als Mono 16 kHz auf einer Achse (für Stufe 1 und die Messungen). */
  readonly audioInput = {
    readMeetingAudio: (files: string[]): Promise<MeetingAudio> =>
      readMeetingAudio(files, {
        readBinary: (path) => this.app.vault.adapter.readBinary(path),
        createContext: (channels, length, sampleRate) => new OfflineAudioContext(channels, length, sampleRate),
      }),
  };

  private deps: RecordingSessionDeps | null = null;
  private importEnv: ImportEnv | null = null;
  /** Das VAD-Set ist geladen und geprüft; die Sitzung fragt es synchron (`LiveVad.enabled`). */
  private vadComplete = false;
  /** Das Live-Modell ist geladen und geprüft. */
  private liveAsrComplete = false;
  /** Live-Text der laufenden Aufnahme (Plan 2, Aufgabe 11); der Strom gehört `liveVad`. */
  liveText!: LiveText;
  private stage1Env: Stage1Env | null = null;
  private unbindStatusBar: (() => void) | null = null;
  private unbindNotices: (() => void) | null = null;

  async onload(): Promise<void> {
    setLang(pickLang(rawLanguage()));
    const saved = (await this.loadData()) as Partial<ProtocolDroidSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
    this.settings.rootFolder = normalizePath(this.settings.rootFolder); // der Vergleich mit Adapter-Pfaden (activeFolder) braucht die normalisierte Form

    const notes = vaultNotes(this.app);
    const store = new VaultBinaryStore(this.app.vault.adapter);
    this.importEnv = { app: this.app, store, notes, rootFolder: () => this.settings.rootFolder };
    this.stage1Env = {
      app: this.app, notes, engine: () => this.engine, settings: () => this.settings, sessionState: () => this.session?.state() ?? "idle", pluginVersion: this.manifest.version,
    };
    this.liveText = createLiveText({
      enabled: () => this.liveTextOn(),
      model: () => this.settings.liveModel,
      language: () => this.settings.meetingLanguage,
    });
    this.deps = {
      store,
      recorderDeps: browserRecorderDeps(),
      now: () => new Date(),
      createNote: (path, fm, body) => notes.createNote(path, fm, body),
      removeNote: (note) => notes.removeNote(note),
      rememberRoot: (root) => this.rememberRoot(root),
      liveVad: createLiveVad({
        enabled: () => !Platform.isMobile && this.engine !== null && this.vadComplete && (this.settings.modelVad || this.liveTextOn()),
        useVerdict: () => this.settings.modelVad,
        text: this.liveText,
        engine: () => this.engine,
        now: () => Date.now(),
        createContext: () => new AudioContext({ sampleRate: 16000 }),
      }),
      updateFrontmatter: (path, patch) => notes.updateFrontmatter(path, patch),
      wakeLock: async () => {
        const wl = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
        return wl ? wl.request("screen") : null;
      },
    };
    this.session = new RecordingSession(this.deps, () => this.settings);
    this.rebuildEngine();
    void this.refreshVadReady();

    const session = this.session;
    // Live-Bereich: Streaming-Antwortbereich des Kits (UI-STANDARD §8), nur Tail; der Gedankenblock entsteht nie (lazy), Statuszeile bestückt das Panel.
    const live = { text: this.liveText, buildArea: (parent: HTMLElement) => buildStreamArea(parent, { strings: { reasoning: "" } }) };
    this.registerView(VIEW_TYPE_PROTOCOL_DROID, (leaf) => new ProtocolDroidView(leaf, session, live));
    this.addRibbonIcon("mic", t("statusbar.tooltip"), () => { void this.openView(); });
    this.registerCommands(session);
    this.unbindStatusBar = bindStatusBar(this.addStatusBarItem(), session, () => { void this.openView(); });
    this.unbindNotices = bindSessionNotices(session, { onFailed: () => { void this.refreshUnfinished(); } });
    this.addSettingTab(new ProtocolDroidSettingTab(this.app, this, {
      settings: this.settings,
      saveSettings: () => this.saveSettings(),
      listDevices: browserDevices,
    }));

    this.registerDomEvent(document, "visibilitychange", () => {
      void this.session?.handleVisibility(document.visibilityState === "visible");
    });
    // iOS: Rückkehr aus dem Hintergrund meldet nicht immer `visibilitychange`; `pageshow` fängt den Rest (Plan 1b, B2).
    this.registerDomEvent(window, "pageshow", () => { void this.session?.handleVisibility(document.visibilityState === "visible"); });
    this.app.workspace.onLayoutReady(() => {
      void this.refreshUnfinished().then((found) => {
        if (found.length > 0) new Notice(t("notice.unfinished"));
      });
    });
  }

  private registerCommands(session: RecordingSession): void {
    this.addCommand({
      id: "toggle-recording",
      name: t("cmd.toggle"),
      callback: () => {
        const s = session.state();
        if (s === "starting" || s === "finalizing") return; // Doppelauslösung: wie das Panel nichts tun, nie den Start verwerfen
        if (s === "idle" || s === "done" || s === "failed") {
          void session.startFromDraft();
          void this.openView();
        } else {
          void session.stop();
        }
      },
    });
    this.addCommand({
      id: "pause-recording",
      name: t("cmd.pause"),
      checkCallback: (checking) => {
        const s = session.state();
        if (s !== "recording" && s !== "paused" && s !== "interrupted") return false;
        if (!checking) { if (s === "recording") session.pause(); else void session.resume(); }
        return true;
      },
    });
    this.addCommand({ id: "open", name: t("cmd.open"), callback: () => { void this.openView(); } });
    const openNote = (path: string): void => { void this.app.workspace.openLinkText(path, "", false); };
    this.addCommand({
      id: "import-vault",
      name: t("cmd.importVault"),
      callback: () => { if (this.importEnv !== null) importFromVault(this.importEnv, openNote); },
    });
    this.addCommand({
      id: "import-file",
      name: t("cmd.importFile"),
      callback: () => { if (this.importEnv !== null) void importFromDevice(this.importEnv, openNote); },
    });
    this.addCommand({
      id: "transcribe",
      name: t("cmd.transcribe"),
      checkCallback: (checking) => {
        if (Platform.isMobile || this.stage1Env === null) return false; // Desktop-only (Plan 2): am iPhone gibt es die Laufzeit nicht
        const file = this.app.workspace.getActiveFile();
        if (file === null || file.extension !== "md") return false;
        if (!checking) {
          if (this.app.metadataCache.getFileCache(file)?.frontmatter?.["type"] !== "meeting") new Notice(t("stage1.notAMeeting"));
          else void transcribeNote(this.stage1Env, file);
        }
        return true;
      },
    });
    this.addCommand({
      id: "recover",
      name: t("cmd.recover"),
      checkCallback: (checking) => {
        if (this.unfinished.length === 0) return false;
        if (!checking) void this.recoverWithNotice();
        return true;
      },
    });
  }

  private async openView(): Promise<void> {
    await activateView(this.app);
  }

  private async recoverWithNotice(): Promise<void> {
    const res = await this.recover();
    const failed = res.filter((r) => r.error !== undefined);
    const ok = res.length - failed.length;
    if (ok > 0) new Notice(t("notice.recovered", ok));
    if (failed.length > 0) new Notice(t("notice.recoverFailed", failed.length, failed.map((f) => errorText(f.error ?? null)).join(" ")));
  }

  /** Live-Text läuft nur am Desktop, bei gesetzter Einstellung und mit geladenem VAD-Set und Live-Modell (sonst bleibt der Bereich im Panel aus). */
  private liveTextOn(): boolean {
    return !Platform.isMobile && this.settings.liveText && this.engine !== null && this.vadComplete && this.liveAsrComplete;
  }

  /** Fragt den Speicher, ob das VAD-Set und das Live-Modell vollständig da sind; nach dem Laden der Modelle erneut rufen. */
  async refreshVadReady(): Promise<void> {
    try { this.vadComplete = this.engine !== null && (await this.engine.status("vad")) === "complete"; } catch { this.vadComplete = false; }
    try { this.liveAsrComplete = this.engine !== null && (await this.engine.status(this.settings.liveModel)) === "complete"; } catch { this.liveAsrComplete = false; }
  }

  /** Baut den Engine-Host neu (nach Änderung von `assetBaseUrl`); am Handy gibt es keinen. */
  rebuildEngine(): EngineHost | null {
    this.engine?.dispose();
    this.engine = Platform.isMobile ? null : createEngineHost(this.settings.assetBaseUrl);
    return this.engine;
  }

  onunload(): void {
    this.engine?.dispose();
    // Obsidian wartet nicht auf Versprechen; die bereits geschriebenen Teile sind die Sicherung.
    this.unbindStatusBar?.();
    this.unbindNotices?.();
    void this.session?.unload();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /** Sucht unfertige Aufnahmen unter dem Zielordner. */
  async refreshUnfinished(): Promise<string[]> {
    if (this.deps === null) return [];
    try {
      const session = this.session;
      this.unfinished = (await findUnfinishedIn(this.deps.store, this.searchRoots())).filter((f) => !(session?.isActive(f) ?? false));
    } catch (e) {
      console.error("protocol-droid: search for unfinished recordings failed", e);
      this.unfinished = [];
    }
    return this.unfinished;
  }

  /** Stellt alle unfertigen Aufnahmen wieder her (Befehl `recover`), auch die in gemerkten früheren Ordnern. */
  async recover(): Promise<RecoverEntry[]> {
    if (this.deps === null) return [];
    const res = await recoverAllIn(this.deps, this.searchRoots(), () => [this.session?.activeFolder() ?? null]);
    await this.pruneKnownRoots();
    await this.refreshUnfinished();
    return res;
  }

  /** Wurzeln, in denen nach unfertigen Aufnahmen gesucht wird: der eingestellte Ordner und die gemerkten. */
  private searchRoots(): string[] {
    return recoveryRoots(this.settings.rootFolder, this.settings.knownRoots);
  }

  /** Merkt den Wurzelordner einer begonnenen Aufnahme, auch den eingestellten: wechselt der Nutzer später den Ordner, bleibt eine offene Aufnahme hier auffindbar
   *  (P4 B1: ein Vergleich mit dem eingestellten Ordner merkte nie etwas, denn die Sitzung liest dieselbe Einstellung). `pruneKnownRoots` räumt auf. */
  private async rememberRoot(root: string): Promise<void> {
    if ((this.settings.knownRoots ?? []).some((r) => canon(r) === canon(root))) return;
    this.settings.knownRoots = [...(this.settings.knownRoots ?? []), root];
    await this.saveSettings();
  }

  /** Nach der Wiederherstellung vergisst das Plugin gemerkte Ordner, in denen nichts Offenes mehr liegt. */
  private async pruneKnownRoots(): Promise<void> {
    const known = this.settings.knownRoots;
    if (known === undefined || known.length === 0 || this.deps === null) return;
    const keep: string[] = [];
    // Nur eine erfolgreiche, leere Suche lässt eine Wurzel fallen; scheitert sie (Adapterfehler), bleibt sie gemerkt (P4 B2).
    for (const root of known) {
      const found = await listUnfinished(this.deps.store, root);
      if (found === null || found.length > 0) keep.push(root);
    }
    if (keep.length === known.length) return;
    this.settings.knownRoots = keep;
    await this.saveSettings();
  }
}
