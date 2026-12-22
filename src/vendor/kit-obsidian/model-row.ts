// vendored from obsidian-kit@0.161.1, src/obsidian/model-row.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { Notice, Setting } from "obsidian";
import type { App } from "obsidian";
import { errorMessage } from "../code-kit/error-message";
import { confirmAction, applyDestructive } from "./confirm";
import { buildStatus, paintStatus, type StatusParts, type StatusPhase } from "./status-indicator";

/** §8-Baustein „Engine-Zeile“ (seit 0.116.0): eine Einstellungszeile für ein ladbares Modell oder eine Modellmenge — Name, Beschreibung (Größe, Lizenz), Status mit Symbol UND Wort,
 *  Fortschritt und genau die Knöpfe, die im Zustand sinnvoll sind (Laden, Fortsetzen, Erneut versuchen, Abbrechen, Entfernen mit Bestätigung).
 *
 *  Herkunft (drei Fassungen, Aufgabe „Kit-Kandidat Engine-Zeile“, Stand 2026-12-02):
 *  - audio-interface `src/obsidian/settings-tab.ts:208` (`renderEngineRow`, Ursprung; Zustand aus Bereitschaft + Download + Cache-Status, nur Text, kein Symbol);
 *  - protocol-droid `src/obsidian/settings-tab.ts:256` (`renderModelRow`) mit `src/core/model-sets.ts` (`modelStatusLook`, `modelActions`): Zustand je Menge, Symbol + Wort, Fortschritt, Fehler mit `role="alert"`;
 *  - local-image-generator `src/obsidian/settings-tab.ts:294` (`renderModel`): ausführlicher Fortschrittstext, Entfernen gesperrt während einer Generierung.
 *
 *  Jeder Unterschied hat einen Grund oder ist angeglichen:
 *  - Status: immer der §8-Status-Indikator (Symbol, Farbe, Klasse, `aria-label`, Wort); audio-interface und local-image-generator zeigten nur Text (Drift, angeglichen an protocol-droid).
 *  - Entfernen während Arbeit (protocol-droid ließ den Knopf weg, local-image-generator sperrte ihn mit Tooltip): gesperrt MIT Grund (`state.removeBlocked`), weil der Nutzer sonst nicht erfährt, warum der Knopf fehlt.
 *  - Läuft ein anderes Laden (`state.otherBusy`, nur protocol-droid hat mehrere Mengen): die Knöpfe stehen gesperrt mit Grund, statt zu verschwinden (derselbe Grund).
 *  - Nach einem Fehler heißt der Knopf immer „Erneut versuchen“ (audio-interface) und nicht „Laden“ (local-image-generator); „Entfernen“ steht nur, wenn schon Dateien da sind (`hasFiles`).
 *  - Die Bestätigung vor dem Entfernen trägt „Abbrechen“ (protocol-droid beschriftete den Abbruch-Knopf der Bestätigung mit „Abbrechen“ aus dem Lade-Abbruch — gleiches Wort, ein Text).
 *  - Der Fortschrittstext bleibt Sache des Plugins (`state.detail`: Dateiname, Byte, Datei i von n — local-image-generator ist hier am reichsten); ohne Text zeigt die Zeile Prozent aus `done`/`total`. Das Kit formatiert keine Bytes.
 *
 *  Vertrag: Das Plugin besitzt den Zustand. `port.state()` wird bei jedem `update()` frisch gelesen; das Plugin ruft `handle.update()` bei jedem Zustandswechsel und Fortschrittsschritt.
 *  Fortschritt zeichnet nur Status, Text und Balken neu; die Knöpfe werden nur neu gebaut, wenn sich die Knopfmenge ändert (ein Neuaufbau je Tick verschluckt Klicks).
 *  Die Zeile ruft `port.remove()` erst nach der Bestätigung. Wirft ein Port-Aufruf, steht eine Meldung (`strings.actionFailed`, sonst `onError`) und die Zeile zeichnet neu.
 *
 *  Styles: `MODEL_ROW_CSS` und `STATUS_INDICATOR_CSS`, beide wortgleich in die `styles.css` des Plugins. Texte vom Plugin (Kit bleibt i18n-frei); EN/DE sind Vorgaben zum Durchreichen oder
 *  Überlagern (`strings: { lang: "de", remove: "Löschen" }`, Teil-Merge). */
