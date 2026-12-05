// vendored from obsidian-kit@0.127.0, src/apps/protocol-droid/obsidian/meetings-panel.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { setIcon } from "obsidian";
import type { HubPanel } from "../../../kit-obsidian/hub";
import { t } from "../strings";
import { jobProgressView, transcribeBlock, type MeetingRow, type TranscribeBlock, type TranscribeContext, type JobProgressLike } from "../core/meetings-list";
import { modelSetLabel } from "../core/model-sets";
import { stage1ProgressText } from "./stage1-ui";
import { transcriptLines } from "../core/transcript-view";
import type { TranscriptV1 } from "../core/transcript";

/** Was das Panel „Besprechungen“ vom Plugin braucht. `main.ts` verdrahtet es (Vault, Sitzung, Modelle, Lauf); Tests geben eine Attrappe. */
export interface MeetingsHost {
  /** Die Besprechungen im Zielordner, neueste zuerst (`meetingRows`). */
  rows(): MeetingRow[];
  context(): TranscribeContext;
  /** Der laufende Lauf (höchstens einer). */
  job(): { path: string; progress: JobProgressLike | null } | null;
  /** Fehlertext des letzten Laufs für diese Notiz oder `null`. */
  lastError(path: string): string | null;
  transcribe(path: string): void;
  abort(): void;
  readTranscript(notePath: string): Promise<TranscriptV1 | null>;
  openNote(path: string): void;
  importVault(): void;
  importFile(): void;
  /** Meldet jede Änderung, die die Anzeige betrifft (Dateien, Aufnahme, Modelle, Lauf). Gibt die Abmeldung zurück. */
  subscribe(fn: () => void): () => void;
}

export function blockText(b: TranscribeBlock): string {
  if (b.reason === "models-missing") return t("meetings.blocked.models-missing", b.missing.map(modelSetLabel).join(", "));
  return t(`meetings.blocked.${b.reason}`);
}

/** Hub-Tab „Besprechungen“: Import, Liste mit Stufe, „Transkribieren“ je Zeile, Fortschritt mit Abbruch, lesbare Ansicht eines Transkripts. */
export class MeetingsPanel implements HubPanel<"meetings"> {
  readonly id = "meetings" as const;
  readonly icon = "list";
  get label(): string { return t("tab.meetings"); }

  private root!: HTMLElement;
  private blockedEl!: HTMLElement;
  private jobEl!: HTMLElement;
  private jobTitle!: HTMLElement;
  private jobText!: HTMLElement;
  private jobBar!: HTMLElement;
  private listHost!: HTMLElement;
  private transcriptEl!: HTMLElement;
  private unsubscribe: (() => void) | null = null;
  private shownList = "";
  private openTranscript: string | null = null;

  constructor(private readonly host: MeetingsHost) {}

  mount(container: HTMLElement): void {
    const root = container.createDiv({ cls: "pd-panel pd-meetings" });
    this.root = root;

    const imp = root.createDiv({ cls: "pd-import" });
    imp.createEl("h4", { cls: "pd-section-heading", text: t("meetings.import") });
    const actions = imp.createDiv({ cls: "pd-actions" });
    actions.createEl("button", { cls: "pd-import-btn", text: t("meetings.importVault") }).addEventListener("click", () => { this.host.importVault(); });
    actions.createEl("button", { cls: "pd-import-btn", text: t("meetings.importFile") }).addEventListener("click", () => { this.host.importFile(); });

    this.blockedEl = root.createDiv({ cls: "pd-blocked pd-hidden", attr: { role: "status" } });

    this.jobEl = root.createDiv({ cls: "pd-job pd-hidden" });
    this.jobTitle = this.jobEl.createDiv({ cls: "pd-job-title" });
    const status = this.jobEl.createDiv({ cls: "pd-status is-checking", attr: { role: "status" } });
    setIcon(status.createSpan({ cls: "pd-status-icon" }), "loader");
    this.jobText = status.createSpan({ cls: "pd-status-text pd-job-text" });
    this.jobBar = this.jobEl.createEl("progress", { cls: "pd-job-bar", attr: { "aria-label": t("meetings.job.progress") } });
    this.jobEl.createEl("button", { cls: "pd-job-abort", text: t("meetings.job.abort") }).addEventListener("click", () => { this.host.abort(); });

    this.listHost = root.createDiv({ cls: "pd-meetings-host" });
    this.transcriptEl = root.createDiv({ cls: "pd-transcript pd-hidden" });

    this.unsubscribe = this.host.subscribe(() => { this.render(); });
    this.render();
  }

  onShow(): void { this.render(); }

  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private context(): TranscribeContext {
    const ctx = this.host.context();
    return { ...ctx, busy: ctx.busy || this.host.job() !== null };
  }

  private render(): void {
    this.renderJob();
    this.renderList();
  }

