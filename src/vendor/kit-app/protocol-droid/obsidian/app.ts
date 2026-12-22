// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/obsidian/app.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { createSignal } from "../../../code-kit/typed-emitter";
import { Notice, Platform, normalizePath, type App, type Plugin, type PluginManifest } from "obsidian";
import { openNote } from "../../../kit-obsidian/open-note";
import { watchFolder } from "../../../kit-obsidian/watch-folder";
import type { RecorderDeps } from "../../../code-kit/recorder";
import { RecordingSession, type RecordingSessionDeps, type SessionSettings } from "./recording-session";
import { findUnfinishedOrNull } from "../../../code-kit/chunk-journal";
import { canonVaultDir } from "../../../kit/vault-path";
import { planRecoveryIn, recoverAllIn, recoveryRoots, type RecoverEntry } from "./recovery";
import { vaultAdapterPort } from "../../../kit-obsidian/vault-adapter-port";
import { vaultNotes } from "./vault-notes";
import { ProtocolDroidView, VIEW_TYPE_PROTOCOL_DROID, activateView } from "./hub-view";
import { bindStatusBar, type StatusBarBinding } from "./status-bar";
import { STATUS_BAR_DEFAULT, statusBarEnabled } from "../../../kit-obsidian/status-bar-item";
import { bindRecordingPriority, bindSessionNotices } from "./session-notices";
import { errorText } from "./recording-panel";
import { ProtocolDroidSettingTab, browserDevices } from "./settings-tab";
import { t } from "../strings";
import type { EngineHost } from "./engine-host";
import { createEngineHost } from "./engine-factory";
import { decodeToTimeline, type AudioTimeline } from "../../../code-kit/decode-audio";
import { defaultAsrModel, type AssetSetId } from "../core/engine-manifest";
import { buildStreamArea } from "../../../kit-obsidian/stream-area";
import { createLiveVad } from "./live-vad";
import { createLiveText, type LiveText } from "./live-text";
import type { Stage1Progress, Stage1Result, TranscribeJobs } from "./stage1";
import { bindJobNotice, isRecordingState, noticeForResult, runTranscription, type Stage1Env } from "./stage1-ui";
import { ModelsController } from "./models-controller";
import { errorMessage } from "../../../code-kit/error-message";
import { createKeyedJob } from "../../../code-kit/keyed-job";
import { createMeetingsHost, transcribeContext } from "./meetings-host";
import { registerCliActions } from "../../../kit-obsidian/cli-actions";
import { cliState, protocolDroidCliActions, type CliEnv, type UnfinishedSearch } from "./cli";
import { transcribeBlock } from "../core/meetings-list";
import { blockText } from "./meetings-panel";
import { importFromDevice, importFromVault, type ImportEnv } from "./import-ui";

/** `assetBaseUrl` gibt es nur für Entwicklung und Messung (lokaler Server statt Release); die Oberfläche kennt es nicht. */
export type ProtocolDroidSettings = SessionSettings & {
  assetBaseUrl?: string;
  /** Wurzelordner, in denen Aufnahmen begonnen wurden (M9): eine offene Aufnahme bleibt nach einem Ordnerwechsel auffindbar. Fehlt bei neuen Installationen. */
  knownRoots?: string[];
  /** Sprache der Besprechungen für die Spracherkennung (Plan 2, Aufgabe 9). */
  meetingLanguage: "de" | "en" | "auto";
  /** Modell der Spracherkennung (Menge aus `ASR_MODELS`); Vorgabe nach der Messung (decisions.md). */
  asrModel: AssetSetId;
  /** Stufe 1 startet von selbst nach dem Speichern einer Aufnahme und nach einem Import, am Desktop, sobald die Modelle geladen sind und keine Aufnahme läuft. Vorgabe: an; ohne Modelle tut es nichts. */
  autoTranscribe: boolean;
  /** Während der Aufnahme entscheidet das Modell (Silero), was Sprache ist; Desktop mit geladenem Modell. */
  modelVad: boolean;
  /** Live-Text während der Aufnahme (Plan 2, Aufgabe 11); nur am Desktop mit geladenen Modellen, flüchtig. Vorgabe aus, bis die Messung (Schritt 5) ein Modell trägt. */
  liveText: boolean;
  /** Modell des Live-Textes (`asr-base` oder `asr-small`); Gerät ist das erste des Modells (wasm). Vorgabe `asr-base`, Messung folgt. */
  liveModel: AssetSetId;
  /** Statusleisten-Eintrag während der Aufnahme (UI-STANDARD §8 „Statusleisten-Eintrag“); Vorgabe an, ein gespeicherter Nicht-Boolean fällt auf die Vorgabe. */
  showStatusBar: boolean;
};