export type ModelRowPhase = "missing" | "partial" | "loading" | "ready" | "error" | "unavailable";

export interface ModelRowState {
  phase: ModelRowPhase;
  /** Fortschritt in Byte oder Schritten; nur mit `total` > 0 zeichnet die Zeile einen Balken. */
  done?: number;
  total?: number;
  /** Text neben dem Status: im Zustand `loading` der Fortschrittstext (sonst Prozent), im Zustand `ready` etwa eine Version. */
  detail?: string;
  /** Im Zustand `loading`: `false` nimmt den Abbrechen-Knopf weg (ein Schritt, den man nicht abbrechen kann, etwa die Prüfung der Grafikkarte in local-image-generator). Vorgabe `true`. */
  cancellable?: boolean;
  /** Fehlermeldung im Zustand `error` oder `unavailable`; steht mit `role="alert"` in der Zeile. */
  message?: string;
  /** Was der Download jetzt noch kostet, bereits formatiert („120 MB“); steht im Knopf „Laden (120 MB)“. */
  size?: string;
  /** Im Zustand `error`: liegen schon Dateien da? Nur dann steht „Entfernen“. */
  hasFiles?: boolean;
  /** Grund, warum „Entfernen“ gerade gesperrt ist (etwa „Eine Generierung läuft“): der Knopf steht gesperrt, der Grund im Tooltip. */
  removeBlocked?: string;
  /** Ein anderes Laden läuft: die Knöpfe stehen gesperrt (`strings.otherBusy` im Tooltip). */
  otherBusy?: boolean;
}

export type ModelRowAction = "download" | "resume" | "retry" | "abort" | "remove";

/** Die Knöpfe zu einem Zustand, in Anzeigereihenfolge. `loading` hat nur „Abbrechen“ (außer `cancellable: false`); `unavailable` hat keinen Knopf: hier ist nichts zu tun (local-image-generator: die Grafikkarte kann es nicht). */
export function modelRowActions(state: ModelRowState): ModelRowAction[] {
  switch (state.phase) {
    case "unavailable": return [];
    case "loading": return state.cancellable === false ? [] : ["abort"];
    case "missing": return ["download"];
    case "partial": return ["resume", "remove"];
    case "ready": return ["remove"];
    case "error": return state.hasFiles === true ? ["retry", "remove"] : ["retry"];
  }
}

export interface ModelRowPort {
  state(): ModelRowState;
  /** Laden, Fortsetzen und erneut Versuchen sind derselbe Aufruf: das Plugin lädt, was fehlt. */
  download(): void | Promise<void>;
  abort(): void | Promise<void>;
  /** Wird erst nach der Bestätigung gerufen. */
  remove(): void | Promise<void>;
}

export interface ModelRowStrings {
  statusMissing: string;
  statusPartial: string;
  statusLoading: string;
  statusReady: string;
  statusError: string;
  statusUnavailable: string;
  /** Knopf „Laden“; mit `size` („Laden (120 MB)“). */
  download: (size?: string) => string;
  resume: string;
  retry: string;
  abort: string;
  remove: string;
  /** „Abbrechen“ der Bestätigung. */
  cancel: string;
  removeConfirm: (name: string) => string;
  otherBusy: string;
  actionFailed: (message: string) => string;
  /** `aria-label` des Balkens. */
  progress: string;
}

export interface ModelRowStringsOverride extends Partial<ModelRowStrings> {
  lang?: "en" | "de";
}

export const MODEL_ROW_STRINGS_EN: ModelRowStrings = {
  statusMissing: "Not downloaded",
  statusPartial: "Partly downloaded",
  statusLoading: "Downloading",
  statusReady: "Ready",
  statusError: "Failed",
  statusUnavailable: "Unavailable",
  download: (size) => (size === undefined || size === "" ? "Download" : `Download (${size})`),
  resume: "Resume",
  retry: "Retry",
  abort: "Cancel",
  remove: "Remove",
  cancel: "Cancel",
  removeConfirm: (name) => `Remove “${name}”? You can download it again later.`,
  otherBusy: "Another download is running",
  actionFailed: (message) => `Failed: ${message}`,
  progress: "Download progress",
};

