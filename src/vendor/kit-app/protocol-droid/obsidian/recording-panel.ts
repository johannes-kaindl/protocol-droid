// vendored from obsidian-kit@0.128.0, src/apps/protocol-droid/obsidian/recording-panel.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { setIcon } from "obsidian";
import type { HubPanel } from "../../../kit-obsidian/hub";
import type { QualityKind } from "../../../code-kit/audio-quality";
import { formatElapsed } from "../../../code-kit/elapsed";
import type { SessionModel, SessionState } from "../core/session-machine";
import { t, type StringKey } from "../strings";
import type { RecordingSession, SessionView } from "./recording-session";
import type { LiveText, LiveTextState } from "./live-text";

/** Text des Befundes `kind` (Schlüssel `hint.<kind>`). */
export function hintKey(kind: QualityKind): StringKey {
  return `hint.${kind}`;
}

const ERROR_CODES = [
  "permission-denied", "no-device", "unsupported", "start-failed", "write-failed", "no-audio", "finalize-failed", "note-update-failed",
  "announce-failed", "log-write-failed", "folder-follow-failed", "busy",
] as const;

/** Übersetzt `model.error` (`"<code>"` oder `"<code>: <Detail>"`, siehe SessionErrorCode) in Nutzertext; das Detail hängt in Klammern an. */
export function errorText(error: string | null): string | null {
  if (error === null) return null;
  const cut = error.indexOf(": ");
  const code = cut === -1 ? error : error.slice(0, cut);
  const detail = cut === -1 ? "" : error.slice(cut + 2);
  const known = (ERROR_CODES as readonly string[]).includes(code);
  const base = t(known ? (`error.${code}` as StringKey) : "error.unknown");
  return detail === "" ? base : `${base} (${detail})`;
}

/** Pegelbalken: -60 dBFS (leer) bis 0 dBFS (voll). */
export function levelFraction(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.min(1, Math.max(0, (db + 60) / 60));
}

export interface StatusLook { cls: "is-checking" | "is-ok" | "is-error" | "is-warning" | ""; icon: string }

/** Status-Indikator (UI-STANDARD §8): Klasse, Icon UND Wort; nie nur Farbe (CORE-META-20). */
export function statusLook(state: SessionState, hasFindings: boolean): StatusLook {
  switch (state) {
    case "starting":
    case "finalizing": return { cls: "is-checking", icon: "loader" };
    case "recording": return hasFindings ? { cls: "is-warning", icon: "alert-triangle" } : { cls: "is-ok", icon: "circle-check" };
    case "done": return { cls: "is-ok", icon: "circle-check" };
    case "paused":
    case "interrupted": return { cls: "is-warning", icon: "alert-triangle" };
    case "failed": return { cls: "is-error", icon: "circle-x" };
    case "idle": return { cls: "", icon: "mic" };
  }
}

/** Der Link „Notiz öffnen“ erscheint, sobald die Aufnahme gespeichert ist (M8). */
export function savedNotePath(v: SessionView): string | null {
  return v.model.state === "done" ? v.notePath : null;
}

export const isActive = (m: SessionModel): boolean =>
  m.state === "starting" || m.state === "recording" || m.state === "paused" || m.state === "interrupted" || m.state === "finalizing";

/** Wie viel vom Live-Text das Panel zeigt (die letzten Zeichen): ältere Phrasen stehen in der Aufnahme, der Bereich ist ein Blick auf das Jetzt. */
export const LIVE_TAIL_CHARS = 1200;

/** Der Text im Tail des Live-Bereichs: die letzten `LIVE_TAIL_CHARS` Zeichen, an einer Wortgrenze beginnend; ein Auslassungszeichen zeigt das Abschneiden. */
export function liveTailText(text: string, max: number = LIVE_TAIL_CHARS): string {
  if (text.length <= max) return text;
  const cut = text.slice(text.length - max);
  const space = cut.indexOf(" ");
  return `… ${space === -1 ? cut : cut.slice(space + 1)}`;
}

export interface LiveLook { cls: StatusLook["cls"]; icon: string; key: StringKey }

/** Statuszeile des Live-Bereichs (Status-Indikator, UI-STANDARD §8): Klasse, Icon UND Wort; pausiert hat Vorrang. */
export function liveLook(s: Pick<LiveTextState, "pending" | "paused">): LiveLook {
  if (s.paused) return { cls: "is-warning", icon: "alert-triangle", key: "live.paused" };
  if (s.pending) return { cls: "is-checking", icon: "loader", key: "live.recognizing" };
  return { cls: "is-ok", icon: "circle-check", key: "live.listening" };
}