/** Vorgabe der Mikrofon-Verarbeitung: `off` nach der festen Regel des Plans (C10: mit Verarbeitung 0 %, ohne 96 % `noisy`; gemessen 2026-11-03, decisions.md). Die Browser-Rauschunterdrückung machte die Anzeige „zu laut“ blind. */
export const DEFAULT_MIC_PROCESSING: "browser" | "off" = "off";

export const DEFAULT_SETTINGS: ProtocolDroidSettings = {
  rootFolder: "Protocol Droid", deviceId: undefined, keepScreenOn: true, meetingLanguage: "de", asrModel: defaultAsrModel(typeof navigator !== "undefined" && "gpu" in navigator), autoTranscribe: true, modelVad: true, liveText: false, liveModel: "asr-base", micProcessing: DEFAULT_MIC_PROCESSING, showStatusBar: STATUS_BAR_DEFAULT,
};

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

/** Zustand und Abläufe des Plugins (Verdrahtung): hält Einstellungen, Sitzung, Modell-Laufzeit und den Lauf von Stufe 1. Einstieg ist `mountProtocolDroid`. */
export class ProtocolDroidApp {
  private settingTab: ProtocolDroidSettingTab | null = null;

  constructor(readonly plugin: Plugin) {}

  private get app(): App { return this.plugin.app; }
  private get manifest(): PluginManifest { return this.plugin.manifest; }

