import { PluginSettingTab, Platform, normalizePath, type App, type Setting, type SettingDefinitionItem } from "obsidian";
import { listInputDevices, type InputDevice } from "../vendor/code-kit/recorder";
import { githubHelpUrls, helpSettingDefinition } from "../vendor/kit-obsidian/help-setting";
import { renderSettingDefinitions } from "../vendor/kit-obsidian/settings_walker";
import { FolderSuggest } from "../vendor/kit-obsidian/folder-suggest";
import { t } from "../i18n/strings";
import { ASR_MODELS } from "../core/engine-manifest";
import type { ProtocolDroidSettings } from "../main";

/** Was der Tab vom Plugin braucht. */
export interface SettingsHost {
  settings: ProtocolDroidSettings;
  saveSettings(): Promise<void>;
  listDevices(): Promise<InputDevice[]>;
}

type ItemDef = { name?: string; desc?: string; control?: { type: string; key: string }; render?: (setting: Setting) => void };

export class ProtocolDroidSettingTab extends PluginSettingTab {
  private cleanupPrevious: () => void = () => {};

  constructor(app: App, plugin: ConstructorParameters<typeof PluginSettingTab>[1], private readonly host: SettingsHost) {
    super(app, plugin);
  }

  /** Deklarativ (Obsidian ab 1.13 rendert das selbst); darunter zeichnet `display()` dieselbe Struktur mit dem Kit-Walker nach.
   *  Die Hilfe-Zeile ist immer das ERSTE Element (UI-STANDARD §8). */
  getSettingDefinitions(): SettingDefinitionItem[] {
    const defs: (ItemDef | ReturnType<typeof helpSettingDefinition>)[] = [
      helpSettingDefinition({
        ...githubHelpUrls("protocol-droid"),
        texts: { name: t("settings.helpName"), desc: t("settings.helpDesc"), openDocs: t("settings.helpOpenDocs"), reportIssue: t("settings.helpReport") },
      }),
      { name: t("settings.rootFolder"), desc: t("settings.rootFolderDesc"), render: (s: Setting) => { this.renderRoot(s); } },
      { name: t("settings.device"), desc: t("settings.deviceDesc"), render: (s: Setting) => { this.renderDevice(s); } },
      { name: t("settings.keepScreenOn"), desc: t("settings.keepScreenOnDesc"), control: { type: "toggle", key: "keepScreenOn" } },
      { name: t("settings.micProcessing"), desc: t("settings.micProcessingDesc"), render: (s: Setting) => { this.renderMicProcessing(s); } },
    ];
    // Spracherkennung gibt es nur am Desktop (Plan 2): am Telefon bleiben Aufnahme, Pegel, Qualität und Import.
    if (!Platform.isMobile) {
      defs.push(
        { name: t("settings.meetingLanguage"), desc: t("settings.meetingLanguageDesc"), render: (s: Setting) => { this.renderLanguage(s); } },
        { name: t("settings.asrModel"), desc: t("settings.asrModelDesc"), render: (s: Setting) => { this.renderAsrModel(s); } },
        { name: t("settings.modelVad"), desc: t("settings.modelVadDesc"), control: { type: "toggle", key: "modelVad" } },
        { name: t("settings.liveText"), desc: t("settings.liveTextDesc"), control: { type: "toggle", key: "liveText" } },
        { name: t("settings.autoTranscribe"), desc: t("settings.autoTranscribeDesc"), control: { type: "toggle", key: "autoTranscribe" } },
      );
    }
    return defs as unknown as SettingDefinitionItem[];
  }

  /** Host-Vertrag der deklarativen Controls (nativ ab 1.13 und im Kit-Walker). */
  getControlValue(key: string): unknown {
    return (this.host.settings as unknown as Record<string, unknown>)[key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === "keepScreenOn" || key === "autoTranscribe" || key === "modelVad" || key === "liveText") {
      this.host.settings[key] = Boolean(value);
      await this.host.saveSettings();
    }
  }

  display(): void {
    this.cleanupPrevious();
    this.containerEl.empty();
    this.cleanupPrevious = renderSettingDefinitions(this.containerEl, this.getSettingDefinitions(), this, this.app);
  }

  private renderRoot(setting: Setting): void {
    setting.setName(t("settings.rootFolder")).setDesc(t("settings.rootFolderDesc"));
    setting.addText((text) => {
      text.setValue(this.host.settings.rootFolder).onChange((v) => {
        const root = normalizePath(v.trim());
        if (v.trim() === "") return; // leer ist kein Ordner: der alte Wert bleibt
        this.host.settings.rootFolder = root;
        void this.host.saveSettings();
      });
      text.inputEl.setAttribute("aria-label", t("settings.rootFolder"));
      new FolderSuggest(this.app, text.inputEl);
    });
  }

  private renderMicProcessing(setting: Setting): void {
    setting.setName(t("settings.micProcessing")).setDesc(t("settings.micProcessingDesc"));
    setting.addDropdown((dd) => {
      for (const v of ["browser", "off"] as const) dd.addOption(v, t(`settings.mic.${v}`));
      dd.setValue(this.host.settings.micProcessing ?? "browser").onChange((v) => {
        this.host.settings.micProcessing = v === "off" ? "off" : "browser";
        void this.host.saveSettings();
      });
    });
  }

  private renderLanguage(setting: Setting): void {
    setting.setName(t("settings.meetingLanguage")).setDesc(t("settings.meetingLanguageDesc"));
    setting.addDropdown((dd) => {
      for (const lang of ["de", "en", "auto"] as const) dd.addOption(lang, t(`settings.lang.${lang}`));
      dd.setValue(this.host.settings.meetingLanguage).onChange((v) => {
        this.host.settings.meetingLanguage = v === "en" || v === "auto" ? v : "de";
        void this.host.saveSettings();
      });
    });
  }

  private renderAsrModel(setting: Setting): void {
    setting.setName(t("settings.asrModel")).setDesc(t("settings.asrModelDesc"));
    setting.addDropdown((dd) => {
      for (const m of ASR_MODELS) dd.addOption(m.id, t(`asr.${m.id}` as never));
      dd.setValue(this.host.settings.asrModel).onChange((v) => {
        this.host.settings.asrModel = v as ProtocolDroidSettings["asrModel"];
        void this.host.saveSettings();
      });
    });
  }

  private renderDevice(setting: Setting): void {
    setting.setName(t("settings.device")).setDesc(t("settings.deviceDesc"));
    setting.addDropdown((dd) => {
      dd.addOption("", t("settings.deviceDefault")).setValue(this.host.settings.deviceId ?? "");
      dd.onChange((v) => {
        this.host.settings.deviceId = v === "" ? undefined : v;
        void this.host.saveSettings();
      });
      // Die Liste kommt asynchron; bis dahin steht der Systemstandard bzw. der gespeicherte Wert.
      void this.host.listDevices().then((devices) => {
        for (const d of devices) dd.addOption(d.deviceId, d.label);
        dd.setValue(this.host.settings.deviceId ?? "");
      });
    });
  }
}

/** Geräteliste aus dem Browser; leer, wenn die API fehlt oder der Zugriff scheitert. */
export async function browserDevices(): Promise<InputDevice[]> {
  try {
    // Vor der ersten Freigabe liefert der Browser Einträge ohne Kennung und Namen: sie wären leere Zeilen mit dem Wert des Systemstandards.
    return (await listInputDevices(navigator.mediaDevices)).filter((d) => d.deviceId !== "");
  } catch {
    return [];
  }
}
