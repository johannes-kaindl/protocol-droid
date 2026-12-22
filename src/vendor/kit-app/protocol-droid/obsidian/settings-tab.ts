// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/obsidian/settings-tab.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { rawSettingItem } from "../../../kit-obsidian/setting-rows";
import { PluginSettingTab, Platform, normalizePath, type App, type Setting, type SettingDefinitionItem } from "obsidian";
import { listInputDevices, type InputDevice } from "../../../code-kit/recorder";
import { installSettingsOverviewRefresh, settingsOverviewDefinitions, type SettingsArea } from "../../../kit-obsidian/settings-overview";
import { resolveStatusBarSettingStrings, statusBarEnabled, statusBarSettingDefinition } from "../../../kit-obsidian/status-bar-item";
import { buildModelRow, resolveModelRowStrings, type ModelRowHandle } from "../../../kit-obsidian/model-row";
import { buildStatus, paintStatus } from "../../../kit-obsidian/status-indicator";
import { settingBodyHost } from "../../../kit-obsidian/setting-body-host";
import { getLang } from "../../../code-kit/i18n";
import { formatBytes } from "../../../code-kit/format-bytes";
import { FolderSuggest } from "../../../kit-obsidian/folder-suggest";
import { decimalSeparator, t, type StringKey } from "../strings";
import { ASR_MODELS, type AssetSetId } from "../core/engine-manifest";
import { requiredSets } from "../core/meetings-list";
import { MODEL_SET_IDS, modelSetLabel, setLicenseIds, setSizeBytes } from "../core/model-sets";
import { modelRowState, type ModelsController } from "./models-controller";
import type { ProtocolDroidSettings } from "./app";

/** Was der Tab vom Plugin braucht. */
export interface SettingsHost {
  settings: ProtocolDroidSettings;
  saveSettings(): Promise<void>;
  listDevices(): Promise<InputDevice[]>;
  /** Laden, Abbrechen und Entfernen der Modelle; fehlt am iPhone. */
  models?: ModelsController;
  /** Rechnet Stufe 1 oder läuft eine Aufnahme? Dann ist „Entfernen“ gesperrt (der Worker hält Lauf und Live-Strom). */
  workRunning?(): boolean;
  /** Meldet jede Änderung, die `workRunning` betreffen kann; Gibt die Abmeldung zurück. */
  subscribeWork?(fn: () => void): () => void;
  /** Lädt das Live-Modell vor, wenn der Live-Text eingeschaltet wird (die erste Phrase wartet dann nicht auf das Aufwärmen). */
  warmLiveText?(): void;
  /** Legt den Statusleisten-Eintrag um (Schalter `showStatusBar`). */
  setStatusBarVisible?(on: boolean): void;
}

/** Zeilen, wie der Tab sie deklariert (Name, Beschreibung, Steuerung oder Hatch); der strenge Typ verlangt je Art andere Felder. */

export class ProtocolDroidSettingTab extends PluginSettingTab {
  constructor(app: App, plugin: ConstructorParameters<typeof PluginSettingTab>[1], private readonly host: SettingsHost) {
    super(app, plugin);
    installSettingsOverviewRefresh(this, () => this.areas());
  }

