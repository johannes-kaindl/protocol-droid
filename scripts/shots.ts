/**
 * Aufnahme-Treiber für die README-Bilder — fährt den Vertrag aus `docs/images/README.md` gegen eine LAUFENDE Zweitinstanz mit künstlichem Mikrofon.
 * Die Besprechungen der Bilder entstehen zur Laufzeit mit Node-`fs` im Vault (generisch und englisch); die Transkripte sind von Hand gebaute `transkript.json`,
 * keine Modellausgabe, die Bilder zeigen die Oberfläche (Vertrag).
 *
 * ## Aufruf (Zweitinstanz mit eigenem Profil und Port, NIE die reguläre; `--port` ist Pflicht)
 *
 *   npm run build && npm run shots -- --setup          # Staging-Vault aus fixtures/vault bauen (derselbe wie im GUI-Smoke)
 *   export UD=/tmp/obs-test-protocol-droid-shots PORT=9396
 *   mkdir -p "$UD" && cp ~/Library/Application\ Support/obsidian/obsidian-*.asar "$UD"/
 *   node -e 'require("fs").writeFileSync(process.env.UD+"/obsidian.json",JSON.stringify({vaults:{"protocol-droid":{path:process.env.STAGING_VAULTS_DIR+"/protocol-droid",ts:Date.now(),open:true}},language:"en"}))'
 *   python3 ~/.claude/hooks/obsidian-cdp-lock.py acquire --label protocol-droid --intent "README-Bilder" --exclusive focus --port $PORT --ttl 900 --warten 540 \
 *     && { /Applications/Obsidian.app/Contents/MacOS/Obsidian --user-data-dir="$UD" --remote-debugging-port=$PORT --lang=en-US \
 *          --use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=$PWD/fixtures/smoke/signal.wav \
 *          --disable-features=AudioServiceSandbox & } && npm run shots -- --port $PORT
 *   python3 ~/.claude/hooks/obsidian-cdp-lock.py release --port $PORT; pkill -f "user-data-dir=$UD"
 *
 * Das künstliche Mikrofon ist `fixtures/smoke/signal.wav` (`npm run fixture:smoke` erzeugt sie); ohne sie zeigt der Hero eine Aufnahme ohne Signal.
 * Ein Lauf nimmt alle Bilder auf; `--only <datei>` nimmt eines (nach frischem Start). `npm run shots` baut und deployt nicht: das Setup kopiert das gebaute `main.js`.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cwd } from "node:process";

import { parseArgs, runDriver } from "../../tools/obsidian-cdp/bilanz.js";
import { Cdp, attachTo, bereiteInstanzVor, clearNotices, pollUntil, requireUntil, requireVisible, schliesseEinstellungen } from "../../tools/obsidian-cdp/cdp.js";
import { boxOf, capture, setWindowSize, withMetrics, writeShot, type Rect } from "../../tools/obsidian-cdp/shot.js";
import { buildVault, requireEigenerBuild, stagingVaultDir } from "../../tools/obsidian-cdp/vault.js";

const REPO_NAME = "protocol-droid";
const PLUGIN_ID = "protocol-droid";
const REPO_ROOT = cwd();
const FIXTURE_DIR = join(REPO_ROOT, "fixtures/vault");
const OUT_DIR = join(REPO_ROOT, "docs/images");
const ROOT_FOLDER = "Protocol Droid";
const CAPTURE_WIDTH = 1200;
const THUMB_WIDTH = 380;
const FENSTER_B = 1200;
const FENSTER_H = 900;
const HERO_H = 580;
const PANEL_B = 600;

const q = (s: unknown): string => JSON.stringify(s);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const P = `app.plugins.plugins[${q(PLUGIN_ID)}]`;

// ── Schau-Daten: generisch und englisch ────────────────────────────────────────────────────────────────────────────────────────────────

interface Besprechung { datum: string; start: string; titel: string; minuten: number; quelle: "recording" | "import"; transkribiert: boolean }
const BESPRECHUNGEN: Besprechung[] = [
  { datum: "2026-11-10", start: "14:00", titel: "Weekly sync", minuten: 42, quelle: "recording", transkribiert: true },
  { datum: "2026-11-10", start: "10:30", titel: "Design review", minuten: 58, quelle: "recording", transkribiert: false },
  { datum: "2026-11-07", start: "09:00", titel: "Planning workshop", minuten: 74, quelle: "import", transkribiert: false },
];
/** Der Dialog des Transkripts von „Weekly sync“: zwei Personen, kurze Sätze. */
const DIALOG: [number, 1 | 2, string][] = [
  [4, 1, "Let's start with the release date. Where do we stand?"],
  [11, 2, "The last blocker is the export dialog, I expect it to be done on Thursday."],
  [19, 1, "Good. Then we freeze the build on Friday and test over the weekend."],
  [27, 2, "I would add the migration check to the test plan, it caught two problems last time."],
  [36, 1, "Agreed. Can you write it down in the planning note?"],
  [42, 2, "Yes, I will add it after the meeting and link it from the release note."],
  [51, 1, "Next point: the customer call on Monday. Who joins?"],
  [58, 2, "I can join, and I will bring the notes from the last session."],
];