export const MODEL_ROW_STRINGS_DE: ModelRowStrings = {
  statusMissing: "Nicht geladen",
  statusPartial: "Teilweise geladen",
  statusLoading: "Wird geladen",
  statusReady: "Bereit",
  statusError: "Fehlgeschlagen",
  statusUnavailable: "Nicht verfügbar",
  download: (size) => (size === undefined || size === "" ? "Laden" : `Laden (${size})`),
  resume: "Fortsetzen",
  retry: "Erneut versuchen",
  abort: "Abbrechen",
  remove: "Entfernen",
  cancel: "Abbrechen",
  removeConfirm: (name) => `„${name}“ entfernen? Du kannst es später erneut laden.`,
  otherBusy: "Ein anderer Download läuft",
  actionFailed: (message) => `Fehlgeschlagen: ${message}`,
  progress: "Fortschritt des Ladens",
};

/** Default der Sprache (EN ohne Angabe), Feld für Feld von `override` überlagert; ein ausdrückliches `undefined` überschreibt nichts. */
export function resolveModelRowStrings(override?: ModelRowStringsOverride): ModelRowStrings {
  const base = override?.lang === "de" ? MODEL_ROW_STRINGS_DE : MODEL_ROW_STRINGS_EN;
  if (!override) return base;
  const { lang: _lang, ...fields } = override;
  return { ...base, ...(Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<ModelRowStrings>) };
}

export interface ModelRowOptions {
  /** Für die Bestätigung vor dem Entfernen. */
  app: App;
  /** Name der Zeile (auch in der Bestätigung). */
  name: string;
  /** Beschreibung (Größe, Lizenz); eine Funktion bekommt das Beschreibungs-Element (etwa für einen Lizenz-Link). */
  desc?: string | ((descEl: HTMLElement) => void);
  port: ModelRowPort;
  /** Text der Bestätigung vor dem Entfernen; Vorgabe `strings.removeConfirm(name)`. */
  confirmMessage?: string;
  /** Meldung bei geworfenem Port-Aufruf; ohne Angabe eine Notice mit `strings.actionFailed`. */
  onError?: (error: unknown) => void;
  strings?: ModelRowStringsOverride;
}

export interface ModelRowHandle {
  setting: Setting;
  /** Liest `port.state()` neu und zeichnet; Fortschritt zeichnet nur Status, Text und Balken. */
  update(): void;
}

const PHASE: Record<ModelRowPhase, StatusPhase> = { missing: "idle", partial: "warning", loading: "checking", ready: "ok", error: "error", unavailable: "error" };

function statusWord(phase: ModelRowPhase, s: ModelRowStrings): string {
  switch (phase) {
    case "missing": return s.statusMissing;
    case "partial": return s.statusPartial;
    case "loading": return s.statusLoading;
    case "ready": return s.statusReady;
    case "error": return s.statusError;
    case "unavailable": return s.statusUnavailable;
  }
}

/** Fortschritt in ganzen Prozent, 0 bis 100; `null` ohne verwertbares `total`. */
function percent(state: ModelRowState): number | null {
  if (state.total === undefined || !(state.total > 0)) return null;
  const done = Math.max(0, Math.min(state.done ?? 0, state.total));
  return Math.round((done / state.total) * 100);
}

