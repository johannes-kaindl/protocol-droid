// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/obsidian/status-bar.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { setIcon } from "obsidian";
import { t } from "../strings";
import { formatElapsed } from "../../../code-kit/elapsed";
import { createStatusBarItem, type StatusBarHost, type StatusBarItemHandle } from "../../../kit-obsidian/status-bar-item";
import { statusLook } from "./recording-panel";
import type { RecordingSession } from "./recording-session";

export interface StatusBarBinding {
  /** Der Handle des Kit-Bausteins: `setVisible` legt den Schalter aus den Einstellungen um. */
  item: StatusBarItemHandle;
  /** Meldet sich von der Sitzung ab und hängt den Eintrag ab. */
  off(): void;
}

/** Statusleiste während der Aufnahme: Icon plus Text („Aufnahme 12:34“, „Pausiert 12:34“, „Unterbrochen 12:34“); Klick öffnet die Ansicht.
 *  Außerhalb der Aufnahme ist der Eintrag ausgeblendet (Text `null`), und `visible` ist der Schalter `showStatusBar` (Kit-Baustein `createStatusBarItem`, UI-STANDARD §8). */
export function bindStatusBar(plugin: StatusBarHost, visible: boolean, session: RecordingSession, open: () => void): StatusBarBinding {
  let line: { icon: string; label: string } | null = null;
  const item = createStatusBarItem({
    plugin,
    visible,
    text: null,
    cls: "pd-statusbar",
    onCreate: (el) => {
      el.setAttribute("aria-label", t("statusbar.tooltip"));
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.addEventListener("click", open);
      el.addEventListener("keydown", (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    },
    render: (el) => {
      el.empty();
      if (line === null) return;
      setIcon(el.createSpan({ cls: "pd-statusbar-icon" }), line.icon);
      el.createSpan({ cls: "pd-statusbar-text", text: line.label });
    },
  });
  const unsubscribe = session.subscribe((v) => {
    const s = v.model.state;
    if (s !== "recording" && s !== "paused" && s !== "interrupted") {
      line = null;
      item.set(null);
      return;
    }
    const time = formatElapsed(v.model.elapsedMs);
    line = {
      icon: statusLook(s, (v.quality?.active.length ?? 0) > 0).icon,
      label: s === "recording" ? t("statusbar.recording", time) : s === "paused" ? t("statusbar.paused", time) : t("statusbar.interrupted", time),
    };
    item.set("");
  });
  return { item, off: () => { unsubscribe(); item.destroy(); } };
}