const ordnerName = (b: Besprechung): string => `${b.datum} ${b.start.replace(":", "")} ${b.titel}`;

function transkript(b: Besprechung): string {
  const segmente = DIALOG.map(([start, wer, text], i) => ({ id: `s-${String(i + 1).padStart(4, "0")}`, start, end: start + 6, speaker: `person-${wer}`, text }));
  return JSON.stringify({
    schema: "protocol-droid/transcript", version: 1, meeting: ordnerName(b), createdAt: `${b.datum}T${b.start}:00.000Z`, pluginVersion: "0.2.0", source: b.quelle, language: "en",
    audio: [{ file: "aufnahme.m4a", offsetSec: 0, durationSec: b.minuten * 60, wallStart: null }],
    engine: { kind: "renderer", asr: { model: "whisper-base", revision: "", device: "wasm" }, diarization: { segmentation: "pyannote-segmentation-3.0", embedding: "wespeaker-voxceleb-resnet34-LM", stepSec: 2.5, clustering: {} }, vad: null, timingsMs: {} },
    speakers: [{ id: "person-1", firstStart: 4, speechSec: 120 }, { id: "person-2", firstStart: 11, speechSec: 130 }],
    segments: segmente, events: [], quality: [],
  }, null, 2);
}

function schreibeBesprechungen(vaultDir: string): void {
  const w = (rel: string, text: string): void => { const f = join(vaultDir, rel); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };
  rmSync(join(vaultDir, ROOT_FOLDER), { recursive: true, force: true });
  for (const b of BESPRECHUNGEN) {
    const dir = `${ROOT_FOLDER}/${ordnerName(b)}`;
    const fm = [
      "---", "type: meeting", `date: ${b.datum}`, `start: "${b.start}"`, `duration_min: ${b.minuten}`, `source: ${b.quelle}`,
      "audio:", '  - "[[aufnahme.m4a]]"', ...(b.transkribiert ? ['transcript: "[[transkript.json]]"', "pd_stage: transcribed"] : []), "---", "",
    ].join("\n");
    w(`${dir}/${ordnerName(b)}.md`, `${fm}# ${b.titel}\n\nNotes of the meeting.\n`);
    if (b.transkribiert) w(`${dir}/transkript.json`, transkript(b));
  }
  rmSync(join(vaultDir, "Willkommen.md"), { force: true });
  w("Project notes.md", "# Project notes\n\nShip the export dialog this week.\n\n- Freeze the build on Friday\n- Add the migration check to the test plan\n- Link the meeting notes from the release note\n");
}

// ── Hilfen ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function setup(): void {
  const vaultDir = stagingVaultDir(REPO_NAME);
  const log = buildVault({ repoRoot: REPO_ROOT, vaultDir, fixtureDir: FIXTURE_DIR, pluginId: PLUGIN_ID });
  console.log(`Staging-Vault gebaut: ${vaultDir}`);
  for (const l of log) console.log(`  · ${l}`);
  console.log("\nZweitinstanz starten (Rezept im Dateikopf), dann:\n  npm run shots -- --port <Port>");
}

