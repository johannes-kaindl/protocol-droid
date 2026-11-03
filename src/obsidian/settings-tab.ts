import { PluginSettingTab, Platform, normalizePath, setIcon, type App, type Setting, type SettingDefinitionItem } from "obsidian";
import { listInputDevices, type InputDevice } from "../vendor/code-kit/recorder";
import { helpSettingDefinition } from "../vendor/kit-obsidian/help-setting";
import { refreshSettingsTab, renderSettingDefinitions } from "../vendor/kit-obsidian/settings_walker";
import { confirmAction } from "../vendor/kit-obsidian/confirm";
import { getLang } from "../vendor/code-kit/i18n";
import { FolderSuggest } from "../vendor/kit-obsidian/folder-suggest";
import { t, type StringKey } from "../i18n/strings";
import { ASR_MODELS, type AssetSetId } from "../core/engine-manifest";
import { requiredSets } from "../core/meetings-list";
import { MODEL_SET_IDS, modelActions, modelSetLabel, modelStatusLook, setLicenseIds, setSizeBytes, type SetRun } from "../core/model-sets";
import type { ModelsController } from "./models-controller";
import type { ProtocolDroidSettings } from "../main";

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
}

/** Größe für die Anzeige, Basis 1000 (wie der Download-Server und Hugging Face sie nennen), eine Stelle unter 100. ÜBERGANG: ersetzt das Kit-`formatBytes` (code-kit `format-bytes`),
 *  sobald der Master es vendort; die Signatur ist dieselbe. */