/** Ist der Bereich zu sehen? Nur mit geladenen Modellen (`visible`) und solange aufgenommen wird oder noch Text vom letzten Lauf steht. */
export function liveAreaShown(s: LiveTextState, active: boolean): boolean {
  return s.visible && (active || s.text !== "");
}

/** Was das Panel vom Kit-Baustein `stream-area` braucht (`buildStreamArea`, nur Tail; UI-STANDARD „Streaming-Antwortbereich“). Ein Stück-Typ statt des Kit-Typs, damit Tests
 *  ohne DOM laufen und der Baustein erst in `main.ts` angeschlossen wird. */
export interface LiveAreaPort {
  rootEl: HTMLElement;
  /** Statuszeile des Bausteins; das Panel bestückt sie mit dem Status-Indikator. */
  statusEl: HTMLElement;
  setTail(text: string): void;
  withFollow(mutate: () => void): void;
}

export interface LivePanelDeps {
  text: LiveText;
  /** Baut den Bereich in `parent`. Fehlt sie (Baustein nicht angeschlossen), bleibt der Live-Bereich aus. */
  buildArea?: (parent: HTMLElement) => LiveAreaPort;
}

/** Panel „Aufnahme“ im Hub: Titel, Ankündigung, Status, Zeit, Pegel, Befunde, Knöpfe. Zeichnet bei jeder `SessionView` an Ort und Stelle nach. */
export class RecordingPanel implements HubPanel<"recording"> {
  readonly id = "recording" as const;
  readonly icon = "mic";
  get label(): string { return t("tab.recording"); }

  private unsubscribe: (() => void) | null = null;
  private titleInput!: HTMLInputElement;
  private announcedInput!: HTMLInputElement;
  private statusEl!: HTMLElement;
  private statusIcon!: HTMLElement;
  private statusText!: HTMLElement;
  private timeEl!: HTMLElement;
  private levelFill!: HTMLElement;
  private levelBar!: HTMLElement;
  private levelText!: HTMLElement;
  private hintsEl!: HTMLElement;
  private errorEl!: HTMLElement;
  private noteLink!: HTMLAnchorElement;
  private shownNote: string | null = null;
  private primary!: HTMLButtonElement;
  private secondary!: HTMLButtonElement;
  private recoverBtn: HTMLButtonElement | null = null;
  private shownIcon = "";
  private shownHints = "";
  private last: SessionView | null = null;
  private liveWrap: HTMLElement | null = null;
  private liveArea: LiveAreaPort | null = null;
  private liveIcon!: HTMLElement;
  private liveStatusText!: HTMLElement;
  private shownLiveIcon = "";
  private shownTail: string | null = null;
  private unsubscribeLive: (() => void) | null = null;

  /** `openNote` öffnet die Notiz zum Pfad (die Ansicht liefert es; das Panel kennt `obsidian` nur für Icons). `live` bringt den Live-Text (nur Desktop, sonst weglassen). */
  constructor(
    private readonly session: RecordingSession,
    private readonly openNote: (path: string) => void = () => undefined,
    private readonly live?: LivePanelDeps,
    /** Stellt unfertige Aufnahmen wieder her (Befehl „Unfertige Aufnahmen wiederherstellen“). Fehlt es, gibt es keinen Knopf. */
    private readonly recover?: () => void,
    /** Zeigt den Hinweis, dass eine Aufnahme vom Handy nur ankommt, wenn die Synchronisierung auch Audio überträgt (am Handy; auf dem Desktop würde er nur stören). */
    private readonly syncHint: boolean = false,
  ) {}