/** Hub-Ansicht rechts öffnen, Seitenleiste auf `PANEL_B` Breite, Tab wählen; liefert die gemessene Breite der Ansicht (CSS-Pixel). */
async function oeffnePanel(cdp: Cdp, tab: "recording" | "meetings"): Promise<number> {
  await cdp.evaluate(`await app.commands.executeCommandById(${q(`${PLUGIN_ID}:open`)}); return true;`);
  await requireUntil(cdp, `document.querySelector(".pd-panel")`, "Das Panel von Protocol Droid öffnete nicht", 10000, 250);
  // Die Breite hält nicht beim ersten Setzen (die Seitenleiste legt sich beim Aufklappen und bei einer Änderung der Fenstermaße neu): jede Runde setzt sie erneut, bis zwei Messungen hintereinander gleich und breit genug sind.
  const breit = await pollUntil(cdp, `
    const s = app.workspace.rightSplit; s.expand();
    const blatt = app.workspace.getLeavesOfType("protocol-droid-view")[0]; if (blatt) app.workspace.revealLeaf(blatt);
    s.size = ${PANEL_B};
    const el = document.querySelector(".mod-right-split"); if (el) el.style.width = "${PANEL_B}px";
    if (app.workspace.onResize) app.workspace.onResize();
    const l = document.querySelector('.workspace-leaf-content[data-type="protocol-droid-view"]'); if (!l) return null;
    const w = Math.round(l.getBoundingClientRect().width); const gleich = window.__pdBreite === w && w >= ${PANEL_B - 20}; window.__pdBreite = w; return gleich ? true : null;`, 10000, 400);
  if (!breit) throw new Error(`Die Seitenleiste ließ sich nicht auf ${PANEL_B} px stellen`);
  const ok = await pollUntil(cdp, `const t = document.querySelector('.okit-hub-tab[data-tab="${tab}"]'); if (!t) return null; t.click(); return t.getAttribute("aria-selected") === "true" ? true : null;`, 8000, 250);
  if (!ok) throw new Error(`Tab ${tab} ließ sich nicht wählen`);
  await sleep(600);
  const breite = await cdp.evaluate<number>(`return Math.round(document.querySelector('.workspace-leaf-content[data-type="protocol-droid-view"]').getBoundingClientRect().width);`);
  console.log(`      · Ansicht ${breite} px breit`);
  return breite;
}

/** Box der Hub-Ansicht (das Blatt rechts) bis zum Ende ihres Inhalts. */
async function panelBox(cdp: Cdp, hoeheMax: number): Promise<Rect | null> {
  const r = await cdp.evaluate<{ x: number; y: number; w: number; h: number; bottom: number } | null>(`
    const leaf = document.querySelector('.workspace-leaf-content[data-type="protocol-droid-view"]');
    if (!leaf) return null;
    const b = leaf.getBoundingClientRect();
    const kids = Array.from(leaf.querySelectorAll(".pd-panel *")).map((e) => e.getBoundingClientRect()).filter((k) => k.height > 0 && k.width > 0);
    return { x: b.left, y: b.top, w: b.width, h: b.height, bottom: kids.length ? Math.max(...kids.map((k) => k.bottom)) : b.bottom };
  `);
  if (!r) return null;
  const box = { x: r.x, y: r.y, width: r.w, height: Math.min(hoeheMax, Math.min(r.h, r.bottom - r.y + 24)) };
  console.log(`      · Box ${JSON.stringify(box)} (Blatt ${Math.round(r.h)} hoch, Inhalt bis ${Math.round(r.bottom - r.y)})`);
  return box;
}

interface Motiv { name: string; klasse: "hero" | "feature" | "detail"; imSettingsFenster?: boolean; run: (cdp: Cdp, vaultDir: string) => Promise<Rect | { png: Buffer } | null> }