  /** Fortschritt in place: Text nur bei Änderung schreiben (`role=status`), kein Neuaufbau der Liste je Meldung. */
  private renderJob(): void {
    const job = this.host.job();
    this.jobEl.toggleClass("pd-hidden", job === null);
    if (job === null) return;
    const view = jobProgressView(job.progress);
    const title = this.host.rows().find((r) => r.path === job.path)?.title ?? job.path;
    if (this.jobTitle.textContent !== title) this.jobTitle.setText(title);
    // Fortschritt je Stufe aus gezählten Schritten, nie geschätzt (`stage1ProgressText`).
    const text = stage1ProgressText(job.progress);
    if (this.jobText.textContent !== text) this.jobText.setText(text);
    if (view.fraction === null) {
      this.jobBar.removeAttribute("value");
    } else {
      this.jobBar.setAttribute("max", "1");
      this.jobBar.setAttribute("value", String(view.fraction));
    }
  }

  private renderList(): void {
    const rows = this.host.rows();
    const ctx = this.context();
    const block = transcribeBlock(ctx);
    const blockedText = block !== null && block.reason !== "busy" && rows.length > 0 ? blockText(block) : "";
    const errors = rows.map((r) => this.host.lastError(r.path) ?? "");
    const sig = JSON.stringify([rows, block, blockedText, errors]);
    if (blockedText !== this.blockedEl.textContent) this.blockedEl.setText(blockedText);
    this.blockedEl.toggleClass("pd-hidden", blockedText === "");
    if (sig === this.shownList) return;
    this.shownList = sig;

    this.listHost.empty();
    if (rows.length === 0) {
      this.listHost.createDiv({ cls: "pd-empty", text: t("meetings.empty") });
      return;
    }
    const list = this.listHost.createEl("ul", { cls: "pd-meetings-list" });
    rows.forEach((row, i) => {
      const li = list.createEl("li", { cls: `pd-meeting is-${row.stage}` });
      const main = li.createDiv({ cls: "pd-meeting-main" });
      main.createEl("button", { cls: "pd-meeting-title", text: row.title, attr: { "aria-label": t("meetings.openNote", row.title) } }).addEventListener("click", () => { this.host.openNote(row.path); });
      const facts = [`${row.date} ${row.start}`.trim(), row.durationMin === null ? "" : t("meetings.duration", row.durationMin), row.source === "import" ? t("meetings.source.import") : ""].filter((x) => x !== "");
      main.createDiv({ cls: "pd-meeting-facts", text: facts.join(" · ") });

      const transcribed = row.stage === "transcribed";
      const status = li.createDiv({ cls: `pd-status ${transcribed ? "is-ok" : ""}`.trim() });
      setIcon(status.createSpan({ cls: "pd-status-icon" }), transcribed ? "circle-check" : "mic");
      status.createSpan({ cls: "pd-status-text pd-stage-text", text: t(`meetings.stage.${row.stage}`) });

      const btns = li.createDiv({ cls: "pd-actions" });
      const go = btns.createEl("button", { cls: "pd-transcribe", text: transcribed ? t("meetings.transcribeAgain") : t("meetings.transcribe") });
      go.disabled = block !== null;
      if (block !== null) go.setAttribute("title", blockText(block));
      else go.addClass("mod-cta");
      go.addEventListener("click", () => { if (!go.disabled) this.host.transcribe(row.path); });
      if (transcribed) btns.createEl("button", { cls: "pd-read", text: t("meetings.read") }).addEventListener("click", () => { void this.showTranscript(row); });

      const err = errors[i] ?? "";
      if (err !== "") li.createDiv({ cls: "pd-meeting-error", text: err, attr: { role: "alert" } });
    });
  }

  private async showTranscript(row: MeetingRow): Promise<void> {
    this.openTranscript = row.path;
    const el = this.transcriptEl;
    el.empty();
    el.removeClass("pd-hidden");
    const head = el.createDiv({ cls: "pd-transcript-head" });
    head.createEl("h4", { cls: "pd-section-heading", text: t("transcript.heading", row.title) });
    head.createEl("button", { cls: "pd-transcript-close", text: t("transcript.close") }).addEventListener("click", () => {
      this.openTranscript = null;
      el.empty();
      el.addClass("pd-hidden");
    });
    const tr = await this.host.readTranscript(row.path).catch(() => null);
    if (this.openTranscript !== row.path) return; // inzwischen geschlossen oder ein anderes Transkript geöffnet
    if (tr === null) {
      el.createDiv({ cls: "pd-transcript-error", text: t("transcript.unreadable"), attr: { role: "alert" } });
      return;
    }
    const lines = transcriptLines(tr);
    if (lines.length === 0) {
      el.createDiv({ cls: "pd-empty", text: t("transcript.empty") });
      return;
    }
    const body = el.createDiv({ cls: "pd-transcript-body" });
    for (const line of lines) {
      const div = body.createDiv({ cls: "pd-tline" });
      div.createSpan({ cls: "pd-tline-time", text: line.time });
      div.createSpan({ cls: "pd-tline-who", text: line.speaker === null ? t("transcript.unknown") : t("transcript.person", line.speaker) });
      div.createSpan({ cls: "pd-tline-text", text: line.text });
    }
  }
}
