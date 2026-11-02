import { Plugin, getLanguage } from "obsidian";
import { pickLang, setLang } from "./vendor/code-kit/i18n";
import { findUnfinished } from "./vendor/code-kit/chunk-journal";
import type { RecorderDeps } from "./vendor/code-kit/recorder";
import { RecordingSession, recoverAll, type RecordingSessionDeps, type SessionSettings } from "./obsidian/recording-session";
import { VaultBinaryStore } from "./obsidian/vault-binary-store";
import { vaultNotes } from "./obsidian/vault-notes";

export type ProtocolDroidSettings = SessionSettings;

export const DEFAULT_SETTINGS: ProtocolDroidSettings = { rootFolder: "Protocol Droid", deviceId: undefined, keepScreenOn: true };

function rawLanguage(): string | null {
  try { return getLanguage(); } catch { return null; }
}

/** Die Browser-Globale, die der Rekorder braucht (im Test durch Fakes ersetzbar). */
function browserRecorderDeps(): RecorderDeps {
  return {
    getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
    MediaRecorderCtor: window.MediaRecorder,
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

  private deps: RecordingSessionDeps | null = null;

  async onload(): Promise<void> {
    setLang(pickLang(rawLanguage()));
    const saved = (await this.loadData()) as Partial<ProtocolDroidSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };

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

    this.registerDomEvent(document, "visibilitychange", () => {
      void this.session?.handleVisibility(document.visibilityState === "visible");
    });
    this.app.workspace.onLayoutReady(() => { void this.refreshUnfinished(); });
  }

  onunload(): void {
    // Obsidian wartet nicht auf Versprechen; die bereits geschriebenen Teile sind die Sicherung.
    void this.session?.unload();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /** Sucht unfertige Aufnahmen unter dem Zielordner. */
  async refreshUnfinished(): Promise<string[]> {
    if (this.deps === null) return [];
    try {
      this.unfinished = await findUnfinished(this.deps.store, this.settings.rootFolder);
    } catch (e) {
      console.error("protocol-droid: search for unfinished recordings failed", e);
      this.unfinished = [];
    }
    return this.unfinished;
  }

  /** Stellt alle unfertigen Aufnahmen wieder her (Task 10: Befehl `recover`). */
  async recover(): ReturnType<typeof recoverAll> {
    if (this.deps === null) return [];
    const res = await recoverAll(this.deps, this.settings.rootFolder);
    await this.refreshUnfinished();
    return res;
  }
}
