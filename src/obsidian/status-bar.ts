import { setIcon } from "obsidian";
import { t } from "../i18n/strings";
import { formatElapsed } from "../vendor/code-kit/elapsed";
import { statusLook } from "./recording-panel";
import type { RecordingSession } from "./recording-session";

/** Statusleiste während der Aufnahme: Icon plus Text („Aufnahme 12:34“, „Pausiert 12:34“, „Unterbrochen 12:34“); Klick öffnet die Ansicht.
 *  Außerhalb der Aufnahme ist der Eintrag ausgeblendet. Gibt die Abmeldung zurück. */
export function bindStatusBar(item: HTMLElement, session: RecordingSession, open: () => void): () => void {
  item.addClass("pd-statusbar");
  item.setAttribute("aria-label", t("statusbar.tooltip"));
  item.setAttribute("role", "button");
  item.setAttribute("tabindex", "0");
  item.addEventListener("click", open);
  item.addEventListener("keydown", (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
  const icon = item.createSpan({ cls: "pd-statusbar-icon" });
  const text = item.createSpan({ cls: "pd-statusbar-text" });
  let shown = "";
  return session.subscribe((v) => {
    const s = v.model.state;
    const visible = s === "recording" || s === "paused" || s === "interrupted";
    item.toggleClass("pd-hidden", !visible);
    if (!visible) return;
    const look = statusLook(s, (v.quality?.active.length ?? 0) > 0);
    if (shown !== look.icon) { icon.empty(); setIcon(icon, look.icon); shown = look.icon; }
    const time = formatElapsed(v.model.elapsedMs);
    text.setText(s === "recording" ? t("statusbar.recording", time) : s === "paused" ? t("statusbar.paused", time) : t("statusbar.interrupted", time));
  });
}
