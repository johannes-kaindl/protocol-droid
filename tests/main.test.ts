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

  describe("Aufnahmeformat (Plan 1b, B1)", () => {
    const negotiated = async (supported: string[]): Promise<string | null> => {
      class Rec { static isTypeSupported(t: string): boolean { return supported.includes(t); } }
      vi.stubGlobal("window", { MediaRecorder: Rec, setInterval, clearInterval, addEventListener: () => undefined });
      const plugin = await loaded();
      const ctor = (plugin as unknown as { deps: { recorderDeps: { MediaRecorderCtor: typeof MediaRecorder } } }).deps.recorderDeps.MediaRecorderCtor;
      const { negotiateMime } = await import("../src/vendor/code-kit/recorder");
      return negotiateMime((t) => ctor.isTypeSupported(t));
    };

    it("nimmt audio/mp4, wenn es und WebM gehen (iPhone 18.4+, Chromium neu)", async () => {
      expect(await negotiated(["audio/webm;codecs=opus", "audio/webm", "audio/mp4"])).toBe("audio/mp4");
    });
    it("fällt auf WebM zurück, wenn audio/mp4 fehlt", async () => {
      expect(await negotiated(["audio/webm;codecs=opus", "audio/webm"])).toBe("audio/webm;codecs=opus");
    });
    it("ohne jedes Format bleibt es bei null", async () => {
      expect(await negotiated([])).toBeNull();
    });
  });

  it("onunload wirft nicht", async () => {
    expect((await loaded()).onunload()).toBeUndefined();
  });

  it("Einstellungen haben die Vorgaben und übernehmen Gespeichertes", async () => {
    const plugin = await loaded();
    expect(plugin.settings).toEqual({ rootFolder: "Protocol Droid", deviceId: undefined, keepScreenOn: true });
    const other = new ProtocolDroidPlugin(appWithAdapter() as never, { id: "protocol-droid" } as never);
    await other.saveData({ rootFolder: "Sitzungen", keepScreenOn: false });
    await other.onload();
    expect(other.settings).toEqual({ rootFolder: "Sitzungen", deviceId: undefined, keepScreenOn: false });
  });

  it("onload findet unfertige Aufnahmen nach onLayoutReady", async () => {
    const app = appWithAdapter();
    const adapter = app.vault.adapter;
    adapter.exists.mockImplementation(async (p: string) => p === "Protocol Droid" || p === "Protocol Droid/Alt/.recording-parts");
    adapter.list = vi.fn(async () => ({ files: [], folders: ["Protocol Droid/Alt"] }));
    const plugin = await loaded(app);
    await vi.waitFor(() => expect(plugin.unfinished).toEqual(["Protocol Droid/Alt"]));
  });

  it("registriert die Befehle, genau eine Ansicht, und `recover` nur bei unfertiger Aufnahme", async () => {
    const plugin = await loaded();
    // Der Obsidian-Mock sammelt Befehle und Ansichten in öffentlichen Feldern, die die echten Typen nicht kennen.
    const mock = plugin as unknown as { commands: { id: string; checkCallback(checking: boolean): boolean }[]; views: Record<string, unknown> };
    const ids = mock.commands.map((c) => c.id).sort();
    expect(ids).toEqual(["open", "pause-recording", "recover", "toggle-recording"]);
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