  mount(container: HTMLElement): void {
    const root = container.createDiv({ cls: "pd-panel" });

    const titleRow = root.createDiv({ cls: "pd-row" });
    const titleId = "pd-title";
    titleRow.createEl("label", { cls: "pd-label", text: t("recording.titleLabel"), attr: { for: titleId } });
    this.titleInput = titleRow.createEl("input", { cls: "pd-title", attr: { id: titleId, type: "text", placeholder: t("recording.titlePlaceholder") } });
    const draft = this.session.getDraft();
    this.titleInput.value = draft.title;
    this.titleInput.addEventListener("input", () => { this.session.setDraft({ title: this.titleInput.value }); });

    const annRow = root.createDiv({ cls: "pd-row pd-announced" });
    const annId = "pd-announced";
    this.announcedInput = annRow.createEl("input", { attr: { id: annId, type: "checkbox" } });
    this.announcedInput.checked = draft.announced;
    annRow.createEl("label", { text: t("recording.announced"), attr: { for: annId } });
    annRow.createDiv({ cls: "pd-help", text: t("recording.announcedDesc") });
    if (this.syncHint) root.createDiv({ cls: "pd-help pd-sync-hint", text: t("recording.syncHint") });
    this.announcedInput.addEventListener("change", () => {
      this.session.setDraft({ announced: this.announcedInput.checked });
      if (this.last !== null && isActive(this.last.model)) void this.session.setAnnounced(this.announcedInput.checked);
    });

    this.statusEl = root.createDiv({ cls: "pd-status", attr: { role: "status" } });
    this.statusIcon = this.statusEl.createSpan({ cls: "pd-status-icon" });
    this.statusText = this.statusEl.createSpan({ cls: "pd-status-text" });

    this.timeEl = root.createDiv({ cls: "pd-time" });
    this.levelBar = root.createDiv({ cls: "pd-level", attr: { role: "meter", "aria-label": t("recording.levelLabel"), "aria-valuemin": "-60", "aria-valuemax": "0" } });
    this.levelFill = this.levelBar.createDiv({ cls: "pd-level-fill" });
    this.levelText = root.createDiv({ cls: "pd-level-text" });

    const actions = root.createDiv({ cls: "pd-actions" });
    this.primary = actions.createEl("button", { cls: "pd-primary" });
    this.primary.addEventListener("click", () => { this.onPrimary(); });
    this.secondary = actions.createEl("button", { cls: "pd-secondary" });
    this.secondary.addEventListener("click", () => { this.onSecondary(); });

    this.noteLink = root.createEl("a", { cls: "pd-note-link pd-hidden", text: t("recording.openNote"), attr: { href: "#", role: "button" } });
    this.noteLink.addEventListener("click", (ev) => {
      ev.preventDefault();
      if (this.shownNote !== null) this.openNote(this.shownNote);
    });

    this.errorEl = root.createDiv({ cls: "pd-error", attr: { role: "alert" } });
    if (this.recover !== undefined) {
      // Nach einem Fehler liegen die Teile der Aufnahme noch im Ordner: der Weg zurück steht neben der Meldung, nicht nur in der Befehlspalette (Reste aus Plan 1).
      this.recoverBtn = root.createEl("button", { cls: "pd-recover pd-hidden", text: t("recording.recover") });
      this.recoverBtn.addEventListener("click", () => { this.recover?.(); });
    }
    root.createEl("h4", { cls: "pd-hints-heading", text: t("recording.hintsHeading") });
    this.hintsEl = root.createEl("ul", { cls: "pd-hints" });

    this.mountLive(root);

    this.unsubscribe = this.session.subscribe((v) => { this.render(v); });
  }

  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unsubscribeLive?.();
    this.unsubscribeLive = null;
  }

  /** Live-Bereich über den Kit-Baustein (nur Tail): Statuszeile mit Icon und Wort, darunter die letzten Phrasen. Der Bereich ist erst da, wenn `buildArea` angeschlossen ist. */
  private mountLive(root: HTMLElement): void {
    const live = this.live;
    if (live?.buildArea === undefined) return;
    this.liveWrap = root.createDiv({ cls: "pd-live pd-hidden" });
    this.liveWrap.createEl("h4", { cls: "pd-live-heading", text: t("live.heading") });
    this.liveArea = live.buildArea(this.liveWrap);
    this.liveIcon = this.liveArea.statusEl.createSpan({ cls: "pd-status-icon" });
    this.liveStatusText = this.liveArea.statusEl.createSpan({ cls: "pd-status-text" });
    this.liveArea.statusEl.setAttribute("role", "status");
    this.unsubscribeLive = live.text.subscribe((s) => { this.renderLive(s); });
  }

  private renderLive(s: LiveTextState): void {
    const area = this.liveArea;
    const wrap = this.liveWrap;
    if (area === null || wrap === null) return;
    const shown = liveAreaShown(s, this.last !== null && isActive(this.last.model));
    wrap.toggleClass("pd-hidden", !shown);
    if (!shown) return;
    const look = liveLook(s);
    area.statusEl.removeClasses(["is-checking", "is-ok", "is-error", "is-warning"]);
    area.statusEl.addClasses(["pd-status", look.cls]);
    if (this.shownLiveIcon !== look.icon) {
      this.liveIcon.empty();
      setIcon(this.liveIcon, look.icon);
      this.shownLiveIcon = look.icon;
    }
    const word = s.paused && s.reason !== null ? `${t(look.key)}: ${s.reason}` : t(look.key);
    if (this.liveStatusText.textContent !== word) this.liveStatusText.setText(word); // `role=status`: nur bei Änderung schreiben
    const tail = liveTailText(s.text);
    if (tail !== this.shownTail) {
      this.shownTail = tail;
      area.withFollow(() => { area.setTail(tail); });
    }
  }

  private onPrimary(): void {
    const m = this.last?.model;
    if (m === undefined) return;
    if (m.state === "idle" || m.state === "done" || m.state === "failed") {
      // Der Entwurf gehört der Sitzung, nicht dem Panel: jedes Panel schreibt ihn bei jeder Eingabe, also zählt der zuletzt getippte Titel, egal in welchem Panel (Plan 1b, B3).
      void this.session.startFromDraft();
    } else if (m.state === "recording" || m.state === "paused" || m.state === "interrupted") {
      void this.session.stop();
    }
  }

  private onSecondary(): void {
    const m = this.last?.model;
    if (m === undefined) return;
    if (m.state === "recording") this.session.pause();
    else if (m.state === "paused" || m.state === "interrupted") void this.session.resume();
  }

  private render(v: SessionView): void {
    this.last = v;
    const m = v.model;
    const active = isActive(m);
    const findings = v.quality?.active ?? [];

    this.titleInput.disabled = active;
    if (!active) {
      // Nach dem Speichern setzt die Sitzung den Entwurf zurück: die Felder zeigen, was als Nächstes gilt.
      const draft = this.session.getDraft();
      if (this.titleInput.value !== draft.title) this.titleInput.value = draft.title;
      if (this.announcedInput.checked !== draft.announced) this.announcedInput.checked = draft.announced;
    }
    const look = statusLook(m.state, findings.length > 0);
    this.statusEl.className = `pd-status ${look.cls}`.trim();
    if (this.shownIcon !== look.icon) {
      this.statusIcon.empty();
      setIcon(this.statusIcon, look.icon);
      this.shownIcon = look.icon;
    }
    const stateText = t(`state.${m.state}`);
    if (this.statusText.textContent !== stateText) this.statusText.setText(stateText); // `role=status`: nur bei Änderung schreiben, sonst liest ein Screenreader jeden Frame vor

    this.timeEl.setText(formatElapsed(m.elapsedMs));

    const db = v.quality?.levelDb ?? Number.NEGATIVE_INFINITY;
    this.levelFill.style.width = `${Math.round(levelFraction(db) * 100)}%`;
    this.levelBar.setAttribute("aria-valuenow", Number.isFinite(db) ? String(Math.round(db)) : "-60");
    this.levelText.setText(Number.isFinite(db) ? t("recording.level", Math.round(db)) : "");

    const primaryStart = m.state === "idle" || m.state === "done" || m.state === "failed";
    this.primary.setText(primaryStart ? t("recording.start") : t("recording.stop"));
    this.primary.toggleClass("mod-cta", primaryStart);
    this.primary.toggleClass("mod-warning", !primaryStart);
    this.primary.disabled = m.state === "starting" || m.state === "finalizing";
    const secondaryShown = m.state === "recording" || m.state === "paused" || m.state === "interrupted";
    this.secondary.toggleClass("pd-hidden", !secondaryShown);
    this.secondary.setText(m.state === "recording" ? t("recording.pause") : m.state === "interrupted" ? t("recording.continue") : t("recording.resume"));

    const note = savedNotePath(v);
    if (note !== this.shownNote) {
      this.shownNote = note;
      this.noteLink.toggleClass("pd-hidden", note === null);
    }

    const err = errorText(m.error ?? v.warning);
    this.errorEl.setText(err ?? "");
    this.errorEl.toggleClass("pd-hidden", err === null);
    this.recoverBtn?.toggleClass("pd-hidden", m.state !== "failed");

    const hintKeys = findings.map(hintKey);
    const sig = hintKeys.join("|");
    if (sig !== this.shownHints) {
      this.shownHints = sig;
      this.hintsEl.empty();
      if (hintKeys.length === 0) this.hintsEl.createEl("li", { cls: "pd-hint-none", text: t("recording.noHints") });
      for (const k of hintKeys) this.hintsEl.createEl("li", { cls: "pd-hint", text: t(k) });
    }

    // Sichtbar ist der Live-Bereich nur, solange aufgenommen wird: der Zustand der Sitzung und die Einstellung ändern sich ohne eigene Meldung des Live-Textes.
    if (this.live !== undefined) this.renderLive(this.live.text.state());
  }
}