const SHOTS: Motiv[] = [
  {
    name: "meetings.png", klasse: "feature",
    async run(cdp) {
      // Hohe Simulation: die Liste soll ganz im Blatt stehen, nicht im Rollbereich des echten Fensters abbrechen.
      return withMetrics(cdp, FENSTER_B, 1300, async () => {
        await cdp.evaluate(`app.workspace.leftSplit.collapse(); return true;`);
        await oeffnePanel(cdp, "meetings");
        await requireUntil(cdp, `document.querySelectorAll(".pd-meeting").length >= ${BESPRECHUNGEN.length}`, "Die Liste zeigt nicht alle Besprechungen", 10000, 250);
        await clearNotices(cdp);
        const box = await panelBox(cdp, 1300);
        return box === null ? null : { png: await capture(cdp, box, 2) };
      });
    },
  },
  {
    name: "transcript.png", klasse: "feature",
    async run(cdp) {
      return withMetrics(cdp, FENSTER_B, 1300, async () => {
        await cdp.evaluate(`app.workspace.leftSplit.collapse(); return true;`);
        await oeffnePanel(cdp, "meetings");
        const ok = await pollUntil(cdp, `const b = document.querySelector(".pd-read"); if (!b) return null; b.click(); return true;`, 8000, 250);
        if (!ok) return null;
        await requireUntil(cdp, `document.querySelectorAll(".pd-tline").length >= ${DIALOG.length}`, "Das Transkript zeigt nicht alle Zeilen", 8000, 250);
        await clearNotices(cdp);
        await sleep(400);
        const box = await boxOf(cdp, ".pd-transcript", 6);
        console.log(`      · Box ${JSON.stringify(box)}`);
        return box === null ? null : { png: await capture(cdp, box, 2) };
      });
    },
  },
  {
    name: "settings.png", klasse: "detail", imSettingsFenster: true,
    async run(cdp) {
      const ok = await pollUntil(cdp, `return document.querySelector(".vertical-tab-content .setting-item") ? true : null;`, 8000, 200).catch(() => null);
      if (!ok) return null;
      const modelle = await pollUntil(cdp, `return Array.from(document.querySelectorAll(".setting-item-name")).some((e) => (e.textContent ?? "").includes("Models for transcription")) ? true : null;`, 10000, 250).catch(() => null);
      if (!modelle) return null;
      return withMetrics(cdp, 900, 2400, async () => {
        await sleep(1200);
        const r = await cdp.evaluate<{ x: number; y: number; right: number; bottom: number } | null>(`
          const root = document.querySelector(".vertical-tab-content");
          if (!root) return null;
          const bs = Array.from(root.querySelectorAll(".setting-group, .setting-item, .setting-item-heading")).map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0 && b.height > 0);
          if (!bs.length) return null;
          return { x: Math.min(...bs.map((b) => b.left)), y: Math.min(...bs.map((b) => b.top)), right: Math.max(...bs.map((b) => b.right)), bottom: Math.max(...bs.map((b) => b.bottom)) };
        `);
        if (!r) return null;
        return { png: await capture(cdp, { x: r.x - 24, y: r.y - 24, width: r.right - r.x + 48, height: r.bottom - r.y + 48 }, 2) };
      });
    },
  },
  {
    // Zuletzt: die Aufnahme legt einen Ordner an, den der Lauf danach wieder entfernt.
    name: "hero.png", klasse: "hero",
    async run(cdp) {
      // Niedriges Fenster: unter dem Inhalt soll kein toter Raum stehen (Bild-Standard `whitespace_pct`), und H/B der Klasse hero ist höchstens 1,0.
      await setWindowSize(cdp, FENSTER_B, HERO_H);
      await cdp.evaluate(`
        const f = app.vault.getFileByPath("Project notes.md");
        await app.workspace.getLeaf(false).openFile(f);
        app.vault.setConfig("showInlineTitle", false);
        app.workspace.leftSplit.expand();
        const ex = app.workspace.getLeavesOfType("file-explorer")[0]; if (ex) app.workspace.revealLeaf(ex);
        return true;
      `);
      await oeffnePanel(cdp, "recording");
      // Titel und Ankündigung wie ein Nutzer eingeben (Eingabefeld und Häkchen), nicht über den Entwurf der Sitzung: das Panel liest den Entwurf nicht zurück.
      await cdp.evaluate(`
        const i = document.querySelector(".pd-title"); i.value = "Weekly sync"; i.dispatchEvent(new Event("input", { bubbles: true }));
        const c = document.querySelector(".pd-announced input[type=checkbox]"); if (c && !c.checked) c.click();
        return true;`);
      await cdp.evaluate(`await app.commands.executeCommandById(${q(`${PLUGIN_ID}:toggle-recording`)}); return true;`);
      const laeuft = await pollUntil(cdp, `return document.querySelector(".pd-status-text")?.textContent === "Recording" ? true : null;`, 20000, 250);
      if (!laeuft) return null;
      // Warten, bis das Urteil da ist („No issues detected.“); das künstliche Mikrofon wechselt Bursts und Pausen, ein „No signal“ in der Pause ist kein Urteil.
      const lese = (): Promise<string> => cdp.evaluate<string>(`return JSON.stringify({ status: document.querySelector(".pd-status-text")?.textContent, zeit: document.querySelector(".pd-time")?.textContent, pegel: document.querySelector(".pd-level-text")?.textContent, hints: Array.from(document.querySelectorAll(".pd-hint, .pd-hint-none")).map((e) => e.textContent), fehler: document.querySelector(".pd-error:not(.pd-hidden)")?.textContent ?? "" });`);
      const frisch = await pollUntil(cdp, `
        const ok = Boolean(document.querySelector(".pd-hint-none"));
        const m = /(-?\\d+)\\s*dBFS/.exec(document.querySelector(".pd-level-text")?.textContent ?? "");
        return ok && m && Number(m[1]) > -30 ? true : null;`, 40000, 200).catch(() => null);
      if (!frisch) {
        console.log(`      · kein Urteil mit lautem Pegel nach 40 s: ${await lese()}`);
        const urteil = await pollUntil(cdp, `return document.querySelector(".pd-hint-none") ? true : null;`, 20000, 200).catch(() => null);
        console.log(`      · ${urteil ? "Urteil ohne lauten Pegel" : "kein Urteil"}: ${await lese()}`);
      }
      await clearNotices(cdp);
      const box = await cdp.evaluate<Rect | null>(`const b = document.querySelector(".horizontal-main-container")?.getBoundingClientRect(); return b ? { x: b.left, y: b.top, width: b.width, height: b.height } : null;`);
      if (!box) { await stoppeUndRaeume(cdp); return null; }
      const png = await capture(cdp, box, 2);
      await stoppeUndRaeume(cdp);
      return { png };
    },
  },
];

