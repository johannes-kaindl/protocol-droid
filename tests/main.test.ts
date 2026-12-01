import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Notice, Platform, Plugin, makeFakeApp } from "./vendor/kit/obsidian-mock";
import { t } from "../src/i18n/strings";
import { RecordingSession } from "../src/obsidian/recording-session";
import { getLang, setLang } from "../src/vendor/code-kit/i18n";
import ProtocolDroidPlugin from "../src/main";

const locale = vi.hoisted(() => ({ value: "en" }));
vi.mock("obsidian", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getLanguage: () => locale.value,
}));

// Der Kit-Mock (obsidian-kit 0.115.0) gibt `Plugin` kein `register`, das echte Obsidian schon (Plugin erbt von Component); `watchFolder` ruft es
// für seinen Zeitgeber. Lücke im Mock, nicht im Plugin (an den Breite-Master gemeldet, Welle 39).
const pluginProto = Plugin.prototype as unknown as { register?: (cb: () => unknown) => void };
pluginProto.register ??= () => undefined;

function appWithAdapter(): ReturnType<typeof makeFakeApp> {
  const app = makeFakeApp();
  app.vault.adapter.exists = vi.fn(async () => false);
  app.vault.adapter.list = vi.fn(async () => ({ files: [], folders: [] }));
  return app;
}

async function loaded(app: unknown = appWithAdapter()): Promise<ProtocolDroidPlugin> {
  const plugin = new ProtocolDroidPlugin(app as never, { id: "protocol-droid" } as never);
  await plugin.onload();
  return plugin;
}

