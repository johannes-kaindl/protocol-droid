import { afterEach, describe, expect, it } from "vitest";
import { Platform, makeFakeApp, makeFakeEl } from "../vendor/kit/obsidian-mock";
import { renderSettingDefinitions } from "../../src/vendor/kit-obsidian/settings_walker";
import { MODEL_ROW_STRINGS_EN as K } from "../../src/vendor/kit-obsidian/model-row";
import { setLang } from "../../src/vendor/code-kit/i18n";
import { STRINGS, t } from "../../src/i18n/strings";
import { ProtocolDroidSettingTab } from "../../src/obsidian/settings-tab";
import { ModelsController, type ModelsEngine } from "../../src/obsidian/models-controller";
import { DEFAULT_SETTINGS } from "../../src/main";
import { MODEL_SET_IDS, modelSetLabel } from "../../src/core/model-sets";
import type { AssetSetId } from "../../src/core/engine-manifest";
import type { AssetStatus } from "../../src/vendor/code-kit/asset-store";

interface Row { name: string; desc: string; buttons: string[]; disabled: boolean[]; text: string }

function render(opts: { statuses?: Partial<Record<AssetSetId, AssetStatus>>; mobile?: boolean; work?: boolean } = {}): Promise<Row[]> {
  const statuses = opts.statuses ?? {};
  const engine: ModelsEngine = {
    status: async (id) => statuses[id] ?? "missing",
    download: async () => undefined,
    remove: async () => undefined,
  };
  const models = new ModelsController({ engine: () => engine });
  (Platform as { isMobile: boolean }).isMobile = opts.mobile === true;
  const app = makeFakeApp();
  const tab = new ProtocolDroidSettingTab(app, {} as never, {
    settings: { ...DEFAULT_SETTINGS },
    saveSettings: async () => undefined,
    listDevices: async () => [],
    ...(opts.mobile === true ? {} : { models }),
    workRunning: () => opts.work === true,
  });
  return models.refresh().then(() => {
    const box = makeFakeEl();
    renderSettingDefinitions(box, tab.getSettingDefinitions(), tab as never, app);
    type Found = { __setting: { nameValue: string; descValue: string; components: { buttonEl?: { __component?: { textValue: string; disabled?: boolean } } }[] }; textContent: string };
    return (box as unknown as { querySelectorAll(s: string): Found[] }).querySelectorAll(".setting-item").map((el) => ({
      name: el.__setting.nameValue,
      desc: el.__setting.descValue,
      buttons: el.__setting.components.map((c) => c.buttonEl?.__component?.textValue).filter((x): x is string => x !== undefined),
      disabled: el.__setting.components.filter((c) => c.buttonEl?.__component?.textValue !== undefined).map((c) => c.buttonEl?.__component?.disabled === true),
      text: el.textContent,
    }));
  });
}

describe("Einstellungen: Modelle", () => {
  afterEach(() => { (Platform as { isMobile: boolean }).isMobile = false; setLang("en"); });

  it("jede Menge hat eine Zeile mit Größe, Lizenz, Status (Icon und Wort) und dem passenden Knopf", async () => {
    const rows = await render({ statuses: { runtime: "complete", diarization: "partial" } });
    for (const id of MODEL_SET_IDS) expect(rows.some((r) => r.name === modelSetLabel(id)), id).toBe(true);
    const by = (id: AssetSetId): Row => rows.find((r) => r.name === modelSetLabel(id)) as Row;
    expect(by("runtime").buttons).toEqual([K.remove]);
    expect(by("runtime").text).toContain(K.statusReady);
    expect(by("diarization").buttons).toEqual([K.resume, K.remove]);
    expect(by("diarization").text).toContain(K.statusPartial);
    expect(by("vad").buttons[0]).toMatch(/^Download \(\d/);
    expect(by("vad").text).toContain(K.statusMissing);
    expect(by("vad").desc).toMatch(/MB/);
    expect(by("vad").desc).toContain("MIT");
  });

  it("rechnet Stufe 1 oder läuft eine Aufnahme, ist „Entfernen“ gesperrt; Laden und Fortsetzen bleiben", async () => {
    const rows = await render({ statuses: { runtime: "complete", diarization: "partial" }, work: true });
    const by = (id: AssetSetId): Row => rows.find((r) => r.name === modelSetLabel(id)) as Row;
    expect(by("runtime").buttons).toEqual([K.remove]);
    expect(by("runtime").disabled).toEqual([true]);
    expect(by("diarization").buttons).toEqual([K.resume, K.remove]);
    expect(by("diarization").disabled).toEqual([false, true]);
    expect(by("vad").buttons[0]).toMatch(/^Download \(\d/);
  });

  it("die Sprechertrennung nennt WeSpeaker und CC-BY-4.0", async () => {
    const rows = await render();
    const d = rows.find((r) => r.name === modelSetLabel("diarization")) as Row;
    expect(d.desc).toContain("CC-BY-4.0");
    expect(d.desc).toContain("WeSpeaker");
  });

  it("Zeile „Modelle für die Transkription“ lädt das Fehlende, bei vollständigem Satz meldet sie bereit", async () => {
    const missing = await render();
    expect(missing.find((r) => r.name === t("model.needed.name"))?.buttons[0]).toMatch(/^Download what is missing \(/);
    // P6 K1: ohne Sprachfindung ist der Satz nicht vollständig, der Ein-Klick-Weg bietet sie an.
    const ohneVad = await render({ statuses: { runtime: "complete", diarization: "complete", "asr-base": "complete" } });
    expect(ohneVad.find((r) => r.name === t("model.needed.name"))?.buttons[0]).toMatch(/^Download what is missing \(/);
    const ready = await render({ statuses: { runtime: "complete", diarization: "complete", vad: "complete", "asr-base": "complete" } });
    const row = ready.find((r) => r.name === t("model.needed.name")) as Row;
    expect(row.buttons).toEqual([]);
    expect(row.text).toContain(t("model.needed.ready"));
  });

  it("die vorhandenen Schalter (Live-Text, Modell-VAD, Mikrofon-Verarbeitung) stehen genau einmal da", async () => {
    const rows = await render();
    for (const key of ["settings.liveText", "settings.modelVad", "settings.micProcessing", "settings.autoTranscribe", "settings.meetingLanguage"] as const) {
      expect(rows.filter((r) => r.name === t(key)), key).toHaveLength(1);
    }
  });

  it("auf dem iPhone steht nur der Hinweis „Transkription läuft am Desktop“, keine Modellzeilen", async () => {
    setLang("de");
    const rows = await render({ mobile: true });
    expect(rows.some((r) => r.name === STRINGS.de["settings.desktopOnly"])).toBe(true);
    expect(STRINGS.de["settings.desktopOnly"]).toBe("Transkription läuft am Desktop");
    expect(rows.some((r) => MODEL_SET_IDS.some((id) => r.name === modelSetLabel(id)))).toBe(false);
    expect(rows.some((r) => r.name === t("settings.meetingLanguage"))).toBe(false);
  });
});
