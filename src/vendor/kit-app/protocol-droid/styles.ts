// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/styles.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Eigene Regeln von Protocol Droid (nur Theme-Variablen, Präfix `pd-`, UI-STANDARD §3). Die `styles.css` des Plugins setzt sie in dieser Reihenfolge zusammen:
 *  `PROTOCOL_DROID_CSS`, `HUB_CSS`, `STREAM_AREA_CSS`, `COPY_BUTTON_CSS`, `PROTOCOL_DROID_PANEL_CSS`, `STATUS_INDICATOR_CSS`, `SETTINGS_OVERVIEW_CSS`, `MODEL_ROW_CSS`, `SETTING_BODY_HOST_CSS` (die letzte gehört zum Aufruf `settingBodyHost` der Modellzeile). */
export const PROTOCOL_DROID_CSS = `
/* Protocol Droid: nur Theme-Variablen, Präfix pd-. Status nie nur über Farbe: Icon und Wort stehen immer daneben. */
.pd-panel { display: flex; flex-direction: column; gap: var(--size-4-3); padding: var(--size-4-2); }
.pd-row { display: flex; flex-direction: column; gap: var(--size-4-1); }
.pd-label { font-size: var(--font-ui-small); color: var(--text-muted); }
.pd-title { width: 100%; }
.pd-announced { flex-direction: row; flex-wrap: wrap; align-items: center; gap: var(--size-4-2); }
.pd-help { flex-basis: 100%; font-size: var(--font-ui-smaller); color: var(--text-muted); }
.pd-status { display: flex; align-items: center; gap: var(--size-4-2); font-weight: var(--font-semibold); }
.pd-status-icon { display: inline-flex; }
.pd-status.is-ok { color: var(--text-success); }
.pd-status.is-warning { color: var(--text-warning); }
.pd-status.is-error { color: var(--text-error); }
.pd-status.is-checking { color: var(--text-muted); }
.pd-status.is-checking .pd-status-icon svg { animation: pd-spin 1.2s linear infinite; }
@keyframes pd-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .pd-status.is-checking .pd-status-icon svg { animation: none; } }
.pd-time { font-size: var(--font-ui-larger); font-variant-numeric: tabular-nums; }
.pd-level { height: var(--size-4-2); background: var(--background-modifier-border); border-radius: var(--radius-s); overflow: hidden; }
.pd-level-fill { height: 100%; width: 0; background: var(--interactive-accent); }
.pd-level-text { font-size: var(--font-ui-smaller); color: var(--text-muted); min-height: 1em; font-variant-numeric: tabular-nums; }
.pd-actions { display: flex; flex-wrap: wrap; gap: var(--size-4-2); }
.pd-error { padding: var(--size-4-2); border: 1px solid var(--text-error); border-radius: var(--radius-m); color: var(--text-error); }
.pd-hints-heading { margin: 0; font-size: var(--font-ui-small); color: var(--text-muted); }
.pd-hints { margin: 0; padding-left: var(--size-4-5); }
.pd-hint-none { color: var(--text-muted); list-style: none; margin-left: calc(-1 * var(--size-4-5)); }
.pd-hidden { display: none; }
.pd-statusbar { cursor: pointer; }
.pd-statusbar-icon { margin-right: var(--size-4-1); }
`;

/** Live-Bereich, Panel Besprechungen und die Modellzeile in den Einstellungen; steht hinter den Kit-Bausteinen, die es nachschärft. */
export const PROTOCOL_DROID_PANEL_CSS = `
/* Live-Bereich im Panel Aufnahme */
.pd-live { margin-top: var(--size-4-3); }
.pd-live-heading { margin: 0 0 var(--size-4-1); font-size: var(--font-ui-small); color: var(--text-muted); }
.pd-live .okit-stream-body { max-height: 10em; overflow-y: auto; }

/* Panel Besprechungen (Plan 2, Aufgabe 12): Listen-Zeile vertikal (Name, Fakten, Status, Aktion); Status trägt Icon und Wort. */
.pd-section-heading { margin: 0 0 var(--size-4-1); font-size: var(--font-ui-small); color: var(--text-muted); }
.pd-import { display: flex; flex-direction: column; gap: var(--size-4-1); }
.pd-blocked { padding: var(--size-4-2); border: 1px solid var(--background-modifier-border); border-radius: var(--radius-m); color: var(--text-muted); font-size: var(--font-ui-small); }
.pd-job { display: flex; flex-direction: column; gap: var(--size-4-2); padding: var(--size-4-2); border: 1px solid var(--background-modifier-border); border-radius: var(--radius-m); }
.pd-job.pd-hidden, .pd-transcript.pd-hidden { display: none; }
.pd-job-title { font-weight: var(--font-semibold); overflow-wrap: anywhere; }
.pd-job-bar { width: 100%; }
.pd-meetings-host { display: flex; flex-direction: column; gap: var(--size-4-2); }
.pd-meetings-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--size-4-2); }
.pd-meeting { display: flex; flex-direction: column; gap: var(--size-4-1); padding: var(--size-4-2); border: 1px solid var(--background-modifier-border); border-radius: var(--radius-m); }
.pd-meeting-main { display: flex; flex-direction: column; gap: var(--size-2-1); min-width: 0; }
.pd-meetings .pd-meeting-title { align-self: flex-start; max-width: 100%; height: auto; min-height: var(--size-4-6); display: inline-flex; align-items: center; padding: 0; background: none; box-shadow: none; border: none; color: var(--link-color); text-align: left; overflow-wrap: anywhere; cursor: pointer; }
.pd-meetings .pd-meeting-title:hover { color: var(--link-color-hover); text-decoration: underline; }
.pd-meeting-facts { font-size: var(--font-ui-smaller); color: var(--text-muted); font-variant-numeric: tabular-nums; }
.pd-meeting-error { padding: var(--size-4-1) var(--size-4-2); border: 1px solid var(--text-error); border-radius: var(--radius-s); color: var(--text-error); font-size: var(--font-ui-small); overflow-wrap: anywhere; }
.pd-empty { padding: var(--size-4-3); color: var(--text-muted); text-align: center; }
.pd-transcript { display: flex; flex-direction: column; gap: var(--size-4-2); border-top: 1px solid var(--background-modifier-border); padding-top: var(--size-4-3); }
.pd-transcript-head { display: flex; align-items: center; justify-content: space-between; gap: var(--size-4-2); }
.pd-transcript-head .pd-section-heading { margin: 0; overflow-wrap: anywhere; }
.pd-transcript-error { color: var(--text-error); }
.pd-transcript-body { display: flex; flex-direction: column; gap: var(--size-4-2); -webkit-user-select: text; user-select: text; }
.pd-tline { display: grid; grid-template-columns: auto 1fr; gap: var(--size-2-1) var(--size-4-2); }
.pd-tline-time { font-variant-numeric: tabular-nums; color: var(--text-muted); font-size: var(--font-ui-smaller); }
.pd-tline-who { font-weight: var(--font-semibold); font-size: var(--font-ui-smaller); }
.pd-tline-text { grid-column: 1 / -1; overflow-wrap: anywhere; }

/* Einstellungen, Zeile „Modelle für die Transkription“: bricht der Bereit-Text um, bleibt er linksbündig neben dem Symbol. */
.pd-models-ready .okit-status-label { text-align: left; }
`;