  /** Obsidian zeichnet die Seite aus diesen Definitionen (Floor 1.15.1, kein `display()`). Die Seite kommt aus der Kit-Übersicht
   *  (Einstellungs-Angleichung Runde 2); die Hilfe-Zeile ist immer das ERSTE Element (UI-STANDARD §8). */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return settingsOverviewDefinitions({
      help: {
        // Das Repo liegt nur auf Forgejo (kein GitHub); `githubHelpUrls` des Kits zeigte ins Leere.
        docsUrl: "https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/README.md",
        issuesUrl: "https://git.jkaindl.de/jkaindl/protocol-droid/issues",
        texts: { name: t("settings.helpName"), desc: t("settings.helpDesc"), openDocs: t("settings.helpOpenDocs"), reportIssue: t("settings.helpReport") },
      },
      areas: this.areas(),
      lang: getLang(),
    });
  }

  /** Dieselbe Funktion speist `getSettingDefinitions()` und die Auffrischung nach `setControlValue`. */
  private areas(): SettingsArea[] {
    const areas: SettingsArea[] = [
      {
        kind: "fach",
        name: t("settings.group.recording"),
        desc: t("settings.area.recordingDesc"),
        items: [
          rawSettingItem({ name: t("settings.device"), desc: t("settings.deviceDesc"), render: (s: Setting) => { this.renderDevice(s); } }),
          rawSettingItem({ name: t("settings.keepScreenOn"), desc: t("settings.keepScreenOnDesc"), control: { type: "toggle", key: "keepScreenOn" } }),
          rawSettingItem({ name: t("settings.micProcessing"), desc: t("settings.micProcessingDesc"), render: (s: Setting) => { this.renderMicProcessing(s); } }),
        ],
      },
    ];
    // Spracherkennung gibt es nur am Desktop (Plan 2): am Telefon bleiben Aufnahme, Pegel, Qualität und Import, dazu der Hinweis.
    if (Platform.isMobile) {
      areas.push({
        kind: "fach",
        name: t("settings.group.transcription"),
        desc: t("settings.area.transcriptionDesc"),
        items: [rawSettingItem({ name: t("settings.desktopOnly"), desc: t("settings.desktopOnlyDesc") })],
      });
    } else {
      areas.push(
        {
          kind: "fach",
          name: t("settings.group.transcription"),
          desc: t("settings.area.transcriptionDesc"),
          items: [
            rawSettingItem({ name: t("settings.meetingLanguage"), desc: t("settings.meetingLanguageDesc"), render: (s: Setting) => { this.renderLanguage(s); } }),
            rawSettingItem({ name: t("settings.autoTranscribe"), desc: t("settings.autoTranscribeDesc"), control: { type: "toggle", key: "autoTranscribe" } }),
            rawSettingItem({ name: t("settings.asrModel"), desc: t("settings.asrModelDesc"), render: (s: Setting) => { this.renderAsrModel(s); } }),
          ],
        },
        {
          kind: "fach",
          name: t("settings.group.live"),
          desc: t("settings.area.liveDesc"),
          items: [
            rawSettingItem({ name: t("settings.modelVad"), desc: t("settings.modelVadDesc"), control: { type: "toggle", key: "modelVad" } }),
            rawSettingItem({ name: t("settings.liveText"), desc: t("settings.liveTextDesc"), control: { type: "toggle", key: "liveText" } }),
          ],
        },
      );
      if (this.host.models !== undefined) {
        areas.push({
          kind: "fach",
          name: t("settings.group.models"),
          desc: t("settings.area.modelsDesc"),
          // Warnzeichen nur, wo ein Pflichtwert fehlt (Spec E4): ohne die Modelle transkribiert nichts.
          status: () => (this.host.models!.missing(requiredSets(this.host.settings.asrModel)).length > 0 ? "warning" : null),
          items: [
            rawSettingItem({ name: t("model.needed.name"), desc: t("model.needed.desc"), render: (s: Setting) => { this.renderNeeded(s); } }),
            ...MODEL_SET_IDS.map((id) => rawSettingItem({ name: modelSetLabel(id), render: (s: Setting) => { this.renderModelRow(s, id); } })),
          ],
        });
      }
    }
    areas.push(
      { kind: "storage", items: [rawSettingItem({ name: t("settings.rootFolder"), desc: t("settings.rootFolderDesc"), render: (s: Setting) => { this.renderRoot(s); } })] },
      { kind: "appearance", items: [this.statusBarRow()] },
    );
    return areas;
  }

  /** Die Zeile „Statusleiste“ des Kits; der Wert wird beim Zeichnen gelesen, weil Obsidian die Definitionen beim Registrieren merkt (ein Wert beim Bauen wäre nach dem Umlegen veraltet). */
  private statusBarRow(): SettingDefinitionItem {
    const def = (): ReturnType<typeof statusBarSettingDefinition> => statusBarSettingDefinition({
      value: statusBarEnabled(this.host.settings.showStatusBar),
      strings: { lang: getLang() },
      onChange: async (on) => {
        this.host.settings.showStatusBar = on;
        this.host.setStatusBarVisible?.(on);
        await this.host.saveSettings();
      },
    });
    const text = resolveStatusBarSettingStrings({ lang: getLang() });
    return rawSettingItem({ name: text.name, desc: text.desc, render: (s: Setting, group?: unknown) => { (def().render as (s: Setting, g?: unknown) => void)(s, group); } });
  }

  /** Host-Vertrag der deklarativen Controls (nativ ab 1.13 und im Kit-Walker). */
  getControlValue(key: string): unknown {
    return (this.host.settings as unknown as Record<string, unknown>)[key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === "keepScreenOn" || key === "autoTranscribe" || key === "modelVad" || key === "liveText") {
      this.host.settings[key] = Boolean(value);
      await this.host.saveSettings();
      if (key === "liveText" && value === true) this.host.warmLiveText?.();
    }
  }

  /** Obsidian rendert die beim Registrieren gemerkten Definitionen und ruft beim Verlassen `hide()`; die Modellzustände frisch zu lesen
   *  (Speicher, nicht gemerkter Stand) stößt deshalb `hide()` an, und jede Änderung zeichnet mit `update()` neu. */
  hide(): void {
    void this.host.models?.refresh();
  }

  /** Die gezeichneten Modellzeilen: Bytezähler zeichnen nur Status, Text und Balken der laufenden Zeile neu. */
  private readonly modelRows = new Map<AssetSetId, ModelRowHandle>();

  /** Sobald die Modelle da sind: Zustandswechsel zeichnen den Tab neu, Bytezähler ändern nur die laufende Zeile. */
  watchModels(): () => void {
    const offModels = this.host.models?.subscribe((e) => {
      if (e === "state") { this.update(); return; }
      const st = this.host.models?.state();
      if (st?.status !== "running") return;
      const row = this.modelRows.get(st.setId);
      if (row?.setting.settingEl.isConnected) row.update();
    }) ?? (() => {});
    // Die Entfernen-Knöpfe hängen an Lauf und Aufnahme: nur bei einem Wechsel neu zeichnen (die Meldungen kommen auch bei jedem Notizereignis).
    let work = this.host.workRunning?.() ?? false;
    const offWork = this.host.subscribeWork?.(() => {
      const now = this.host.workRunning?.() ?? false;
      if (now !== work) { work = now; this.update(); }
    }) ?? (() => {});
    return () => { offModels(); offWork(); };
  }

  private sep(): string { return decimalSeparator(); }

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
        this.update(); // „Modelle für die Transkription“ hängt vom gewählten Modell ab
      });
    });
  }

  /** „Modelle für die Transkription“: lädt auf einen Klick, was Stufe 1 braucht und noch fehlt. */
  private renderNeeded(setting: Setting): void {
    const ctl = this.host.models;
    if (ctl === undefined) return;
    setting.setName(t("model.needed.name")).setDesc(t("model.needed.desc"));
    const needed = requiredSets(this.host.settings.asrModel);
    const missing = ctl.missing(needed);
    const st = ctl.state();
    if (st.status === "running") {
      setting.addButton((b) => b.setButtonText(resolveModelRowStrings({ lang: getLang() }).abort).onClick(() => { ctl.abort(); }));
      return;
    }
    if (missing.length === 0) {
      paintStatus(buildStatus(setting.controlEl, "pd-models-ready"), "ok", t("model.needed.ready"));
      return;
    }
    const bytes = missing.reduce((n, id) => n + setSizeBytes(id), 0);
    setting.addButton((b) => b.setButtonText(t("model.needed.download", formatBytes(bytes, { decimalSeparator: this.sep() }))).setCta().onClick(() => { void ctl.download(missing); }));
  }

  /** Eine Zeile je Modellmenge (Kit `model-row`, §8 „Modellzeile“): Größe, Lizenz (WeSpeaker mit Namensnennung), Status mit Symbol und Wort, Fortschritt
   *  und die Knöpfe des Zustands. Die Zeile liest den Zustand bei jedem `update()` frisch über den Port. */
  private renderModelRow(setting: Setting, id: AssetSetId): void {
    const ctl = this.host.models;
    if (ctl === undefined) return;
    const purpose = id.startsWith("asr-") ? t("model.desc.asr") : t(`model.desc.${id}` as StringKey);
    const facts = t("model.line", formatBytes(setSizeBytes(id), { decimalSeparator: this.sep() }), setLicenseIds(id).join(", "));
    const attribution = id === "diarization" ? ` ${t("model.attribution.diarization")}` : "";
    // Die Zeile baut ihr eigenes `Setting`; die Hatch-Zeile des Hosts wird deshalb zum leeren Block.
    this.modelRows.set(id, buildModelRow(settingBodyHost(setting), {
      app: this.app,
      name: modelSetLabel(id),
      desc: `${purpose} ${facts}.${attribution}`,
      strings: { lang: getLang() },
      port: {
        state: () => modelRowState(ctl, id, {
          workRunning: this.host.workRunning?.() ?? false,
          size: formatBytes(setSizeBytes(id), { decimalSeparator: this.sep() }),
          progress: (done, total) => t("model.progress", formatBytes(done, { decimalSeparator: this.sep() }), formatBytes(total, { decimalSeparator: this.sep() })),
          failed: (message) => t("model.error", message),
          removeBlocked: t("model.removeBlocked"),
        }),
        download: () => ctl.download([id]),
        abort: () => { ctl.abort(); },
        remove: () => ctl.remove(id),
      },
    }));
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
