#!/usr/bin/env node
// Erzeugt styles.css aus den vendorten CSS-Konstanten: die Regeln der App und die der Kit-Bausteine, die sie zeichnet, in fester Reihenfolge (die Panel-Regeln schärfen die Bausteine davor nach). Das Kit injiziert kein CSS.
// Aufruf: `npm run styles` (nach jedem Neu-Vendoring); `tests/wiring.test.ts` vergleicht styles.css damit. Die Konstanten sind reine Literale (Kit-Wächter), deshalb genügt der Text zwischen den Backticks.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const APP = "src/vendor/kit-app/protocol-droid/styles.ts";
const SOURCES = [
  [APP, "PROTOCOL_DROID_CSS"],
  ["src/vendor/kit-obsidian/hub.ts", "HUB_CSS"],
  ["src/vendor/kit-obsidian/stream-area.ts", "STREAM_AREA_CSS"],
  ["src/vendor/kit-obsidian/copy-button.ts", "COPY_BUTTON_CSS"],
  [APP, "PROTOCOL_DROID_PANEL_CSS"],
  ["src/vendor/kit-obsidian/status-indicator.ts", "STATUS_INDICATOR_CSS"],
  ["src/vendor/kit-obsidian/settings-overview.ts", "SETTINGS_OVERVIEW_CSS"],
  ["src/vendor/kit-obsidian/model-row.ts", "MODEL_ROW_CSS"],
  ["src/vendor/kit-obsidian/setting-body-host.ts", "SETTING_BODY_HOST_CSS"],
];

export function buildStyles() {
  const blocks = SOURCES.map(([file, name]) => {
    const m = new RegExp(`export const ${name}(?::\\s*string)? = \`([^\`]*)\``).exec(readFileSync(join(ROOT, file), "utf8"));
    if (!m) throw new Error(`${name} fehlt in ${file}`);
    return `/* ── ${name} (${file}) ── */\n${m[1].trim()}`;
  });
  return `/* Erzeugt von scripts/build-styles.mjs aus den vendorten CSS-Konstanten — nicht hier ändern, die Quelle liegt in obsidian-kit. Nur Theme-Variablen (UI-STANDARD §3). */\n\n${blocks.join("\n\n")}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) writeFileSync(join(ROOT, "styles.css"), buildStyles());