function formatSize(bytes: number, decimalSeparator: string): string {
  if (!(bytes > 0) || !Number.isFinite(bytes)) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let u = 0;
  let v = bytes;
  while (v >= 1000 && u < units.length - 1) { v /= 1000; u++; }
  let r = u > 0 && v < 100 ? Math.round(v * 10) / 10 : Math.round(v);
  if (r >= 1000 && u < units.length - 1) { r = Math.round((v / 1000) * 10) / 10; u++; }
  return `${String(r).replace(".", decimalSeparator)} ${units[u] ?? "B"}`;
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
    const mobile = Platform.isMobile;
    const recording: ItemDef[] = [
      { name: t("settings.rootFolder"), desc: t("settings.rootFolderDesc"), render: (s: Setting) => { this.renderRoot(s); } },
      { name: t("settings.device"), desc: t("settings.deviceDesc"), render: (s: Setting) => { this.renderDevice(s); } },
      { name: t("settings.keepScreenOn"), desc: t("settings.keepScreenOnDesc"), control: { type: "toggle", key: "keepScreenOn" } },
      { name: t("settings.micProcessing"), desc: t("settings.micProcessingDesc"), render: (s: Setting) => { this.renderMicProcessing(s); } },
    ];
    const defs: unknown[] = [
      helpSettingDefinition({
        // Das Repo liegt nur auf Forgejo (kein GitHub); `githubHelpUrls` des Kits zeigte ins Leere.
        docsUrl: "https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/README.md",
        issuesUrl: "https://git.jkaindl.de/jkaindl/protocol-droid/issues",
        texts: { name: t("settings.helpName"), desc: t("settings.helpDesc"), openDocs: t("settings.helpOpenDocs"), reportIssue: t("settings.helpReport") },
      }),
      { type: "group", heading: t("settings.group.recording"), items: recording },
    ];
    // Spracherkennung gibt es nur am Desktop (Plan 2): am Telefon bleiben Aufnahme, Pegel, Qualität und Import, dazu der Hinweis.
    if (mobile) {
      defs.push({ type: "group", heading: t("settings.group.transcription"), items: [{ name: t("settings.desktopOnly"), desc: t("settings.desktopOnlyDesc") }] });
      return defs as SettingDefinitionItem[];
    }
    defs.push(
      {
        type: "group",
        heading: t("settings.group.transcription"),
        items: [
          { name: t("settings.meetingLanguage"), desc: t("settings.meetingLanguageDesc"), render: (s: Setting) => { this.renderLanguage(s); } },
          { name: t("settings.autoTranscribe"), desc: t("settings.autoTranscribeDesc"), control: { type: "toggle", key: "autoTranscribe" } },
          { name: t("settings.asrModel"), desc: t("settings.asrModelDesc"), render: (s: Setting) => { this.renderAsrModel(s); } },
        ],
      },
      {
        type: "group",
        heading: t("settings.group.live"),
        items: [
          { name: t("settings.modelVad"), desc: t("settings.modelVadDesc"), control: { type: "toggle", key: "modelVad" } },
          { name: t("settings.liveText"), desc: t("settings.liveTextDesc"), control: { type: "toggle", key: "liveText" } },
        ],
      },
    );
    if (this.host.models !== undefined) {
      defs.push({
        type: "group",
        heading: t("settings.group.models"),
        items: [
          { name: t("model.needed.name"), desc: t("model.needed.desc"), render: (s: Setting) => { this.renderNeeded(s); } },
          ...MODEL_SET_IDS.map((id) => ({ name: modelSetLabel(id), render: (s: Setting) => { this.renderModelRow(s, id); } })),
        ],
      });
    }
    return defs as SettingDefinitionItem[];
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
    this.rebuild();
    void this.host.models?.refresh();
  }

  /** Beim Öffnen rendert Obsidian (ab 1.13) die beim Registrieren gemerkten Definitionen und ruft nur `hide()` des alten Tabs; die Modellzustände frisch zu lesen
   *  (Speicher, nicht gemerkter Stand) stößt deshalb `hide()` an, und jede Änderung zeichnet neu. */
  hide(): void {
    this.cleanupPrevious();
    this.cleanupPrevious = () => {};
    void this.host.models?.refresh();
  }

  private rebuild(): void {
    this.cleanupPrevious();
    this.containerEl.empty();
    this.cleanupPrevious = renderSettingDefinitions(this.containerEl, this.getSettingDefinitions(), this, this.app);
  }

  /** Zeichnet den Tab neu (Zeilen hängen vom Stand der Modelle ab). */
  refresh(): void {
    refreshSettingsTab(this, () => { this.rebuild(); });
  }

  private progressEl: { id: AssetSetId; el: HTMLElement } | null = null;

  /** Sobald die Modelle da sind: Zustandswechsel zeichnen den Tab neu, Bytezähler ändern nur den Text der laufenden Zeile. */
  watchModels(): () => void {
    const offModels = this.host.models?.subscribe((e) => {
      if (e === "state") { this.refresh(); return; }
      const st = this.host.models?.state();
      if (st?.status === "running" && this.progressEl?.id === st.setId && this.progressEl.el.isConnected) this.progressEl.el.setText(this.progressText(st.done, st.total));
    }) ?? (() => {});
    // Die Entfernen-Knöpfe hängen an Lauf und Aufnahme: nur bei einem Wechsel neu zeichnen (die Meldungen kommen auch bei jedem Notizereignis).
    let work = this.host.workRunning?.() ?? false;
    const offWork = this.host.subscribeWork?.(() => {
      const now = this.host.workRunning?.() ?? false;
      if (now !== work) { work = now; this.refresh(); }
    }) ?? (() => {});
    return () => { offModels(); offWork(); };
  }

  private sep(): string { return getLang() === "de" ? "," : "."; }

  private progressText(done: number, total: number): string {
    return t("model.progress", formatSize(done, this.sep()), formatSize(total, this.sep()));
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
        this.refresh(); // „Modelle für die Transkription“ hängt vom gewählten Modell ab
      });
    });
  }

  /** Status-Indikator der Zeile: Klasse, Icon UND Wort (nie nur Farbe). */
  private statusSpan(parent: HTMLElement, look: ReturnType<typeof modelStatusLook>, extra = ""): HTMLElement {
    const span = parent.createSpan({ cls: `pd-status ${look.cls} ${extra}`.trim(), attr: { role: "status" } });
    setIcon(span.createSpan({ cls: "pd-status-icon" }), look.icon);
    span.createSpan({ cls: "pd-status-text", text: t(look.key) });
    return span;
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
      setting.addButton((b) => b.setButtonText(t("model.abort")).onClick(() => { ctl.abort(); }));
      return;
    }
    if (missing.length === 0) {
      this.statusSpan(setting.controlEl, modelStatusLook("complete", null)).querySelector(".pd-status-text")?.setText(t("model.needed.ready"));
      return;
    }
    const bytes = missing.reduce((n, id) => n + setSizeBytes(id), 0);
    setting.addButton((b) => b.setButtonText(t("model.needed.download", formatSize(bytes, this.sep()))).setCta().onClick(() => { void ctl.download(missing); }));
  }

  /** Eine Zeile je Modellmenge: Größe, Lizenz (WeSpeaker mit Namensnennung), Status, Laden / Fortsetzen / Abbrechen / Entfernen.
   *  Übernimmt das Muster der Engine-Zeile aus `audio-interface/src/obsidian/settings-tab.ts` (`renderEngineRow`, Stand 2026-11-03), mit Zustand je Menge statt je Engine.
   *  Kein Kit-Extrakt (Entscheidung im Ledger): der Kandidat „Engine-Zeile“ steht im Cockpit von obsidian-kit. */
  private renderModelRow(setting: Setting, id: AssetSetId): void {
    const ctl = this.host.models;
    if (ctl === undefined) return;
    const st = ctl.state();
    const run: SetRun = st.status === "idle" || st.setId !== id ? null : { phase: st.status };
    const status = ctl.statusOf(id);
    const label = modelSetLabel(id);
    const purpose = id.startsWith("asr-") ? t("model.desc.asr") : t(`model.desc.${id}` as StringKey);
    const facts = t("model.line", formatSize(setSizeBytes(id), this.sep()), setLicenseIds(id).join(", "));
    const attribution = id === "diarization" ? ` ${t("model.attribution.diarization")}` : "";
    setting.setName(label).setDesc(`${purpose} ${facts}.${attribution}`);

    const look = modelStatusLook(status, run);
    this.statusSpan(setting.controlEl, look);
    if (st.status === "running" && st.setId === id) {
      const prog = setting.controlEl.createSpan({ cls: "pd-model-progress", text: this.progressText(st.done, st.total) });
      this.progressEl = { id, el: prog };
    }
    if (st.status === "failed" && st.setId === id) setting.controlEl.createSpan({ cls: "pd-model-error", text: t("model.error", st.message), attr: { role: "alert" } });

    const otherRunning = st.status === "running" && st.setId !== id;
    for (const action of modelActions(status, run, otherRunning, this.host.workRunning?.() ?? false)) {
      if (action === "abort") setting.addButton((b) => b.setButtonText(t("model.abort")).onClick(() => { ctl.abort(); }));
      else if (action === "remove") setting.addButton((b) => b.setButtonText(t("model.remove")).onClick(() => { void this.confirmRemove(id, label); }));
      else {
        const text = action === "resume" ? t("model.resume") : t("model.download", formatSize(setSizeBytes(id), this.sep()));
        setting.addButton((b) => b.setButtonText(text).setCta().onClick(() => { void ctl.download([id]); }));
      }
    }
  }

  private async confirmRemove(id: AssetSetId, label: string): Promise<void> {
    const ok = await confirmAction(this.app, { message: t("model.removeConfirm", label), confirmLabel: t("model.remove"), cancelLabel: t("model.abort"), warning: true });
    if (ok) await this.host.models?.remove(id);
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