describe("ProtocolDroidPlugin", () => {
  beforeEach(() => {
    // Testumgebung ist node: die vier Browser-Globale, die onload anfasst
    vi.stubGlobal("window", { MediaRecorder: class {}, setInterval, clearInterval });
    vi.stubGlobal("activeDocument", { visibilityState: "visible" });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    locale.value = "en";
    setLang("en");
  });

  it("onload übernimmt die Sprache der Obsidian-Locale", async () => {
    locale.value = "de";
    await loaded();
    expect(getLang()).toBe("de");
    locale.value = "en-GB";
    await loaded();
    expect(getLang()).toBe("en");
  });

  it("showStatusBar: ohne gespeicherten Wert an, gespeichertes false bleibt aus, ein Nicht-Boolean fällt auf an; der Eintrag folgt dem Schalter", async () => {
    const add = async (stored: unknown): Promise<{ plugin: ProtocolDroidPlugin; items: number }> => {
      const plugin = new ProtocolDroidPlugin(appWithAdapter() as never, { id: "protocol-droid" } as never);
      (plugin as unknown as { storedData: unknown }).storedData = stored;
      let items = 0;
      const orig = plugin.addStatusBarItem.bind(plugin);
      plugin.addStatusBarItem = () => { items++; return orig(); };
      await plugin.onload();
      return { plugin, get items() { return items; } } as { plugin: ProtocolDroidPlugin; items: number };
    };
    const fresh = await add(null);
    expect(fresh.plugin.settings.showStatusBar).toBe(true);
    expect(fresh.items).toBe(1);
    const off = await add({ showStatusBar: false });
    expect(off.plugin.settings.showStatusBar).toBe(false);
    expect(off.items).toBe(0);
    const junk = await add({ showStatusBar: "nein" });
    expect(junk.plugin.settings.showStatusBar).toBe(true);
    expect(junk.items).toBe(1);
  });

  it("der Rekorder bekommt den Worklet-Weg für den PCM-Abgriff (sonst bleibt onPcm still)", async () => {
    const plugin = await loaded();
    const deps = (plugin.session as unknown as { deps: { recorderDeps: { createWorkletModuleUrl?: unknown } } }).deps.recorderDeps;
    expect(typeof deps.createWorkletModuleUrl).toBe("function");
  });

  it("der 16-kHz-Kontext der Modell-VAD fällt auf den Standardkontext zurück, statt die Aufnahme scheitern zu lassen (P6 k3)", async () => {
    const plugin = await loaded();
    const live = (plugin.session as unknown as { deps: { liveVad: { createAudioContext(): unknown } } }).deps.liveVad;
    const seen: unknown[] = [];
    class Ctx { constructor(opts?: { sampleRate: number }) { seen.push(opts); } }
    class PickyCtx { constructor(opts?: { sampleRate: number }) { seen.push(opts); if (opts !== undefined) throw new Error("NotSupportedError"); } }
    const g = globalThis as unknown as { AudioContext?: unknown };
    const old = g.AudioContext;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      g.AudioContext = Ctx;
      expect(live.createAudioContext()).toBeInstanceOf(Ctx);
      expect(seen).toEqual([{ sampleRate: 16000 }]);
      seen.length = 0;
      g.AudioContext = PickyCtx;
      expect(live.createAudioContext()).toBeInstanceOf(PickyCtx);
      expect(seen).toEqual([{ sampleRate: 16000 }, undefined]);
    } finally {
      g.AudioContext = old;
    }
  });

  it("onunload wirft nicht", async () => {
    expect((await loaded()).onunload()).toBeUndefined();
  });

  it("Einstellungen haben die Vorgaben und übernehmen Gespeichertes", async () => {
    const plugin = await loaded();
    expect(plugin.settings).toEqual({ rootFolder: "Protocol Droid", deviceId: undefined, keepScreenOn: true, meetingLanguage: "de", asrModel: "asr-base", autoTranscribe: true, modelVad: true, liveText: false, liveModel: "asr-base", micProcessing: "off", showStatusBar: true });
    const other = new ProtocolDroidPlugin(appWithAdapter() as never, { id: "protocol-droid" } as never);
    await other.saveData({ rootFolder: "Sitzungen", keepScreenOn: false });
    await other.onload();
    expect(other.settings).toEqual({ rootFolder: "Sitzungen", deviceId: undefined, keepScreenOn: false, meetingLanguage: "de", asrModel: "asr-base", autoTranscribe: true, modelVad: true, liveText: false, liveModel: "asr-base", micProcessing: "off", showStatusBar: true });
  });

  it("onload findet unfertige Aufnahmen nach onLayoutReady", async () => {
    const app = appWithAdapter();
    const adapter = app.vault.adapter;
    adapter.exists.mockImplementation(async (p: string) => p === "Protocol Droid" || p === "Protocol Droid/Alt/.recording-parts");
    adapter.list = vi.fn(async () => ({ files: [], folders: ["Protocol Droid/Alt"] }));
    const plugin = await loaded(app);
    await vi.waitFor(() => expect(plugin.unfinished).toEqual(["Protocol Droid/Alt"]));
  });

  it("onload findet unfertige Aufnahmen auch in einem früheren Ordner (M9: Ordnerwechsel)", async () => {
    const app = appWithAdapter();
    const adapter = app.vault.adapter;
    adapter.exists.mockImplementation(async (p: string) => p === "Alt" || p === "Alt/Sitzung/.recording-parts" || p === "Neu");
    adapter.list = vi.fn(async (dir: string) => (dir === "Alt" ? { files: [], folders: ["Alt/Sitzung"] } : { files: [], folders: [] }));
    const plugin = new ProtocolDroidPlugin(app as never, { id: "protocol-droid" } as never);
    await plugin.saveData({ rootFolder: "Neu", knownRoots: ["Alt"] });
    await plugin.onload();
    await vi.waitFor(() => expect(plugin.unfinished).toEqual(["Alt/Sitzung"]));
  });

  it("merkt den Wurzelordner jeder begonnenen Aufnahme, auch den eingestellten (P4 B1)", async () => {
    const plugin = await loaded();
    await (plugin as unknown as { rememberRoot(r: string): Promise<void> }).rememberRoot("Protocol Droid");
    expect(plugin.settings.knownRoots).toEqual(["Protocol Droid"]);
    plugin.settings.rootFolder = "Neu";
    expect((plugin as unknown as { searchRoots(): string[] }).searchRoots()).toEqual(["Neu", "Protocol Droid"]);
    await (plugin as unknown as { rememberRoot(r: string): Promise<void> }).rememberRoot("Protocol Droid/");
    expect(plugin.settings.knownRoots).toEqual(["Protocol Droid"]); // kein Doppeleintrag
  });

  it("eine gemerkte Wurzel bleibt, wenn die Suche scheitert, und fällt, wenn sie leer ist (P4 B2)", async () => {
    const app = appWithAdapter();
    const adapter = app.vault.adapter;
    adapter.exists.mockImplementation(async (p: string) => p === "Kaputt" || p === "Leer");
    adapter.list = vi.fn(async (dir: string) => { if (dir === "Kaputt") throw new Error("adapter down"); return { files: [], folders: [] }; });
    const plugin = new ProtocolDroidPlugin(app as never, { id: "protocol-droid" } as never);
    await plugin.saveData({ rootFolder: "Neu", knownRoots: ["Kaputt", "Leer"] });
    await plugin.onload();
    await plugin.recover();
    expect(plugin.settings.knownRoots).toEqual(["Kaputt"]);
  });

  it("die Besprechungsliste folgt Änderungen im Wurzelordner (auch der Vault-Wurzel), einmal je Schub; jede Umbenennung erreicht die Aufnahme", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("window", { MediaRecorder: class {}, setInterval, clearInterval, setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (id: number) => { clearTimeout(id); } });
      const onRename = vi.spyOn(RecordingSession.prototype, "onRename").mockResolvedValue(undefined as never);
      const app = appWithAdapter();
      const plugin = await loaded(app);
      const notify = vi.spyOn(plugin as unknown as { notifyMeetings(): void }, "notifyMeetings");
      const calls = (src: { on: { mock: { calls: unknown[][] } } }, name: string) => src.on.mock.calls.filter((c) => c[0] === name).map((c) => c[1] as (...a: unknown[]) => void);
      const fire = (name: string, ...args: unknown[]) => { for (const h of calls(name === "changed" ? app.metadataCache : app.vault, name)) h(...args); };

      fire("create", { path: "Protocol Droid/2026-12-01 1500 A/a.md" });
      fire("changed", { path: "Protocol Droid/2026-12-01 1500 A/a.md" });
      fire("delete", { path: "Protocol Droid/2026-12-01 1500 B/b.md" });
      expect(notify).not.toHaveBeenCalled(); // entprellt
      vi.advanceTimersByTime(300);
      expect(notify).toHaveBeenCalledTimes(1);

      fire("create", { path: "Anderswo/x.md" });
      fire("rename", { path: "Anderswo/y.md" }, "Anderswo/x.md");
      vi.advanceTimersByTime(300);
      expect(notify).toHaveBeenCalledTimes(1); // außerhalb der Wurzel: keine Neuzeichnung
      expect(onRename).toHaveBeenCalledWith("Anderswo/x.md", "Anderswo/y.md"); // die Aufnahme hört trotzdem jede Umbenennung

      plugin.settings.rootFolder = ""; // leerer Ordner = Vault-Wurzel (wie meetings-list.ts)
      fire("create", { path: "x.md" });
      vi.advanceTimersByTime(300);
      expect(notify).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it("registriert die Befehle, genau eine Ansicht, und `recover` nur bei unfertiger Aufnahme", async () => {
    const plugin = await loaded();
    // Der Obsidian-Mock sammelt Befehle und Ansichten in öffentlichen Feldern, die die echten Typen nicht kennen.
    const mock = plugin as unknown as { commands: { id: string; checkCallback(checking: boolean): boolean }[]; views: Record<string, unknown> };
    const ids = mock.commands.map((c) => c.id).sort();
    expect(ids).toEqual(["import-file", "import-vault", "open", "pause-recording", "recover", "toggle-recording", "transcribe"]);
    expect(Object.keys(mock.views)).toEqual(["protocol-droid-view"]);
    const recover = mock.commands.find((c) => c.id === "recover");
    plugin.unfinished = [];
    expect(recover?.checkCallback(true)).toBe(false);
    plugin.unfinished = ["Protocol Droid/Alt"];
    expect(recover?.checkCallback(true)).toBe(true);
    const pause = mock.commands.find((c) => c.id === "pause-recording");
    expect(pause?.checkCallback(true)).toBe(false); // ohne Aufnahme nicht sichtbar
  });

  it("der Befehl „starten oder stoppen“ tut in starting und finalizing nichts (Doppelauslösung verwirft den Start nicht)", async () => {
    const plugin = await loaded();
    const mock = plugin as unknown as { commands: { id: string; callback(): void }[] };
    const toggle = mock.commands.find((c) => c.id === "toggle-recording");
    const session = plugin.session!;
    const stop = vi.spyOn(session, "stop").mockResolvedValue();
    const start = vi.spyOn(session, "start").mockResolvedValue();
    for (const state of ["starting", "finalizing"] as const) {
      vi.spyOn(session, "state").mockReturnValue(state);
      toggle?.callback();
    }
    expect(stop).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    vi.spyOn(session, "state").mockReturnValue("recording");
    toggle?.callback();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("der Befehl „starten oder stoppen“ nimmt Titel und Ankündigung aus dem Entwurf des Panels (Plan 1b, B3)", async () => {
    const plugin = await loaded();
    const mock = plugin as unknown as { commands: { id: string; callback(): void }[] };
    const toggle = mock.commands.find((c) => c.id === "toggle-recording");
    const session = plugin.session!;
    session.setDraft({ title: "Test Mac", announced: true });
    const start = vi.spyOn(session, "start").mockResolvedValue();
    vi.spyOn(session, "state").mockReturnValue("idle");
    toggle?.callback();
    expect(start).toHaveBeenCalledWith("Test Mac", true);
  });

  describe("automatisch transkribieren", () => {
    type Auto = { maybeAutoTranscribe(path: string): void };
    async function ready(over: { auto?: boolean } = {}): Promise<{ plugin: ProtocolDroidPlugin; start: ReturnType<typeof vi.fn>; auto: Auto }> {
      const plugin = await loaded();
      plugin.settings.autoTranscribe = over.auto ?? true;
      // Modelle gelten als geladen: die Attrappe meldet jede Menge als vollständig.
      plugin.engine = { status: async () => "complete", dispose: () => undefined } as never;
      await plugin.models.refresh();
      const start = vi.fn(() => true);
      plugin.jobs.start = start;
      return { plugin, start, auto: plugin as unknown as Auto };
    }

    it("startet mit der Einstellung, geladenen Modellen und ohne laufende Aufnahme", async () => {
      const { auto, start } = await ready();
      auto.maybeAutoTranscribe("PD/a/a.md");
      expect(start).toHaveBeenCalledWith("PD/a/a.md");
    });

    it("tut nichts ohne Einstellung, ohne Modelle, am iPhone und während einer Aufnahme", async () => {
      const off = await ready({ auto: false });
      off.auto.maybeAutoTranscribe("x.md");
      expect(off.start).not.toHaveBeenCalled();

      const noModels = await ready();
      noModels.plugin.engine = { status: async () => "missing", dispose: () => undefined } as never;
      await noModels.plugin.models.refresh();
      noModels.auto.maybeAutoTranscribe("x.md");
      expect(noModels.start).not.toHaveBeenCalled();

      const rec = await ready();
      vi.spyOn(rec.plugin.session!, "state").mockReturnValue("recording");
      rec.auto.maybeAutoTranscribe("x.md");
      expect(rec.start).not.toHaveBeenCalled();

      const phone = await ready();
      (Platform as { isMobile: boolean }).isMobile = true;
      try { phone.auto.maybeAutoTranscribe("x.md"); } finally { (Platform as { isMobile: boolean }).isMobile = false; }
      expect(phone.start).not.toHaveBeenCalled();
    });

    it("startet die Automatik wegen Aufnahme oder anderem Lauf nicht, sagt sie es (kein stilles Verwerfen)", async () => {
      const rec = await ready();
      vi.spyOn(rec.plugin.session!, "state").mockReturnValue("recording");
      const before = Notice.instances.length;
      rec.auto.maybeAutoTranscribe("x.md");
      const shown = Notice.instances.slice(before).map((n) => String(n.message));
      expect(rec.start).not.toHaveBeenCalled();
      expect(shown).toHaveLength(1);
      expect(shown[0]).toContain(t("meetings.blocked.recording"));
      // Gegenprobe: mit freier Bahn startet sie und zeigt nichts
      const free = await ready();
      const n0 = Notice.instances.length;
      free.auto.maybeAutoTranscribe("x.md");
      expect(free.start).toHaveBeenCalledOnce();
      expect(Notice.instances.length).toBe(n0);
    });

    it("nach dem Speichern einer Aufnahme (Zustand done) startet die Automatik, nicht bei anderen Zustandswechseln", async () => {
      const callbacks: ((v: unknown) => void)[] = [];
      const spy = vi.spyOn(RecordingSession.prototype, "subscribe").mockImplementation((fn) => { callbacks.push(fn as never); return () => undefined; });
      try {
        const { start } = await (async () => {
          const plugin = await loaded();
          plugin.engine = { status: async () => "complete", dispose: () => undefined } as never;
          await plugin.models.refresh();
          const start = vi.fn(() => true);
          plugin.jobs.start = start;
          return { start };
        })();
        const feed = (state: string, notePath: string | null): void => { for (const cb of callbacks) cb({ model: { state }, notePath, quality: null, folder: null, warning: null }); };
        feed("recording", "PD/a/a.md");
        expect(start).not.toHaveBeenCalled();
        feed("done", "PD/a/a.md");
        expect(start).toHaveBeenCalledWith("PD/a/a.md");
      } finally {
        spy.mockRestore();
      }
    });
  });
});
