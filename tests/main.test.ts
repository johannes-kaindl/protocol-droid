import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFakeApp } from "./vendor/kit/obsidian-mock";
import { getLang, setLang } from "../src/vendor/code-kit/i18n";
import ProtocolDroidPlugin from "../src/main";

const locale = vi.hoisted(() => ({ value: "en" }));
vi.mock("obsidian", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getLanguage: () => locale.value,
}));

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
    vi.stubGlobal("document", { visibilityState: "visible" });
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

  it("der Rekorder bekommt den Worklet-Weg für den PCM-Abgriff (sonst bleibt onPcm still)", async () => {
    const plugin = await loaded();
    const deps = (plugin.session as unknown as { deps: { recorderDeps: { createWorkletModuleUrl?: unknown } } }).deps.recorderDeps;
    expect(typeof deps.createWorkletModuleUrl).toBe("function");
  });

  it("onunload wirft nicht", async () => {
    expect((await loaded()).onunload()).toBeUndefined();
  });

  it("Einstellungen haben die Vorgaben und übernehmen Gespeichertes", async () => {
    const plugin = await loaded();
    expect(plugin.settings).toEqual({ rootFolder: "Protocol Droid", deviceId: undefined, keepScreenOn: true, meetingLanguage: "de", asrModel: "asr-base", autoTranscribe: false, modelVad: true, liveText: false, liveModel: "asr-base", micProcessing: "browser" });
    const other = new ProtocolDroidPlugin(appWithAdapter() as never, { id: "protocol-droid" } as never);
    await other.saveData({ rootFolder: "Sitzungen", keepScreenOn: false });
    await other.onload();
    expect(other.settings).toEqual({ rootFolder: "Sitzungen", deviceId: undefined, keepScreenOn: false, meetingLanguage: "de", asrModel: "asr-base", autoTranscribe: false, modelVad: true, liveText: false, liveModel: "asr-base", micProcessing: "browser" });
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
});
