/**
 * Synthetischer Stundentest — Läufer für den Datei-Import (Messrahmen Welle 38, `docs/internal/messrahmen.md`). Fährt gegen eine LAUFENDE Zweitinstanz
 * (eigenes Profil, eigener Port), nie gegen 9222. Lädt Modelle in die Zweitinstanz (Spracherkennung und Sprechertrennung im Renderer): nur in der Modell-Runde,
 * mit Netzteil (der Lauf bricht ohne ab).
 *
 * Ablauf: Audiodatei nach `Stundentest/` im Staging-Vault kopieren; Modelle über den Nutzerweg laden (`models.download`, wie „Fehlendes laden“) vom lokalen
 * Asset-Server; Befehl „Import aus dem Vault“, Datei im Auswahldialog wählen; „Automatisch transkribieren“ startet Stufe 1 (sonst startet der Läufer sie
 * wie der Befehl „Transkribieren“); warten, bis `transkript.json` im Besprechungsordner liegt; Wanduhr messen; Transkript nach `--aus` kopieren und mit
 * `bewertung.ts` gegen die Wahrheit rechnen (Kontrollproben zuerst). Ergebnis: `import-<modell>.json`, `import-<modell>.md`, `transkript.json`.
 *
 *   export REPO=protocol-droid-w38 VAULT=protocol-droid PORT=<port> RUNNER=stundentest:import LAUF_FRIST=7200 \
 *     SMOKE_ARGS="--audio <ST1.wav> --wahrheit <ST1.truth.json> --aus <ordner> --modell asr-large-v3-turbo" \
 *     && python3 ~/.claude/hooks/obsidian-cdp-lock.py acquire --label protocol-droid --intent "Stundentest Import" --exclusive all --port <port> --ttl 7800 --warten 540 \
 *     && ../../tools/obsidian-cdp/messlauf.sh
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { cwd } from "node:process";

import { createBilanz, parseArgs, runDriver } from "../../../../tools/obsidian-cdp/bilanz.js";
import { type Cdp, attachTo, bereiteInstanzVor, requireVisible } from "../../../../tools/obsidian-cdp/cdp.js";
import { requireEigenerBuild } from "../../../../tools/obsidian-cdp/vault.js";
import { ASR_MODELS } from "../../src/vendor/kit-app/protocol-droid/core/engine-manifest.js";
import { parseTranscript } from "../../src/vendor/kit-app/protocol-droid/core/transcript.js";
import { starteServer } from "../asset-server.js";
import { SCHWELLEN_VORGABE, bewerte, hypotheseAusTranskript, kontrollproben, pruefe, tabelle, type Wahrheit } from "./bewertung.js";

const PLUGIN_ID = "protocol-droid";
const REPO_NAME = "protocol-droid";
const P = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
const q = (s: unknown): string => JSON.stringify(s);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const sh = (cmd: string, args: string[]): string => execFileSync(cmd, args, { encoding: "utf8" }).trim();

async function poll<T>(cdp: Cdp, body: string, fristMs: number, takt = 1000): Promise<T | null> {
  const ende = Date.now() + fristMs;
  while (Date.now() < ende) {
    const v = await cdp.evaluate<T | null>(body);
    if (v !== null && v !== undefined && v !== false) return v;
    await sleep(takt);
  }
  return null;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const port = Number(args.value("port"));
  if (!Number.isInteger(port) || port === 9222) throw new Error("--port <Port der Zweitinstanz> ist Pflicht; 9222 ist die reguläre Instanz.");
  const audio = resolve(args.value("audio") ?? "");
  const wahrheitPfad = resolve(args.value("wahrheit") ?? "");
  const aus = resolve(args.value("aus") ?? "");
  const modell = args.value("modell") ?? "asr-large-v3-turbo";
  if (!args.value("audio") || !args.value("wahrheit") || !args.value("aus")) throw new Error("--audio, --wahrheit und --aus sind Pflicht.");
  if (!ASR_MODELS.some((m) => m.id === modell)) throw new Error(`--modell ${modell} unbekannt (bekannt: ${ASR_MODELS.map((m) => m.id).join(", ")}).`);
  mkdirSync(aus, { recursive: true });
  const wahrheit = JSON.parse(readFileSync(wahrheitPfad, "utf8")) as Wahrheit;
  const kontrolle = kontrollproben(wahrheit);
  if (!kontrolle.ok) throw new Error(`Kontrollproben des Bewerters an ${wahrheitPfad} nicht bestanden: ${q(kontrolle)}`);

  const pmset = sh("pmset", ["-g", "batt"]);
  if (!/AC Power/.test(pmset)) throw new Error("Kein Netzteil (pmset): der Lauf lädt Modelle und wäre ungültig.");

  const bilanz = createBilanz({ punkte: ["plugin-geladen", "modelle-bereit", "import-angelegt", "transkript-da", "bewertung"] as const });
  const server = await starteServer();
  const cdp0 = await attachTo("workspace", port, REPO_NAME);
  if (!cdp0) throw new Error(`Kein Obsidian-Hauptfenster auf Port ${port} für Vault „${REPO_NAME}“.`);
  const cdp: Cdp = cdp0;
  try {
    await requireVisible(cdp, { vordergrund: "nie" });
    const klar = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" });
    const info = await cdp.evaluate<{ basePath: string; configDir: string; version: string }>(`return { basePath: app.vault.adapter.basePath, configDir: app.vault.configDir, version: navigator.userAgent };`);
    requireEigenerBuild(join(info.basePath, info.configDir, "plugins", PLUGIN_ID, "main.js"), join(cwd(), "main.js"), () => undefined);
    bilanz.record("plugin-geladen", await cdp.evaluate<boolean>(`return Boolean(${P}) && Boolean(${P}.models);`), klar.hinweis);

    const name = basename(audio);
    mkdirSync(join(info.basePath, "Stundentest"), { recursive: true });
    copyFileSync(audio, join(info.basePath, "Stundentest", name));
    const sets = ["runtime", "diarization", "vad", modell];
    const tLaden = Date.now();
    await cdp.evaluate(`const p = ${P}; p.settings.assetBaseUrl = ${q(`${server.base}/assets`)}; p.settings.autoTranscribe = true; p.settings.meetingLanguage = "de"; p.settings.asrModel = ${q(modell)};
      await p.saveSettings?.(); p.rebuildEngine(); window.__pdSt = { laden: "läuft" }; p.models.download(${q(sets)}).then(() => { window.__pdSt.laden = "fertig"; }, (e) => { window.__pdSt.laden = "fehler: " + String(e && e.message || e); }); return true;`);
    const geladen = await poll<string>(cdp, `const s = window.__pdSt.laden; return s === "läuft" ? null : s;`, 30 * 60_000, 2000);
    const status = await cdp.evaluate<string[]>(`const e = ${P}.engine; const o = []; for (const id of ${q(sets)}) o.push(id + ":" + await e.status(id)); return o;`);
    const bereit = geladen === "fertig" && status.every((s) => s.endsWith(":complete"));
    bilanz.record("modelle-bereit", bereit, `${geladen ?? "Frist"} in ${Math.round((Date.now() - tLaden) / 1000)} s · ${status.join(", ")}`);
    if (!bereit) throw new Error(`Modelle nicht bereit: ${geladen ?? "Frist"} · ${status.join(", ")}`);

    // Nutzerweg: Befehl „Import aus dem Vault“, Datei im Auswahldialog wählen.
    const vorher = await cdp.evaluate<string | null>(`return app.workspace.getActiveFile()?.path ?? null;`);
    const start = Date.now();
    await cdp.evaluate(`app.commands.executeCommandById("${PLUGIN_ID}:import-vault"); return true;`);
    const gewaehlt = await poll<boolean>(cdp, `
      const input = document.querySelector(".prompt-input");
      if (!input) return null;
      if (input.value !== ${q(name)}) { input.value = ${q(name)}; input.dispatchEvent(new Event("input", { bubbles: true })); return null; }
      const item = [...document.querySelectorAll(".prompt-results .suggestion-item")].find((el) => (el.textContent ?? "").includes(${q(`Stundentest/${name}`)}));
      if (!item) return null; item.click(); return true;`, 15_000, 300);
    if (!gewaehlt) throw new Error(`Datei Stundentest/${name} im Auswahldialog nicht gefunden.`);
    const notiz = await poll<string>(cdp, `const f = app.workspace.getActiveFile(); if (!f || f.path === ${q(vorher)}) return null;
      return app.metadataCache.getFileCache(f)?.frontmatter?.type === "meeting" ? f.path : null;`, 10 * 60_000, 1000);
    const importMs = Date.now() - start;
    bilanz.record("import-angelegt", notiz !== null, notiz !== null ? `${notiz} nach ${Math.round(importMs / 1000)} s` : "keine Besprechungsnotiz geöffnet");
    if (notiz === null) throw new Error("Import legte keine Besprechungsnotiz an.");
    const ordner = notiz.slice(0, notiz.lastIndexOf("/"));

    // „Automatisch transkribieren“ greift sonst still nicht (k1); dann wie der Befehl starten.
    await sleep(15_000);
    const laeuft = await cdp.evaluate<boolean>(`return ${P}.jobs.start(${q(notiz)}) === false;`);
    const pfad = `${ordner}/transkript.json`;
    const da = await poll<boolean>(cdp, `return (await app.vault.adapter.exists(${q(pfad)})) ? true : null;`, 3 * 3600_000, 5000);
    const wallMs = Date.now() - start;
    bilanz.record("transkript-da", da === true, da ? `${pfad} nach ${(wallMs / 60000).toFixed(1)} min (Automatik ${laeuft ? "lief schon" : "vom Läufer gestartet"})` : "Frist 3 h");
    if (!da) throw new Error(`Kein ${pfad} nach drei Stunden.`);

    const text = await cdp.evaluate<string>(`return await app.vault.adapter.read(${q(pfad)});`);
    writeFileSync(join(aus, "transkript.json"), text);
    const t = parseTranscript(text);
    if (t === null) throw new Error("transkript.json hat nicht das Schema des Plugins.");
    const b = bewerte(wahrheit, hypotheseAusTranskript(t));
    const p = pruefe(b, SCHWELLEN_VORGABE);
    const md = tabelle([{ name: `import-${modell}`, bewertung: b, pruefung: p }]);
    const audioSec = t.audio.reduce((s, x) => s + x.durationSec, 0);
    const ergebnis = {
      lauf: `import-${modell}`, gemessenUm: new Date().toISOString(), plugin: sh("git", ["rev-parse", "--short", "HEAD"]), obsidian: /Obsidian\/[\d.]+/.exec(info.version)?.[0] ?? info.version,
      modell, audio: name, audioSec, importMs, wallMs, echtzeitfaktor: audioSec > 0 ? wallMs / 1000 / audioSec : null, engineTimingsMs: t.engine.timingsMs, sprecherErkannt: t.speakers.length,
      bewertung: b, pruefung: p, kontrolle, pmset: pmset.split("\n").slice(0, 2).join(" | "),
    };
    writeFileSync(join(aus, `import-${modell}.json`), JSON.stringify(ergebnis, null, 1));
    writeFileSync(join(aus, `import-${modell}.md`), `${md}\n`);
    console.log(`\n${md}\n\nWanduhr ${(wallMs / 60000).toFixed(1)} min für ${(audioSec / 60).toFixed(1)} min Audio, ${t.speakers.length} Sprecher erkannt; JSON unter ${aus}`);
    bilanz.record("bewertung", true, `${p.bestanden ? "bestanden" : "NICHT bestanden"}: ${p.gruende.join("; ")}`);
  } finally {
    try { await cdp.evaluate(`try { ${P}?.engine?.dispose(); } catch {} return true;`); } catch { /* Fenster weg */ }
    cdp.close();
    server.schliesse();
  }
  bilanz.abschluss();
}

runDriver(main);