  settings: ProtocolDroidSettings = { ...DEFAULT_SETTINGS };
  session: RecordingSession | null = null;
  /** Ordner mit unfertiger Aufnahme, beim Laden gefunden; Task 10 bietet daraus die Wiederherstellung an. */
  unfinished: string[] = [];
  /** Modell-Laufzeit (Worker, ONNX); nur am Desktop. Plan 2, Aufgabe 3. */
  engine: EngineHost | null = null;
  /** Audio einer Besprechung als Mono 16 kHz auf einer Achse (für Stufe 1 und die Messungen). */
  readonly audioInput = {
    readMeetingAudio: (files: string[]): Promise<AudioTimeline> =>
      decodeToTimeline(files, 16000, {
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
  /** Laden, Abbrechen und Entfernen der Modelle (Einstellungen) und der gemerkte Stand (Panel, Automatik). */
  models!: ModelsController;
  /** Der eine Lauf von Stufe 1; Panel, Befehl und Automatik teilen ihn. */
  jobs!: TranscribeJobs;
  private readonly meetingChanges = createSignal({ onListenerError: (e) => { console.error("protocol-droid: a meetings subscriber failed", e); } });
  private unbindJobNotice: (() => void) | null = null;
  private unbindAuto: (() => void) | null = null;
  /** Abmeldungen, die `unload` ruft (Modelle, Lauf, Einstellungen). */
  private readonly unbinders: (() => void)[] = [];
  private statusBar: StatusBarBinding | null = null;
  private unbindNotices: (() => void) | null = null;

  /** Die Statusleisten-Bindung und der gemerkte Stand des VAD-Sets, nur zum Lesen für die Naht am Plugin-Objekt. */
  statusBarBinding(): StatusBarBinding | null { return this.statusBar; }
  vadReady(): boolean { return this.vadComplete; }

  /** Der eine Prüfweg für das Gespeicherte: Start und externe Änderung. */
  private parseSettings(saved: Partial<ProtocolDroidSettings> | null): ProtocolDroidSettings {
    const settings = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
    settings.showStatusBar = statusBarEnabled(settings.showStatusBar);
    settings.rootFolder = normalizePath(settings.rootFolder); // der Vergleich mit Adapter-Pfaden (activeFolder) braucht die normalisierte Form
    return settings;
  }

  /** data.json kam von außen (Sync): derselbe Prüfweg wie beim Start; abhängige Zustände und der Einstellungs-Tab ziehen nach. */
  reloadSettings(data: Record<string, unknown>): void {
    const next = this.parseSettings(data);
    // Gemerkte Ordner beider Geräte: in jedem kann eine unfertige Aufnahme dieses Geräts liegen.
    const roots = [...(this.settings.knownRoots ?? []), ...(Array.isArray(next.knownRoots) ? next.knownRoots : [])];
    if (roots.length > 0) next.knownRoots = roots.filter((r, i) => roots.findIndex((o) => canonVaultDir(o) === canonVaultDir(r)) === i);
    // An Ort und Stelle: der Einstellungs-Tab hält dieses Objekt.
    Object.assign(this.settings, next);
    this.statusBar?.item.setVisible(this.settings.showStatusBar);
    this.settingTab?.update();
  }

  async load(): Promise<void> {
    const saved = (await this.plugin.loadData()) as Partial<ProtocolDroidSettings> | null;
    this.settings = this.parseSettings(saved);

    const notes = vaultNotes(this.app);
    const store = vaultAdapterPort(this.app.vault.adapter);
    this.importEnv = { app: this.app, store, notes, rootFolder: () => this.settings.rootFolder };
    this.stage1Env = {
      app: this.app, notes, engine: () => this.engine, settings: () => this.settings, sessionState: () => this.session?.state() ?? "idle", pluginVersion: this.manifest.version,
    };
    this.liveText = createLiveText({
      enabled: () => this.liveTextOn(),
      model: () => this.settings.liveModel,
      language: () => this.settings.meetingLanguage,
    });
    this.models = new ModelsController({ engine: () => this.engine, onStatusChanged: () => { void this.refreshVadReady(); } });
    // Der eine Lauf von Stufe 1: Panel, Befehl und „automatisch transkribieren“ teilen ihn, damit nie zwei Läufe zugleich den Worker beanspruchen; Schlüssel ist der Notizpfad.
    this.jobs = createKeyedJob<Stage1Progress, Stage1Result>({
      run: (path, onProgress, signal) => runTranscription(this.stage1Env as Stage1Env, path, onProgress, signal),
      toFailure: (e) => ({ error: "worker-failed", detail: errorMessage(e) }),
      onFinished: (_path, result) => { noticeForResult(result); },
      onError: (err) => console.error("protocol-droid: a job subscriber failed", err),
    });
    this.unbindJobNotice = bindJobNotice(this.jobs);
    this.deps = {
      store,
      recorderDeps: browserRecorderDeps(),
      now: () => new Date(),
      createNote: (path, fm, body) => notes.createNote(path, fm, body),
      safeFolderName: (name) => notes.safeFolderName(name),
      removeNote: (note) => notes.removeNote(note),
      rememberRoot: (root) => this.rememberRoot(root),
      liveVad: createLiveVad({
        enabled: () => !Platform.isMobile && this.engine !== null && this.vadComplete && (this.settings.modelVad || this.liveTextOn()),
        useVerdict: () => this.settings.modelVad,
        text: this.liveText,
        engine: () => this.engine,
        now: () => Date.now(),
        // 16 kHz für den PCM-Abgriff; lehnt der Browser die Rate ab (P6 k3), gibt es den Standardkontext: die Aufnahme läuft weiter, der Abgriff meldet seine echte Rate,
        // `recording-session` füttert die VAD nur mit 16 kHz, also bleibt das Energie-Gate zuständig.
        createContext: () => {
          try {
            return new AudioContext({ sampleRate: 16000 });
          } catch (e) {
            console.warn("protocol-droid: a 16 kHz audio context could not be created, using the default rate (the energy gate stays in charge)", e);
            return new AudioContext();
          }
        },
      }),
      updateFrontmatter: (path, patch) => notes.updateFrontmatter(path, patch),
      wakeLock: async () => {
        const wl = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
        return wl ? wl.request("screen") : null;
      },
    };
    this.session = new RecordingSession(this.deps, () => this.settings);
    this.rebuildEngine();
    void this.models.refresh();
    void this.refreshVadReady();

    const session = this.session;
    // Live-Bereich: Streaming-Antwortbereich des Kits (UI-STANDARD §8), nur Tail; der Gedankenblock entsteht nie (lazy), Statuszeile bestückt das Panel.
    const live = { text: this.liveText, buildArea: (parent: HTMLElement) => buildStreamArea(parent, { strings: { reasoning: "" } }) };
    const meetings = createMeetingsHost({
      app: this.app,
      settings: () => this.settings,
      models: this.models,
      jobs: this.jobs,
      sessionState: () => this.session?.state() ?? "idle",
      openNote: (path) => { void openNote(this.app, path); },
      importVault: () => { if (this.importEnv !== null) void importFromVault(this.importEnv, (p) => { this.onImported(p); }); },
      importFile: () => { if (this.importEnv !== null) void importFromDevice(this.importEnv, (p) => { this.onImported(p); }); },
      subscribe: (fn) => this.meetingChanges.on(fn),
    });
    this.plugin.registerView(VIEW_TYPE_PROTOCOL_DROID, (leaf) => new ProtocolDroidView(leaf, session, live, meetings, () => { void this.recoverWithNotice(); }, () => { this.warmLiveText(); }));
    this.bindMeetingChanges(session);
    this.plugin.addRibbonIcon("mic", t("statusbar.tooltip"), () => { void this.openView(); });
    this.registerCommands(session);
    // Die Befehle am Obsidian-CLI (`protocol-droid:status` und die lesenden Aktionen aus `obsidian/cli.ts`); ohne die API wird nichts angemeldet.
    const cli: CliEnv = {
      app: this.app,
      settings: () => this.settings,
      session: () => this.session,
      jobs: this.jobs,
      models: this.models,
      unfinishedKnown: () => this.unfinished.length,
      searchUnfinished: () => this.searchUnfinished(),
      planRecover: () => this.planRecover(),
      recover: () => this.recover(),
    };
    registerCliActions(this.plugin, protocolDroidCliActions(cli), { state: () => cliState(cli) });
    this.statusBar = bindStatusBar(this.plugin, this.settings.showStatusBar, session, () => { void this.openView(); });
    this.unbindNotices = bindSessionNotices(session, { onFailed: () => { void this.refreshUnfinished(); } });
    this.unbinders.push(bindRecordingPriority(session, this.jobs));
    const tab = this.settingTab = new ProtocolDroidSettingTab(this.app, this.plugin, {
      settings: this.settings,
      saveSettings: () => this.saveSettings(),
      listDevices: browserDevices,
      ...(Platform.isMobile ? {} : { models: this.models }),
      workRunning: () => this.jobs.current() !== null || isRecordingState(session.state()),
      subscribeWork: (fn) => this.meetingChanges.on(fn),
      setStatusBarVisible: (on) => { this.statusBar?.item.setVisible(on); },
    });
    this.plugin.addSettingTab(tab);
    this.unbinders.push(tab.watchModels());

    this.plugin.registerDomEvent(activeDocument, "visibilitychange", () => {
      void this.session?.handleVisibility(activeDocument.visibilityState === "visible");
    });
    // iOS: Rückkehr aus dem Hintergrund meldet nicht immer `visibilitychange`; `pageshow` fängt den Rest (Plan 1b, B2).
    this.plugin.registerDomEvent(window, "pageshow", () => { void this.session?.handleVisibility(activeDocument.visibilityState === "visible"); });
    this.app.workspace.onLayoutReady(() => {
      void this.refreshUnfinished().then((found) => {
        if (found.length > 0) new Notice(t("notice.unfinished"));
      });
    });
  }

  private registerCommands(session: RecordingSession): void {
    this.plugin.addCommand({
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
    this.plugin.addCommand({
      id: "pause-recording",
      name: t("cmd.pause"),
      checkCallback: (checking) => {
        const s = session.state();
        if (s !== "recording" && s !== "paused" && s !== "interrupted") return false;
        if (!checking) { if (s === "recording") session.pause(); else void session.resume(); }
        return true;
      },
    });
    this.plugin.addCommand({ id: "open", name: t("cmd.open"), callback: () => { void this.openView(); } });
    this.plugin.addCommand({
      id: "import-vault",
      name: t("cmd.importVault"),
      callback: () => { if (this.importEnv !== null) void importFromVault(this.importEnv, (p) => { this.onImported(p); }); },
    });
    this.plugin.addCommand({
      id: "import-file",
      name: t("cmd.importFile"),
      callback: () => { if (this.importEnv !== null) void importFromDevice(this.importEnv, (p) => { this.onImported(p); }); },
    });
    this.plugin.addCommand({
      id: "transcribe",
      name: t("cmd.transcribe"),
      checkCallback: (checking) => {
        if (Platform.isMobile || this.stage1Env === null) return false; // Desktop-only (Plan 2): am iPhone gibt es die Laufzeit nicht
        const file = this.app.workspace.getActiveFile();
        if (file === null || file.extension !== "md") return false;
        if (!checking) {
          if (this.app.metadataCache.getFileCache(file)?.frontmatter?.["type"] !== "meeting") new Notice(t("stage1.notAMeeting"));
          else if (!this.jobs.start(file.path)) new Notice(t("meetings.blocked.busy"));
        }
        return true;
      },
    });
    this.plugin.addCommand({
      id: "recover",
      name: t("cmd.recover"),
      checkCallback: (checking) => {
        if (this.unfinished.length === 0) return false;
        if (!checking) void this.recoverWithNotice();
        return true;
      },
    });
  }

  /** Nach einem Import: Notiz öffnen und, wenn eingestellt, Stufe 1 starten. */
  private onImported(notePath: string): void {
    void openNote(this.app, notePath);
    this.maybeAutoTranscribe(notePath);
  }

  /** „Automatisch transkribieren“: nur am Desktop, nur mit Einstellung, nur wenn nichts im Weg steht (Modelle geladen, keine Aufnahme, kein anderer Lauf). Still, sonst. */
  private maybeAutoTranscribe(notePath: string): void {
    if (Platform.isMobile || !this.settings.autoTranscribe || this.engine === null) return;
    const block = transcribeBlock(transcribeContext({ settings: () => this.settings, models: this.models, jobs: this.jobs, sessionState: () => this.session?.state() ?? "idle" }));
    if (block !== null) {
      // Nicht still verwerfen (P6 k1): sagen, warum die Automatik nicht startet; „Transkribieren“ in der Liste bleibt möglich.
      new Notice(t("notice.autoNotStarted", blockText(block)), 10000);
      return;
    }
    this.jobs.start(notePath);
  }

  private notifyMeetings(): void {
    this.meetingChanges.emit();
  }

  /** Das Panel „Besprechungen“ zeichnet neu, wenn sich Notizen, Aufnahmezustand, Modelle oder der Lauf ändern; ein gespeicherte Aufnahme startet die Automatik. */
  private bindMeetingChanges(session: RecordingSession): void {
    // Wie die Liste (`meetings-list.ts`): ein leerer Ordner ist die Vault-Wurzel (`root: true`), ein Schrägstrich am Ende zählt nicht; `changed` statt
    // `modify`, weil die Liste Frontmatter liest. Kit `watchFolder` entprellt (300 ms) und hört erst ab `onLayoutReady`.
    watchFolder(this.app, this.plugin, { folder: () => this.settings.rootFolder, root: true, events: ["create", "delete", "rename", "changed"] }, () => { this.notifyMeetings(); });
    // Eine laufende Aufnahme folgt jeder Umbenennung, auch außerhalb des Wurzelordners (Ziel kann darin liegen oder nicht).
    this.plugin.registerEvent(this.app.vault.on("rename", (file, oldPath) => { void session.onRename(oldPath, file.path); }));
    this.unbinders.push(this.models.subscribe((e) => { if (e === "state") this.notifyMeetings(); }));
    this.unbinders.push(this.jobs.subscribe(() => { this.notifyMeetings(); }));
    let prev = "idle";
    this.unbindAuto = session.subscribe((v) => {
      const state = v.model.state;
      if (state === prev) return; // die Sitzung meldet auch Pegel und Zeit: nur Zustandswechsel betreffen die Liste
      prev = state;
      this.notifyMeetings();
      if (state === "done" && v.notePath !== null) this.maybeAutoTranscribe(v.notePath);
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

  /** Lädt das Live-Modell vor, damit die erste Phrase der Aufnahme nicht auf das Aufwärmen wartet (Panel geöffnet, Schalter eingeschaltet). Ohne Live-Text geschieht nichts. */
  warmLiveText(): void {
    if (this.liveTextOn()) this.deps?.liveVad?.warm?.();
  }

  /** Live-Text läuft nur am Desktop, bei gesetzter Einstellung und mit geladenem VAD-Set und Live-Modell (sonst bleibt der Bereich im Panel aus). */
  liveTextOn(): boolean {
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

  unload(): void {
    this.engine?.dispose();
    // Obsidian wartet nicht auf Versprechen; die bereits geschriebenen Teile sind die Sicherung.
    this.statusBar?.off();
    this.unbindNotices?.();
    this.unbindJobNotice?.();
    this.unbindAuto?.();
    for (const off of this.unbinders.splice(0)) off();
    this.jobs.abort();
    void this.session?.unload();
  }

  async saveSettings(): Promise<void> {
    await this.plugin.saveData(this.settings);
  }

  /** Sucht unfertige Aufnahmen unter dem Zielordner. */
  async refreshUnfinished(): Promise<string[]> {
    if (this.deps === null) return [];
    try {
      await this.searchUnfinished();
    } catch (e) {
      console.error("protocol-droid: search for unfinished recordings failed", e);
      this.unfinished = [];
    }
    return this.unfinished;
  }

  /** Die eine Suche (Start, nach Fehlern, CLI-Aktion `unfinished`): merkt die Treffer und nennt die Wurzeln, die sich nicht auflisten ließen. */
  async searchUnfinished(): Promise<UnfinishedSearch> {
    if (this.deps === null) throw new Error("protocol-droid has not finished loading");
    const found: string[] = [];
    const unreadable: string[] = [];
    for (const root of this.searchRoots()) {
      const folders = await findUnfinishedOrNull(this.deps.store, root);
      if (folders === null) unreadable.push(root);
      else found.push(...folders);
    }
    const session = this.session;
    this.unfinished = found.filter((f) => !(session?.isActive(f) ?? false));
    return { folders: this.unfinished, unreadable };
  }

  /** Was `recover` täte (CLI `recover dry-run`), ohne zu schreiben. */
  async planRecover(): ReturnType<typeof planRecoveryIn> {
    if (this.deps === null) throw new Error("protocol-droid has not finished loading");
    return planRecoveryIn(this.deps, this.searchRoots(), [this.session?.activeFolder() ?? null]);
  }

  /** Stellt alle unfertigen Aufnahmen wieder her (Befehl `recover`), auch die in gemerkten früheren Ordnern. */
  async recover(): Promise<RecoverEntry[]> {
    // Befehl, Panel und CLI können sich überschneiden: zwei Läufe über dasselbe Journal würden sich Teile wegräumen.
    this.recovering ??= this.recoverOnce().finally(() => { this.recovering = null; });
    return this.recovering;
  }

  private recovering: Promise<RecoverEntry[]> | null = null;

  private async recoverOnce(): Promise<RecoverEntry[]> {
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
    if ((this.settings.knownRoots ?? []).some((r) => canonVaultDir(r) === canonVaultDir(root))) return;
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
      const found = await findUnfinishedOrNull(this.deps.store, root);
      if (found === null || found.length > 0) keep.push(root);
    }
    if (keep.length === known.length) return;
    this.settings.knownRoots = keep;
    await this.saveSettings();
  }
}
