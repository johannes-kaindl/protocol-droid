import { Notice, Platform, Plugin, getLanguage, normalizePath } from "obsidian";
import { pickLang, setLang } from "./vendor/code-kit/i18n";
import { findUnfinished } from "./vendor/code-kit/chunk-journal";
import type { RecorderDeps } from "./vendor/code-kit/recorder";
import { RecordingSession, recoverAll, type RecordingSessionDeps, type SessionSettings } from "./obsidian/recording-session";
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

/** `assetBaseUrl` gibt es nur für Entwicklung und Messung (lokaler Server statt Release); die Oberfläche kennt es nicht. */
export type ProtocolDroidSettings = SessionSettings & { assetBaseUrl?: string };

export const DEFAULT_SETTINGS: ProtocolDroidSettings = { rootFolder: "Protocol Droid", deviceId: undefined, keepScreenOn: true };

function rawLanguage(): string | null {
  try { return getLanguage(); } catch { return null; }
}

/** `audio/mp4` (→ `.m4a`) vor WebM: Obsidian ordnet `.webm` den Videos zu, und Obsidian Sync überträgt Videos nur, wenn sie eingeschaltet sind. Die Aufnahme vom iPhone
 *  kam deshalb ohne Audiodatei am Mac an (Plan 1b, B1). `startRecorder` handelt den Typ über `isTypeSupported` aus; der Rekorder-Baustein hat keine Vorzugsliste,
 *  also meldet dieser Zweig WebM und Ogg als nicht unterstützt, solange `audio/mp4` geht. Geht es nicht, bleibt die Vorgabe des Bausteins. */
function preferMp4(Base: typeof MediaRecorder): typeof MediaRecorder {
  const supported = (t: string): boolean => { try { return Base.isTypeSupported(t); } catch { return false; } };
  if (!supported("audio/mp4")) return Base;
  return class PreferMp4 extends Base {
    static override isTypeSupported(t: string): boolean {
      return t.split(";")[0]?.trim().toLowerCase() === "audio/mp4" && supported(t);
    }
  };
}

/** Die Browser-Globale, die der Rekorder braucht (im Test durch Fakes ersetzbar). */
function browserRecorderDeps(): RecorderDeps {
  return {
    getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
    MediaRecorderCtor: preferMp4(window.MediaRecorder),
    createAudioContext: () => new AudioContext(),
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
  private unbindStatusBar: (() => void) | null = null;
  private unbindNotices: (() => void) | null = null;

  async onload(): Promise<void> {
    setLang(pickLang(rawLanguage()));
    const saved = (await this.loadData()) as Partial<ProtocolDroidSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
    this.settings.rootFolder = normalizePath(this.settings.rootFolder); // der Vergleich mit Adapter-Pfaden (activeFolder) braucht die normalisierte Form

    const notes = vaultNotes(this.app);
    this.deps = {
      store: new VaultBinaryStore(this.app.vault.adapter),
      recorderDeps: browserRecorderDeps(),
      now: () => new Date(),
      createNote: (path, fm, body) => notes.createNote(path, fm, body),
      updateFrontmatter: (path, patch) => notes.updateFrontmatter(path, patch),
      wakeLock: async () => {
        const wl = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
        return wl ? wl.request("screen") : null;
      },
    };
    this.session = new RecordingSession(this.deps, () => this.settings);
    this.rebuildEngine();

    const session = this.session;
    this.registerView(VIEW_TYPE_PROTOCOL_DROID, (leaf) => new ProtocolDroidView(leaf, session));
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
      this.unfinished = (await findUnfinished(this.deps.store, this.settings.rootFolder)).filter((f) => !(session?.isActive(f) ?? false));
    } catch (e) {
      console.error("protocol-droid: search for unfinished recordings failed", e);
      this.unfinished = [];
    }
    return this.unfinished;
  }

  /** Stellt alle unfertigen Aufnahmen wieder her (Task 10: Befehl `recover`). */
  async recover(): ReturnType<typeof recoverAll> {
    if (this.deps === null) return [];
    const res = await recoverAll(this.deps, this.settings.rootFolder, [this.session?.activeFolder() ?? null]);
    await this.refreshUnfinished();
    return res;
  }
}