/** Baut die Zeile unter `containerEl` und zeichnet sie einmal. */
export function buildModelRow(containerEl: HTMLElement, opts: ModelRowOptions): ModelRowHandle {
  const s = resolveModelRowStrings(opts.strings);
  const setting = new Setting(containerEl).setName(opts.name);
  setting.settingEl.addClass?.("okit-model-row");
  if (typeof opts.desc === "function") opts.desc(setting.descEl);
  else if (opts.desc !== undefined) setting.setDesc(opts.desc);

  const control = setting.controlEl;
  const info = control.createDiv({ cls: "okit-model-row-info" });
  const status: StatusParts = buildStatus(info, "okit-model-row-status");
  let detailEl: HTMLElement | null = null;
  let barEl: HTMLElement | null = null;
  let errorEl: HTMLElement | null = null;
  let actionKey: string | null = null;

  const fail = (e: unknown): void => {
    if (opts.onError) opts.onError(e);
    else new Notice(s.actionFailed(errorMessage(e)));
  };
  const run = (fn: () => void | Promise<void>): void => {
    void (async () => {
      try { await fn(); } catch (e) { fail(e); }
      update();
    })();
  };
  const onRemove = (): void => {
    void (async () => {
      const ok = await confirmAction(opts.app, {
        message: opts.confirmMessage ?? s.removeConfirm(opts.name),
        confirmLabel: s.remove,
        cancelLabel: s.cancel,
        warning: true,
      });
      if (ok) run(() => opts.port.remove());
    })();
  };

  function update(): void {
    const state = opts.port.state();
    // Status, Text, Balken, Fehler: je Aufruf, billig und ohne Knöpfe.
    paintStatus(status, PHASE[state.phase], statusWord(state.phase, s));
    const pct = state.phase === "loading" ? percent(state) : null;
    const detail = state.phase === "loading" ? (state.detail ?? (pct === null ? undefined : `${pct} %`)) : state.detail;
    if (detail !== undefined && detail !== "") {
      detailEl ??= info.createSpan({ cls: "okit-model-row-detail" });
      detailEl.setText(detail);
    } else if (detailEl) { detailEl.remove(); detailEl = null; }
    if (pct !== null) {
      if (!barEl) {
        barEl = info.createEl("progress", { cls: "okit-model-row-bar", attr: { max: "100", "aria-label": s.progress } });
      }
      barEl.setAttribute("value", String(pct));
    } else if (barEl) { barEl.remove(); barEl = null; }
    if ((state.phase === "error" || state.phase === "unavailable") && state.message !== undefined && state.message !== "") {
      errorEl ??= control.createDiv({ cls: "okit-model-row-error", attr: { role: "alert" } });
      errorEl.setText(state.message);
    } else if (errorEl) { errorEl.remove(); errorEl = null; }

    // Knöpfe: nur neu bauen, wenn sich Menge oder Sperre ändern.
    const actions = modelRowActions(state);
    const key = JSON.stringify([actions, state.size ?? null, state.removeBlocked ?? null, state.otherBusy === true]);
    if (key === actionKey) return;
    actionKey = key;
    for (const b of setting.components.splice(0)) (b as { buttonEl?: HTMLElement }).buttonEl?.remove();
    for (const action of actions) {
      setting.addButton((b) => {
        const cta = action === "download" || action === "resume" || action === "retry";
        if (action === "download") b.setButtonText(s.download(state.size));
        else if (action === "resume") b.setButtonText(s.resume);
        else if (action === "retry") b.setButtonText(s.retry);
        else if (action === "abort") b.setButtonText(s.abort);
        else b.setButtonText(s.remove);
        if (cta) b.setCta();
        if (action === "remove") applyDestructive(b);
        const blocked = action === "abort" ? undefined : state.removeBlocked !== undefined && action === "remove" ? state.removeBlocked : state.otherBusy === true ? s.otherBusy : undefined;
        if (blocked !== undefined) { b.setDisabled(true); b.setTooltip(blocked); }
        b.onClick(() => {
          if (action === "abort") run(() => opts.port.abort());
          else if (action === "remove") onRemove();
          else run(() => opts.port.download());
        });
      });
    }
  }

  update();
  return { setting, update };
}

export const MODEL_ROW_CSS = `
.okit-model-row .setting-item-control { flex-wrap: wrap; justify-content: flex-end; gap: var(--size-4-2); }
.okit-model-row-info { display: flex; flex-wrap: wrap; align-items: center; gap: var(--size-4-2); min-width: 0; }
/* Der Status bleibt in einer Zeile: „Not downloaded“ brach im Einstellungsfenster um (1.15.1). */
.okit-model-row-status { white-space: nowrap; }
.okit-model-row-detail { font-size: var(--font-ui-small); color: var(--text-muted); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.okit-model-row-bar { width: 8em; max-width: 100%; height: var(--size-4-2); }
.okit-model-row-error { flex-basis: 100%; text-align: right; font-size: var(--font-ui-small); color: var(--text-error); overflow-wrap: anywhere; }
.is-mobile .okit-model-row.setting-item { flex-wrap: wrap; }
.is-mobile .okit-model-row.setting-item .setting-item-info { flex: 1 1 100%; }
.is-mobile .okit-model-row.setting-item .setting-item-control { flex: 1 1 100%; }
`;