/** Beendet die Aufnahme und löscht den Ordner, den sie angelegt hat (er gehört nicht zu den Schau-Daten). */
async function stoppeUndRaeume(cdp: Cdp): Promise<void> {
  const ordner = await cdp.evaluate<string | null>(`let f = null; const off = ${P}.session.subscribe((v) => { f = v.folder; }); off(); return f;`);
  await cdp.evaluate(`const s = ${P}.session; if (["recording","paused","interrupted"].includes(s.state())) await s.stop(); return true;`);
  await requireUntil(cdp, `["done","idle","failed"].includes(${P}.session.state())`, "Die Aufnahme ließ sich nicht beenden", 30000, 250).catch((e: unknown) => { console.log(`      ⚠ ${String(e)}`); });
  if (ordner) await cdp.evaluate(`try { await app.vault.adapter.rmdir(${q(ordner)}, true); } catch {} return true;`);
}

async function settingsVerbinden(cdp: Cdp, port: number): Promise<{ ziel: Cdp; eigenes: boolean }> {
  await cdp.evaluate(`app.setting.open(); await new Promise((r) => setTimeout(r, 500)); app.setting.openTabById(${q(PLUGIN_ID)}); await new Promise((r) => setTimeout(r, 1000)); return true;`);
  if (await cdp.evaluate<boolean>(`return Boolean(document.querySelector(".modal.mod-settings"));`)) return { ziel: cdp, eigenes: false };
  const win = await attachTo("settings", port, REPO_NAME);
  if (!win) throw new Error("Einstellungen weder als Modal noch als eigenes Fenster gefunden.");
  return { ziel: win, eigenes: true };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.has("setup")) { setup(); return; }
  if (args.has("list")) { for (const s of SHOTS) console.log(`${s.name}  (${s.klasse})`); return; }
  const portArg = args.value("port");
  if (!portArg || !Number.isInteger(Number(portArg))) throw new Error("--port <Port> ist Pflicht (Zweitinstanz) — kein Standardport.");
  const port = Number(portArg);
  if (port === 9222) throw new Error("Port 9222 ist die reguläre Instanz — nie anfassen. Zweitinstanz verwenden.");
  const nur = args.value("only");
  mkdirSync(OUT_DIR, { recursive: true });

  const cdp = await attachTo("workspace", port, REPO_NAME);
  if (!cdp) throw new Error(`Kein Obsidian-Hauptfenster auf Port ${port} für Vault „${REPO_NAME}“.`);
  let settingsCdp: Cdp | null = null;
  const fehlend: string[] = [];
  try {
    await requireVisible(cdp);
    const klar = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" });
    console.log(`  (${klar.hinweis})`);
    const info = await cdp.evaluate<{ basePath: string; configDir: string; lang: string }>(`return { basePath: app.vault.adapter.basePath, configDir: app.vault.configDir, lang: document.documentElement.lang };`);
    if (!info.lang.startsWith("en")) throw new Error(`Die Oberfläche steht auf "${info.lang}", die Bilder müssen englisch sein (README.md ist die kanonische Fassung).`);
    requireEigenerBuild(join(info.basePath, info.configDir, "plugins", PLUGIN_ID, "main.js"), join(REPO_ROOT, "main.js"), (m) => console.log(`  ⚠ ${m}`));
    await setWindowSize(cdp, FENSTER_B, FENSTER_H);

    // Ausgangslage: Schau-Besprechungen neu schreiben, Plugin neu laden (frische Einstellungen = Auslieferungszustand).
    await cdp.evaluate(`try { await app.plugins.disablePlugin(${q(PLUGIN_ID)}); } catch {} return true;`);
    rmSync(join(info.basePath, info.configDir, "plugins", PLUGIN_ID, "data.json"), { force: true });
    schreibeBesprechungen(info.basePath);
    await sleep(2000);
    await cdp.evaluate(`await app.plugins.enablePlugin(${q(PLUGIN_ID)}); return true;`);
    if (!(await cdp.evaluate<boolean>(`return Boolean(${P});`))) throw new Error("Plugin nicht geladen (Restricted Mode?) — ohne Plugin zeigte jedes Bild eine Oberfläche ohne Protocol Droid.");
    await sleep(1500);

    const geplant = SHOTS.filter((s) => !nur || s.name === nur || s.name === `${nur}.png`);
    if (!geplant.length) throw new Error(`Kein Motiv namens "${nur}". --list zeigt den Vertrag.`);
    for (const shot of geplant) {
      console.log(`  ${shot.name} …`);
      let ziel = cdp;
      if (shot.imSettingsFenster) {
        if (!settingsCdp) {
          const s = await settingsVerbinden(cdp, port);
          settingsCdp = s.ziel;
          console.log(`      · Einstellungen ${s.eigenes ? "als eigenes Fenster" : "als Modal im Hauptfenster"}`);
        }
        ziel = settingsCdp;
        await ziel.send("Page.bringToFront");
      }
      const box = await shot.run(ziel, info.basePath);
      if (!box) { console.log("      ✗ Zustand kam nicht zustande — kein Bild geschrieben"); fehlend.push(shot.name); continue; }
      const png = "png" in box ? box.png : await capture(ziel, box, 2);
      const hinweis = await writeShot(ziel, shot.name, png, { outDir: OUT_DIR, captureWidth: CAPTURE_WIDTH, thumbWidth: THUMB_WIDTH, thumb: shot.klasse === "detail" });
      console.log(`      ✓ ${hinweis}`);
    }
  } finally {
    if (settingsCdp && settingsCdp !== cdp) settingsCdp.close();
    try { await schliesseEinstellungen(cdp); } catch { /* schon zu */ }
    cdp.close();
  }
  if (fehlend.length) { console.log(`\n${fehlend.length} Motiv(e) ohne Bild: ${fehlend.join(", ")}`); process.exit(1); }
  console.log("\nJedes Bild jetzt SELBST ansehen: Zuschnitt, Lesbarkeit, nichts Privates, Auslieferungszustand statt vom Treiber gesetzter Werte.");
  if (!existsSync(OUT_DIR)) process.exit(1);
}

runDriver(main);
