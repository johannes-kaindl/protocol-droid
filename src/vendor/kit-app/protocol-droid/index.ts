// vendored from obsidian-kit@0.160.0, src/apps/protocol-droid/index.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Protocol Droid als App im Kit: nimmt Besprechungen absturzsicher auf (fortlaufend in Stücken auf die Platte, mit Journal zur Wiederherstellung), zeigt die Aufnahmequalität live und macht am Desktop
 *  mit Modellen im eigenen Web-Worker (`./worker/`) ein Transkript mit Sprechern daraus. Das Plugin im Repo trägt Manifest, `main.ts` (Klasse `extends Plugin`, ruft `mountProtocolDroid` mit den Assets),
 *  den Asset-Build (er bündelt den Worker aus `./worker/pd-worker.ts`, lädt die Modelle und schreibt `src/core/engine-manifest.generated.ts`), die Release-Konstanten (`src/core/engine-manifest.ts`, vom Release-Werkzeug des Dachs gelesen)
 *  und `styles.css` (`PROTOCOL_DROID_CSS` und `PROTOCOL_DROID_PANEL_CSS` aus `./styles` mit den Kit-Bausteinen dazwischen und danach; der Index exportiert das CSS nicht, sonst läge es auch in `main.js`).
 *  Kein Export über das Haupt-Barrel; vendort wird `src/apps/protocol-droid/` über `tools/kit-sync` nach `src/vendor/kit-app/protocol-droid/`. */
import type { Plugin } from "obsidian";
import { initPluginLanguage } from "../../kit-obsidian/plugin-language";
import { setEngineAssets, type EngineAssets } from "./core/engine-manifest";
import { ProtocolDroidApp, type ProtocolDroidSettings } from "./obsidian/app";
import type { EngineHost } from "./obsidian/engine-host";
import type { LiveText } from "./obsidian/live-text";
import type { ModelsController } from "./obsidian/models-controller";
import type { RecordingSession } from "./obsidian/recording-session";
import type { RecoverEntry } from "./obsidian/recovery";
import type { StatusBarBinding } from "./obsidian/status-bar";
import type { TranscribeJobs } from "./obsidian/stage1";
import { watchExternalSettings } from "../../kit-obsidian/external-settings";

export { PROTOCOL_DROID_STRINGS, PROTOCOL_DROID_STRINGS_EN, PROTOCOL_DROID_STRINGS_DE } from "./strings";
export { ProtocolDroidApp, DEFAULT_SETTINGS, DEFAULT_MIC_PROCESSING } from "./obsidian/app";
export type { ProtocolDroidSettings } from "./obsidian/app";
export type { EngineAssets, ModelFile } from "./core/engine-manifest";

/** Was `mountProtocolDroid` am Plugin-Objekt bereitstellt: die Naht für GUI-Smoke, Messungen, README-Bilder, Stundentest und das Dach-Werkzeug `setPluginSetting`. */
export interface ProtocolDroidSeam {
  settings: ProtocolDroidSettings;
  readonly session: RecordingSession | null;
  engine: EngineHost | null;
  unfinished: string[];
  readonly audioInput: ProtocolDroidApp["audioInput"];
  readonly models: ModelsController;
  readonly jobs: TranscribeJobs;
  readonly liveText: LiveText;
  readonly statusBar: StatusBarBinding | null;
  readonly vadComplete: boolean;
  liveTextOn(): boolean;
  warmLiveText(): void;
  refreshVadReady(): Promise<void>;
  rebuildEngine(): EngineHost | null;
  refreshUnfinished(): Promise<string[]>;
  recover(): Promise<RecoverEntry[]>;
  saveSettings(): Promise<void>;
}

function installSeam(plugin: Plugin, app: ProtocolDroidApp): void {
  const read = <K extends keyof ProtocolDroidSeam>(key: K): PropertyDescriptor => ({ get: () => (app as unknown as ProtocolDroidSeam)[key], enumerable: true, configurable: true });
  const readWrite = <K extends "settings" | "engine" | "unfinished">(key: K): PropertyDescriptor => ({ ...read(key), set: (v: ProtocolDroidSeam[K]) => { (app as unknown as ProtocolDroidSeam)[key] = v; } });
  const method = (fn: unknown): PropertyDescriptor => ({ value: fn, writable: true, configurable: true });
  Object.defineProperties(plugin, {
    settings: readWrite("settings"),
    engine: readWrite("engine"),
    unfinished: readWrite("unfinished"),
    session: read("session"),
    audioInput: read("audioInput"),
    models: read("models"),
    jobs: read("jobs"),
    liveText: read("liveText"),
    statusBar: { get: () => app.statusBarBinding(), enumerable: true, configurable: true },
    vadComplete: { get: () => app.vadReady(), enumerable: true, configurable: true },
    liveTextOn: method(() => app.liveTextOn()),
    warmLiveText: method(() => { app.warmLiveText(); }),
    refreshVadReady: method(() => app.refreshVadReady()),
    rebuildEngine: method(() => app.rebuildEngine()),
    refreshUnfinished: method(() => app.refreshUnfinished()),
    recover: method(() => app.recover()),
    saveSettings: method(() => app.saveSettings()),
  });
}

/** Registriert Texte, Ansicht, Befehle, CLI-Aktionen, Statusleiste und Einstellungs-Tab; die Abmeldung hängt an `plugin.register`.
 *  `assets` ist das, was der Build des Plugins liefert (Release-Basis, `ASSET_RELEASE`, Dateien mit SHA-256). Rückgabe ist die App (Zustand und Abläufe) für Verdrahtungstest und Treiber. Aufrufort: `onload`. */
export async function mountProtocolDroid(plugin: Plugin, assets: EngineAssets): Promise<ProtocolDroidApp> {
  // Die Sprache vor jedem sichtbaren Text: Obsidian liest Befehlsnamen nur beim Registrieren.
  initPluginLanguage();
  setEngineAssets(assets);
  const app = new ProtocolDroidApp(plugin);
  // Zuerst angemeldet, läuft also nach allen anderen Abmeldungen des Plugins (Obsidian räumt rückwärts ab).
  plugin.register(() => { app.unload(); });
  installSeam(plugin, app);
  // Vor dem ersten loadData: Sync vom anderen Gerät neu einlesen (Kit `external-settings`).
  const external = watchExternalSettings(plugin, () => app.settings, (data) => app.reloadSettings(data));
  await app.load();
  external.ready();
  return app;
}
