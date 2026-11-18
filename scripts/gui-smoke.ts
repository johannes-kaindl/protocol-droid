/**
 * GUI-Smoke — fährt die Aufnahme von Protocol Droid gegen ein LAUFENDES Obsidian mit künstlichem Mikrofon (CORE-TEST-02 b),
 * in einer Zweitinstanz mit eigenem Profil und Port (`--port` ist Pflicht, kein Standardport).
 *
 * Das Mikrofon ist eine Datei: Chromium liest `fixtures/smoke/signal.wav` (3 s Bursts, 6 s Stille, 3 s Bursts, in Schleife) statt eines
 * Geräts. Die Zweitinstanz muss dafür mit `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream
 * --use-file-for-fake-audio-capture=<abs>/fixtures/smoke/signal.wav --disable-features=AudioServiceSandbox` starten (`messlauf.sh`: Umgebung
 * `EXTRA_ARGS`). Gemessen 2026-11-02 (Obsidian 1.15.0, macOS): die ersten drei Schalter allein öffnen das Gerät („Fake Default Audio Input“), die Datei
 * kommt aber nicht an (Peak 0, Stille); erst `--disable-features=AudioServiceSandbox` lässt den Audio-Dienst sie lesen (Peak 0,74, 10 von 10 Punkten).
 * Eine Vorprobe im Renderer prüft das vor der Aufnahme; liefert das Gerät kein Signal, enden die abhängigen Punkte als `unmeasured` mit diesem Grund.
 *
 * Rezept (aus dem Plugin-Ordner, im Hintergrund, Lock davor). Die Umgebung gehört per `export` vor beide Kommandos: ein Präfix `VAR=… acquire … && messlauf.sh`
 * gilt nur für `acquire`, `messlauf.sh` liefe auf dem Standardport 9392 ohne Bilder und ohne künstliches Mikrofon (gemessen 2026-11-03, das Gerät hieß dann „MacBook Pro-Mikrofon“):
 *
 *   export REPO=protocol-droid PORT=9394 BILDER=<ordner> EXTRA_ARGS="--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=$PWD/fixtures/smoke/signal.wav --disable-features=AudioServiceSandbox"
 *   python3 ~/.claude/hooks/obsidian-cdp-lock.py acquire --label protocol-droid --intent "GUI-Smoke" --exclusive focus --port 9394 --ttl 900 --warten 540 \
 *     && ../tools/obsidian-cdp/messlauf.sh
 *
 * Flags: `--port` (Pflicht), `--setup` (Staging-Vault bauen), `--bilder <ordner>` (Screenshots).
 * Bilanz: `createBilanz` mit Soll-Liste `PUNKTE` als Nenner. Exit 1 bei Rot ODER „nichts gemessen“, Exit 2 bei Abbruch.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { cwd } from "node:process";

import { createBilanz, parseArgs, runDriver } from "../../tools/obsidian-cdp/bilanz.js";
import { Cdp, attachTo, bereiteInstanzVor, clearNotices, clickReal, ladePluginNeu, pollUntil, requireVisible, schliesseEinstellungen } from "../../tools/obsidian-cdp/cdp.js";
import { buildVault, requireEigenerBuild, stagingVaultDir } from "../../tools/obsidian-cdp/vault.js";
import { optOutPflicht } from "../../tools/obsidian-cdp/pflichtpunkte.js";
import { capture, setWindowSize } from "../../tools/obsidian-cdp/shot.js";
import { starteServer } from "./asset-server.js";
import { NetLog } from "./netlog.js";

const REPO_NAME = "protocol-droid";
const PLUGIN_ID = "protocol-droid";
const REPO_ROOT = cwd();
const ROOT_FOLDER = "Protocol Droid";

const PUNKTE = [
  "plugin-geladen",
  "aufnahme-startet",
  "pegel-bewegt-sich",
  "befund-silent-erscheint",
  "befund-silent-erlischt",
  "statusleiste-zeigt-zeit",
  "statusleiste-schalter",
  "journal-liegt-im-punktordner",
  "stop-schreibt-datei",
  "neuladen-mitten-in-aufnahme-bietet-wiederherstellung",
  "titel-bestimmt-ordnernamen",
  "stopp-knopf-sichtbar",
  "aufnahme-laeuft-ohne-stopp-weiter",
  "audio-ist-m4a",
  "audio-hat-dauer",
  "app-wechsel-bucht-unterbrechung",
  "aufnahme-ist-dekodierbar",
  "umbenennen-mitten-in-aufnahme",
  "frontmatter-uhrzeit-ist-text",
  "import-legt-besprechung-an",
  "stufe1-schreibt-transkript",
  "transkript-hat-zwei-sprecher",
  "asr-fortschritt-zaehlt",
  "notiz-zeigt-base-block",
  "hub-tab-besprechungen",
  "einstellungen-modellzeilen",
  "live-text-erscheint",
  "worker-ohne-netz",
  "pflicht-fokus-erhalt",
  "pflicht-erreichbarkeit",
  "screenshot-panel",
] as const;

/** Die neuen Punkte von Plan 2 (Import, Stufe 1, Hub-Tab, Modelle, Live-Text, Netz): hängen alle an `phaseBesprechungen`. */
const PUNKTE_BESPRECHUNGEN = [
  "import-legt-besprechung-an", "stufe1-schreibt-transkript", "transkript-hat-zwei-sprecher", "asr-fortschritt-zaehlt", "notiz-zeigt-base-block", "hub-tab-besprechungen",
  "einstellungen-modellzeilen", "live-text-erscheint", "worker-ohne-netz",
] as const;

const bilanz = createBilanz({ punkte: PUNKTE });
const { record, skipped } = bilanz;
const unmeasured = (name: (typeof PUNKTE)[number], grund: string): void => bilanz.unmeasured(name, grund);

const q = (s: unknown): string => JSON.stringify(s);
/** Die Audiodatei einer Besprechung; `aufnahme.json` (Protokoll der Aufnahme) liegt daneben und zählt nicht. */
const AUDIO_DATEI = /\/aufnahme\.(m4a|webm|wav|mp3|mp4|ogg|opus|flac|aac|caf)$/;
const P = `app.plugins.plugins[${q(PLUGIN_ID)}]`;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let bilderDir: string | null = null;
let typenAufnahme = "";

async function bild(cdp: Cdp, name: string): Promise<boolean> {
  if (!bilderDir) return false;
  const png = await capture(cdp);
  mkdirSync(bilderDir, { recursive: true });
  writeFileSync(join(bilderDir, `${name}.png`), png);
  console.log(`  · Bild ${name}.png (${png.length} Bytes)`);
  return png.length > 0;
}

/** Ein Befehl so, wie ihn die Palette ausführt. */
const befehl = (cdp: Cdp, id: string): Promise<boolean> =>
  cdp.evaluate<boolean>(`return app.commands.executeCommandById(${q(`${PLUGIN_ID}:${id}`)});`);

interface Ansicht { status: string; time: string; level: string; hints: string[]; error: string; bar: string; barHidden: boolean }

const lese = (cdp: Cdp): Promise<Ansicht> =>
  cdp.evaluate<Ansicht>(`
    const t = (s) => (document.querySelector(s)?.textContent ?? "").trim();
    const bar = document.querySelector(".pd-statusbar");
    return { status: t(".pd-status-text"), time: t(".pd-time"), level: t(".pd-level-text"),
      hints: Array.from(document.querySelectorAll(".pd-hint")).map((e) => e.textContent ?? ""),
      error: document.querySelector(".pd-error:not(.pd-hidden)")?.textContent ?? "",
      bar: bar ? (bar.querySelector(".pd-statusbar-text")?.textContent ?? "") : "", barHidden: bar ? (bar.classList.contains("is-hidden") || getComputedStyle(bar).display === "none") : true };
  `);

/** Der Ordner der laufenden bzw. letzten Aufnahme (die Sitzung meldet ihn beim Abonnieren sofort). */
const sitzungsOrdner = (cdp: Cdp): Promise<string | null> =>
  cdp.evaluate<string | null>(`let f = null; const off = ${P}.session.subscribe((v) => { f = v.folder; }); off(); return f;`);

const dateien = (cdp: Cdp, dir: string): Promise<{ files: string[]; folders: string[] } | null> =>
  cdp.evaluate(`try { return await app.vault.adapter.list(${q(dir)}); } catch { return null; }`);

/* ── Plan 2: Import, Stufe 1, Hub-Tab „Besprechungen“, Modellzeilen, Live-Text, Worker ohne Netz ─────────────────────────────── */

const CORPUS = process.env.PD_CORPUS_DIR ?? join(homedir(), ".cache/protocol-droid-corpus/v1");
/** Ausschnitt aus K1: 60 s ab Sekunde 315, beide Personen je rund 29 s (aus der Wahrheitsdatei). Das ist der Fall der kurzen Aufnahme: mit `minClusterSize` 12 fand die Sprechertrennung
 *  hier nur einen Sprecher (Smoke 2026-11-03 und Messreihe 2026-11-12, 4 von 4 Ausschnitten); seit `DEFAULT_DIARIZE.clustering.shortBelow` (6 unter 300 Einbettungen) trennt sie zwei (Punkt `transkript-hat-zwei-sprecher`). */
const K1_AB = 315;
const K1_LAENGE = 60;
/** Vorab geladen wird bewusst OHNE `vad`: die Sprachfindung kommt über den Nutzerweg („Fehlendes laden“ in den Einstellungen), Review P6 K1. */
const SMOKE_MODELLE = ["runtime", "diarization", "asr-base"] as const;

/** Quelle für den Import: Ausschnitt aus K1 (zwei Sprecher, Wahrheitsdatei daneben) oder, ohne Korpus, das künstliche Mikrofon (dann bleiben die Stufe-1-Punkte `unmeasured`). */
function legeQuelleAn(basePath: string): { rel: string; mitKorpus: boolean; grund: string } {
  const dir = join(basePath, "Quelle");
  mkdirSync(dir, { recursive: true });
  const k1 = join(CORPUS, "K1.wav");
  if (existsSync(k1)) {
    const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-ss", String(K1_AB), "-t", String(K1_LAENGE), "-i", k1, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", join(dir, "k1-ausschnitt.wav")], { encoding: "utf8" });
    if (r.status === 0) return { rel: "Quelle/k1-ausschnitt.wav", mitKorpus: true, grund: "" };
    copyFileSync(join(REPO_ROOT, "fixtures/smoke/signal.wav"), join(dir, "signal.wav"));
    return { rel: "Quelle/signal.wav", mitKorpus: false, grund: `ffmpeg schnitt K1 nicht zu: ${r.stderr.trim().slice(0, 160)}` };
  }
  copyFileSync(join(REPO_ROOT, "fixtures/smoke/signal.wav"), join(dir, "signal.wav"));
  return { rel: "Quelle/signal.wav", mitKorpus: false, grund: `Prüfkorpus fehlt (${CORPUS}); PD_CORPUS_DIR setzen` };
}

/** Wählt einen Tab des Hubs: wartet, bis die Leiste sichtbar ist (eine Notiz kann die Ansicht verdecken) und ihre Lage ruhig ist, räumt die Meldungen (`clearNotices` der Brücke), klickt echt und prüft
 *  `aria-selected`. Ein Versuch, kein Wiederholen: schlägt er fehl, ist der Punkt rot und der Bericht nennt, was am Klickpunkt lag.
 *  Ursache des früheren „ersten Klicks kommt nicht an“ (Welle 34, n=2 von 2 mit Fangzuhörer an allen Zielen): nach dem Import steht ein Obsidian-Toast („Automatic transcription did not start …“) über dem Tab
 *  der rechten Seitenleiste; `pointerdown` bis `click` kamen an `div.notice-message` an, nicht am Tab. Der zweite Klick traf, weil der Toast nach einer Sekunde weg war. Das war der Treiber, nicht das Produkt. */
async function waehleTab(cdp: Cdp, id: "recording" | "meetings"): Promise<{ ok: boolean; versuche: number; klick: boolean[]; getroffen: string[] }> {
  const sel = `.okit-hub-tab[data-tab="${id}"]`;
  const klick: boolean[] = [];
  const getroffen: string[] = [];
  await pollUntil(cdp, `const b = document.querySelector(${q(sel)}); return Boolean(b) && b.getBoundingClientRect().width > 0;`, 10000, 250);
  // Die Seitenleiste fährt beim Öffnen auf; ein Klick mitten in der Bewegung trifft daneben: warten, bis die Lage zweimal gleich ist.
  await pollUntil(cdp, `const r = document.querySelector(${q(sel)}).getBoundingClientRect(); const k = Math.round(r.left) + "," + Math.round(r.top); const gleich = window.__pdLage === k; window.__pdLage = k; return gleich;`, 5000, 300);
  // Ein Toast über dem Tab bekäme den Klick (Ursache siehe oben): die Meldungen werden mit dem Baustein der Brücke geräumt, bevor geklickt wird.
  await clearNotices(cdp);
  // Welche Ereignisse kommen an (Fangphase am Fenster, ALLE Ziele, nicht nur der Tab)? Unterscheidet „Klick kommt nirgends an“ von „kommt woanders an“ (etwas liegt darüber) und von „Handler ignoriert ihn“ (Produkt).
  await cdp.evaluate(`window.__pdEreignisse = [];
    if (!window.__pdZuhoerer) { window.__pdZuhoerer = true; for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) window.addEventListener(t, (e) => { const el = e.target; const k = el instanceof Element ? el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : "") : String(el); (window.__pdEreignisse ??= []).push(t + "@" + k + (e.isTrusted ? "" : "!synthetisch")); }, { capture: true }); }
    return true;`);
  klick.push(await clickReal(cdp, `document.querySelector(${q(sel)})`));
  const ok = (await pollUntil<boolean>(cdp, `return document.querySelector(${q(sel)})?.getAttribute("aria-selected") === "true";`, 3000, 250)) !== null;
  if (ok) return { ok, versuche: 1, klick, getroffen };
  getroffen.push(await cdp.evaluate<string>(`const e = document.querySelector(${q(sel)}); const r = e.getBoundingClientRect(); return "@" + Math.round(r.left) + "," + Math.round(r.top) + " sel=" + e.getAttribute("aria-selected") + " aktiv=" + (document.querySelector(".okit-hub-tab.is-active")?.getAttribute("data-tab") ?? "-") + " ereignisse=" + (window.__pdEreignisse ?? []).join(",") + " fokus=" + document.hasFocus() + " sichtbar=" + document.visibilityState + " aktiv=" + (document.activeElement?.tagName ?? "-") + " modale=" + document.querySelectorAll(".modal-container").length + " notices=" + document.querySelectorAll(".notice").length;`));
  return { ok: false, versuche: 1, klick, getroffen };
}

interface BesprechungsKontext { basePath: string; warnungen: string[] }

/** Text der Zeile „Modelle für die Transkription“ (Knopf und Status), für den Bericht. */
async function ui_text(ui: Cdp): Promise<string> {
  return ui.evaluate<string>(`const r = Array.from(document.querySelectorAll(".setting-item")).find((e) => (e.querySelector(".setting-item-name")?.textContent ?? "").includes("Models for transcription")); return r ? (r.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 160) : "Zeile fehlt";`);
}

async function phaseBesprechungen(cdp: Cdp, port: number, ctx: BesprechungsKontext): Promise<void> {
  const ausfall = (grund: string): void => { for (const n of PUNKTE_BESPRECHUNGEN) unmeasured(n, grund); };
  console.log("7 · Besprechungen (Import, Stufe 1, Hub, Modelle, Live-Text, Netz)");
  // Pflichtpunkte für Views mit Ausgabebereich (Skill gui-smoke-setup § 3a): hier nicht anwendbar, mit Grund.
  optOutPflicht(bilanz, "pflicht-fokus-erhalt", "Der Live-Bereich ist ein reiner Tail ohne Eingabefeld; das Titelfeld ist während der Aufnahme gesperrt (`titleInput.disabled = active`, recording-panel.ts), ein Neuzeichnen kann dort keinen Fokus nehmen.");
  optOutPflicht(bilanz, "pflicht-erreichbarkeit", "Die Bedienelemente (Stopp, Pause) stehen im Panel oberhalb des Live-Bereichs; der Bereich wächst nur nach unten und ist auf 10 em begrenzt (`max-height`, eigener Rollbereich), die Gegenprobe `wachsen` kann hier keines verdecken.");

  // Die Aufnahme aus Abschnitt 6 beenden: Stufe 1 startet nie während einer Aufnahme.
  await cdp.evaluate(`const s = ${P}.session; if (["recording","paused","interrupted"].includes(s.state())) await s.stop(); return true;`);
  const still = await pollUntil<boolean>(cdp, `return ["done","idle","failed"].includes(${P}.session.state());`, 30000, 250);
  if (still === null) { ausfall("Aufnahme aus Abschnitt 6 ließ sich nicht beenden"); return; }

  const quelle = legeQuelleAn(ctx.basePath);
  if (!quelle.mitKorpus) ctx.warnungen.push(quelle.grund);
  await pollUntil(cdp, `return app.vault.getAbstractFileByPath(${q(quelle.rel)}) !== null;`, 15000, 250);

  const server = await starteServer();
  const netlog = await NetLog.verbinde(port, REPO_NAME);
  try {
    // Modelle: aus dem lokalen Asset-Server statt vom Release (nur Messung und Smoke), asr-base trägt Stufe 1 und Live-Text.
    await cdp.evaluate(`
      const p = ${P};
      p.settings.assetBaseUrl = ${q(`${server.base}/assets`)}; p.settings.asrModel = "asr-base"; p.settings.liveModel = "asr-base"; p.settings.autoTranscribe = true; p.settings.liveText = false;
      await caches.delete("protocol-droid-engines");
      p.rebuildEngine(); await p.models.refresh();
      window.__pdDl = { fertig: false };
      p.models.download(${q(SMOKE_MODELLE)}).then(() => { window.__pdDl.fertig = true; }, (e) => { window.__pdDl.fertig = true; window.__pdDl.fehler = String(e && e.message || e); });
      return true;
    `);
    const geladen = await pollUntil<boolean>(cdp, `return window.__pdDl.fertig === true;`, 240000, 1000);
    await cdp.evaluate(`await ${P}.models.refresh(); await ${P}.refreshVadReady(); return true;`);
    const fehlt = await cdp.evaluate<string[]>(`return ${P}.models.missing(${q(SMOKE_MODELLE)});`);
    if (geladen === null || fehlt.length > 0) { ausfall(`Modelle ließen sich nicht laden (fehlen: ${q(fehlt)})`); return; }
    // Nutzerweg: die Zeile „Modelle für die Transkription“ bietet das Fehlende an (hier die Sprachfindung) und lädt es mit einem Klick (P6 K1: früher fehlte `vad` im Satz).
    await cdp.evaluate(`app.setting.open(); app.setting.openTabById(${q(PLUGIN_ID)}); return true;`);
    await sleep(1500);
    const imHauptK1 = await cdp.evaluate<boolean>(`return Boolean(document.querySelector(".modal.mod-settings"));`);
    const uiK1 = imHauptK1 ? cdp : await attachTo("settings", port, REPO_NAME);
    let einKlick = "Einstellungsfenster nicht erreichbar";
    if (uiK1) {
      const angeboten = await ui_text(uiK1);
      await clickReal(uiK1, `Array.from(document.querySelectorAll(".setting-item")).find((e) => (e.querySelector(".setting-item-name")?.textContent ?? "").includes("Models for transcription"))?.querySelector("button")`);
      const bereit = await pollUntil<boolean>(cdp, `return ${P}.models.missing(["vad"]).length === 0;`, 60000, 500);
      einKlick = `Zeile vorher ${q(angeboten)}, nach dem Klick vad ${bereit !== null ? "geladen" : "NICHT geladen"}`;
      if (uiK1 !== cdp) uiK1.close();
      await schliesseEinstellungen(cdp);
      await cdp.evaluate(`await ${P}.refreshVadReady(); return true;`);
      if (bereit === null || !/vad|speech detection|Download what is missing/i.test(angeboten)) { ausfall(`Ein-Klick-Weg lädt die Sprachfindung nicht: ${einKlick}`); return; }
    } else { ausfall(einKlick); return; }
    console.log(`  · Ein-Klick-Weg: ${einKlick}`);

    /* ── Import über den Befehl und das echte Auswahlfenster ────────────────────────────────────────────────── */
    const root = ROOT_FOLDER;
    const vorher = (await dateien(cdp, root))?.folders ?? [];
    await befehl(cdp, "import-vault");
    const modal = await pollUntil<boolean>(cdp, `return Boolean(document.querySelector(".prompt .prompt-input"));`, 10000, 250);
    if (modal === null) { ausfall("Auswahlfenster des Imports öffnete nicht"); return; }
    const stamm = quelle.rel.slice(quelle.rel.lastIndexOf("/") + 1);
    await cdp.evaluate(`const i = document.querySelector(".prompt .prompt-input"); i.value = ${q(stamm)}; i.dispatchEvent(new Event("input", { bubbles: true })); return true;`);
    const treffer = await pollUntil<boolean>(cdp, `return Array.from(document.querySelectorAll(".prompt .suggestion-item")).some((e) => (e.textContent ?? "").includes(${q(stamm)}));`, 10000, 250);
    if (treffer === null) { ausfall(`Importliste zeigt ${stamm} nicht`); return; }
    await clickReal(cdp, `Array.from(document.querySelectorAll(".prompt .suggestion-item")).find((e) => (e.textContent ?? "").includes(${q(stamm)}))`);

    const neu = await pollUntil<string>(cdp, `
      const l = await app.vault.adapter.list(${q(root)});
      const n = l.folders.filter((f) => !${q(vorher)}.includes(f));
      return n.length > 0 ? n[0] : null;`, 30000, 500);
    const ordner = neu;
    const inhalt = ordner ? await dateien(cdp, ordner) : null;
    const notePfad = inhalt?.files.find((f) => f.endsWith(".md")) ?? null;
    const audioDatei = inhalt?.files.find((f) => AUDIO_DATEI.test(f)) ?? null;
    const fm = (): Promise<Record<string, unknown> | null> => cdp.evaluate(`const f = app.vault.getFileByPath(${q(notePfad ?? "")}); return f ? (app.metadataCache.getFileCache(f)?.frontmatter ?? null) : null;`);
    const fm0 = notePfad ? await fm() : null;
    record("import-legt-besprechung-an", ordner !== null && notePfad !== null && audioDatei !== null && fm0?.["type"] === "meeting" && fm0?.["source"] === "import" && Array.isArray(fm0?.["audio"]),
      `Ordner ${q(ordner)}, Notiz ${q(notePfad)}, Audio ${q(audioDatei)}, Frontmatter type/source/audio: ${q(fm0?.["type"])}/${q(fm0?.["source"])}/${q(fm0?.["audio"])}`);
    {
      const imp = await cdp.evaluate<string>(`const f = app.vault.getFileByPath(${q(notePfad ?? "")}); const m = f ? app.metadataCache.getFileCache(f)?.frontmatter : null; const raw = f ? await app.vault.read(f) : ""; return "start " + typeof m?.start + " " + JSON.stringify(m?.start) + ", end " + typeof m?.end + " " + JSON.stringify(m?.end) + " | Rohtext " + (/\\nstart: .*/.exec(raw)?.[0] ?? "").trim() + " ; " + (/\\nend: .*/.exec(raw)?.[0] ?? "").trim();`);
      const text = (z: string): boolean => /^start string/.test(z) && /end string/.test(z);
      record("frontmatter-uhrzeit-ist-text", text(typenAufnahme) && text(imp), `Aufnahme: ${typenAufnahme}; Import: ${imp}`);
    }
    if (notePfad === null) { for (const n of PUNKTE_BESPRECHUNGEN) if (n !== "import-legt-besprechung-an") unmeasured(n, "Import legte keine Besprechung an"); return; }

    /* ── Stufe 1: läuft nach dem Import von selbst (autoTranscribe) ─────────────────────────────────────────── */
    let transkriptPfad: string | null = null;
    let sprecher = 0;
    if (!quelle.mitKorpus) {
      unmeasured("stufe1-schreibt-transkript", quelle.grund);
      unmeasured("transkript-hat-zwei-sprecher", quelle.grund);
      unmeasured("asr-fortschritt-zaehlt", quelle.grund);
    } else {
      // Fortschrittstexte der Stufe mitschreiben (Hinweis oben rechts und Job-Karte): die Spracherkennung zählt Fenster von 30 s, Text „… n/m“.
      await cdp.evaluate(`window.__pdTexte = []; window.__pdZeiger = window.setInterval(() => { for (const e of document.querySelectorAll(".notice, .pd-job-text")) { const x = (e.textContent ?? "").trim(); if (x && !window.__pdTexte.includes(x)) window.__pdTexte.push(x); } }, 200); return true;`);
      const fertig = await pollUntil<boolean>(cdp, `const f = app.vault.getFileByPath(${q(notePfad)}); return f && app.metadataCache.getFileCache(f)?.frontmatter?.pd_stage === "transcribed";`, 420000, 2000);
      const fm1 = await fm();
      const link = typeof fm1?.["transcript"] === "string" ? /\[\[(.+?)\]\]/.exec(fm1["transcript"])?.[1] ?? null : null;
      transkriptPfad = link;
      type TranskriptJson = { speakers?: unknown[]; segments?: { speaker: string | null; text: string }[] };
      let json: TranskriptJson | null = null;
      if (link) json = JSON.parse(await cdp.evaluate<string>(`return await app.vault.adapter.read(${q(link)});`)) as TranskriptJson;
      const text = (json?.segments ?? []).map((x) => x.text).join(" ").toLowerCase();
      const truth = JSON.parse(readFileSync(join(CORPUS, "K1.truth.json"), "utf8")) as { segments: { start: number; text: string }[] };
      const woerter = truth.segments.filter((x) => x.start >= K1_AB && x.start < K1_AB + K1_LAENGE).flatMap((x) => x.text.toLowerCase().replace(/[^\p{L}\s]/gu, " ").split(/\s+/)).filter((w) => w.length > 4);
      const treffer = woerter.filter((w) => text.includes(w)).length;
      const anteil = woerter.length > 0 ? treffer / woerter.length : 0;
      const notices = await cdp.evaluate<string[]>(`return Array.from(document.querySelectorAll(".notice")).map((e) => e.textContent ?? "");`);
      record("stufe1-schreibt-transkript", fertig !== null && (json?.segments?.length ?? 0) > 0 && anteil >= 0.5,
        `pd_stage ${q(fm1?.["pd_stage"])}, Transkript ${q(link)}, ${json?.segments?.length ?? 0} Segmente, ${woerter.length} Wörter der Wahrheit, davon ${treffer} im Text (${anteil.toFixed(2)}), Meldungen ${q(notices.slice(0, 3))}`);
      sprecher = new Set((json?.segments ?? []).map((x) => x.speaker).filter((x) => x !== null)).size;
      const texte = await cdp.evaluate<string[]>(`window.clearInterval(window.__pdZeiger); return window.__pdTexte ?? [];`);
      const asrZaehler = texte.map((x) => /(\d+)\/(\d+)/.exec(x)).filter((m): m is RegExpExecArray => m !== null && /ranscri|transkri/i.test(m.input)).map((m) => `${m[1]}/${m[2]}`);
      const verschieden = new Set(asrZaehler).size;
      record("asr-fortschritt-zaehlt", verschieden >= 2, `Texte der Stufe asr mit Zähler: ${q(asrZaehler)} (verschiedene ${verschieden}); alle gesehenen Texte ${q(texte)}`);
    }

    /* ── Hub-Tab „Besprechungen“: Liste, Stufe mit Wort und Symbol, Transkript lesen ──────────────────────────── */
    await befehl(cdp, "open");
    await pollUntil(cdp, `return Boolean(document.querySelector(".okit-hub-tab"));`, 10000, 250);
    const tabGewaehlt = await waehleTab(cdp, "meetings");
    console.log(`  · Tab Besprechungen: ${q(tabGewaehlt)}`);
    const liste = await pollUntil<boolean>(cdp, `return document.querySelectorAll(".pd-meetings .pd-meeting").length > 0;`, 15000, 250);
    // Der Lauf ist mit dem Schreiben der Notiz fertig: die Job-Karte („Saving the transcript …“, Abbrechen) muss danach verschwinden und der Lauf als beendet gelten.
    const hubs = await cdp.evaluate<string[]>(`return Array.from(document.querySelectorAll(".pd-hub")).map((h) => { const r = h.getBoundingClientRect(); const j = h.querySelector(".pd-job"); return "w" + Math.round(r.width) + " tab=" + (h.querySelector(".okit-hub-tab.is-active")?.getAttribute("data-tab") ?? "-") + " job=" + (j ? (j.classList.contains("pd-hidden") ? "hidden" : "SICHTBAR " + (j.querySelector(".pd-status-text")?.textContent ?? "")) : "keiner") + " rect=" + (j ? Math.round(j.getBoundingClientRect().height) + "px/" + getComputedStyle(j).display : "-") + " leaf=" + (h.closest(".workspace-leaf")?.className.includes("mod-active") ? "aktiv" : "-"); });`);
    console.log(`  · Hub-Wurzeln: ${q(hubs)}`);
    const t0 = Date.now();
    const karteWeg = await pollUntil<boolean>(cdp, `const j = document.querySelector(".pd-meetings .pd-job"); return !j || getComputedStyle(j).display === "none";`, 20000, 250);
    const karteNach = Date.now() - t0;
    const jobEnde = await cdp.evaluate<{ job: unknown; sichtbar: boolean }>(`const j = document.querySelector(".pd-meetings .pd-job"); return { job: ${P}.jobs.current(), sichtbar: Boolean(j) && getComputedStyle(j).display !== "none" };`);
    const ordnerName = ordner ? ordner.slice(ordner.lastIndexOf("/") + 1) : "";
    const zeile = await cdp.evaluate<{ klein: string[]; rows: number; stage: string; icon: boolean; read: boolean; ueberlauf: boolean; tabAktiv: boolean; knoepfeHoch: boolean }>(`
      const rows = Array.from(document.querySelectorAll(".pd-meetings .pd-meeting"));
      const r = rows.find((e) => (e.querySelector(".pd-meeting-title")?.textContent ?? "").length > 0 && ${q(stamm.replace(/\.\w+$/, ""))} && (e.textContent ?? "").includes(${q(stamm.replace(/\.\w+$/, ""))})) ?? null;
      const panel = document.querySelector(".pd-meetings");
      const tab = document.querySelector('.okit-hub-tab[data-tab="meetings"]');
      const btns = Array.from(document.querySelectorAll(".pd-meetings button")).filter((b) => b.getBoundingClientRect().width > 0);
      const klein = btns.filter((b) => b.getBoundingClientRect().height < 24).map((b) => (b.textContent ?? "").trim().slice(0, 24) + " " + Math.round(b.getBoundingClientRect().height));
      return { rows: rows.length, stage: r?.querySelector(".pd-stage-text")?.textContent ?? "", icon: Boolean(r?.querySelector(".pd-status-icon svg")), read: Boolean(r?.querySelector(".pd-read")),
        ueberlauf: panel ? panel.scrollWidth > panel.clientWidth + 1 : true, tabAktiv: tab?.getAttribute("aria-selected") === "true", knoepfeHoch: btns.length > 0 && klein.length === 0, klein };`);
    await sleep(1500); // ein Bild direkt nach dem Tab-Wechsel zeigte die Job-Karte noch, obwohl der DOM sie schon versteckt hatte (Lauf 7): erst das Neuzeichnen abwarten
    // Beide Karten tragen `pd-hidden` und müssen dann auch wirklich unsichtbar sein (Lauf 10: `.pd-job { display: flex }` überstimmte `.pd-hidden`, die Karte blieb samt „Abbrechen“ stehen).
    const transkriptVersteckt = await cdp.evaluate<boolean>(`const t = document.querySelector(".pd-meetings .pd-transcript"); return !t || getComputedStyle(t).display === "none";`);
    const bildListe = await bild(cdp, "04-besprechungen");
    await cdp.evaluate(`window.dispatchEvent(new Event("resize")); document.querySelector(".pd-meetings")?.classList.add("pd-neu"); void document.body.offsetHeight; document.querySelector(".pd-meetings")?.classList.remove("pd-neu"); return true;`);
    await sleep(800);
    await bild(cdp, "04b-besprechungen-neu-gezeichnet");
    let liniePanel = 0; let wer = 0; let schliesst = false;
    if (zeile.read) {
      await clickReal(cdp, `Array.from(document.querySelectorAll(".pd-meetings .pd-meeting")).find((e) => (e.textContent ?? "").includes(${q(stamm.replace(/\.\w+$/, ""))}))?.querySelector(".pd-read")`);
      await pollUntil(cdp, `return document.querySelectorAll(".pd-transcript .pd-tline").length > 0;`, 10000, 250);
      const l = await cdp.evaluate<{ n: number; wer: number }>(`const t = Array.from(document.querySelectorAll(".pd-transcript .pd-tline-who")).map((e) => e.textContent ?? ""); return { n: t.length, wer: new Set(t).size };`);
      liniePanel = l.n; wer = l.wer;
      await cdp.evaluate(`document.querySelector(".pd-transcript")?.scrollIntoView({ block: "start" }); return true;`);
      await bild(cdp, "05-transkript");
      await clickReal(cdp, `document.querySelector(".pd-transcript-close")`);
      schliesst = (await pollUntil<boolean>(cdp, `const t = document.querySelector(".pd-meetings .pd-transcript"); return !t || getComputedStyle(t).display === "none";`, 3000, 250)) !== null;
    }
    record("hub-tab-besprechungen", liste !== null && karteWeg !== null && jobEnde.job === null && !jobEnde.sichtbar && transkriptVersteckt && (schliesst || !zeile.read) && tabGewaehlt.ok && zeile.tabAktiv && zeile.rows > 0 && zeile.stage !== "" && zeile.icon && !zeile.ueberlauf && zeile.knoepfeHoch && (bildListe || bilderDir === null),
      `Zeilen ${zeile.rows}, Stufe ${q(zeile.stage)}, Symbol ${zeile.icon}, Lesen-Knopf ${zeile.read}, Überlauf ${zeile.ueberlauf}, Knöpfe ≥ 24 px (WCAG 2.5.8) ${zeile.knoepfeHoch} ${q(zeile.klein)}, Job-Karte weg nach ${karteNach} ms (${karteWeg !== null}, Job ${q(jobEnde.job)}, sichtbar ${jobEnde.sichtbar}), Transkript-Bereich vor dem Lesen versteckt ${transkriptVersteckt}, nach „Close“ ${schliesst}, Tab aktiv ${zeile.tabAktiv} (Versuche ${tabGewaehlt.versuche}, Klicks ${q(tabGewaehlt.klick)}, nach Fehlklick ${q(tabGewaehlt.getroffen)}); Bilder 04-besprechungen und 05-transkript selbst ansehen (Stufe nie nur Farbe)`);
    if (quelle.mitKorpus) {
      record("transkript-hat-zwei-sprecher", sprecher >= 2 && wer >= 2, `Sprecher in ${q(transkriptPfad)}: ${sprecher}; im Panel ${liniePanel} Zeilen mit ${wer} verschiedenen Sprechern`);
    }

    /* ── Notiz: base-Block gerendert (Rest M14) ─────────────────────────────────────────────────────────────────── */
    await cdp.evaluate(`const f = app.vault.getFileByPath(${q(notePfad)}); const leaf = app.workspace.getLeaf("tab"); await leaf.openFile(f, { state: { mode: "preview" } }); return true;`);
    const basis = await pollUntil<boolean>(cdp, `return document.querySelectorAll(".workspace-leaf.mod-active .markdown-preview-view .block-language-base .bases-view .bases-tr, .workspace-leaf.mod-active .markdown-preview-view .block-language-base .bases-view tbody tr, .workspace-leaf.mod-active .markdown-preview-view .block-language-base .bases-td").length > 0;`, 20000, 500);
    const feld = await cdp.evaluate<{ klassen: string[]; text: string; vorhanden: boolean; zeilen: number }>(`
      const b = document.querySelector(".workspace-leaf.mod-active .markdown-preview-view .block-language-base");
      return { vorhanden: Boolean(b), zeilen: b ? b.querySelectorAll(".bases-tr, tbody tr, .bases-td").length : 0,
        klassen: b ? Array.from(new Set(Array.from(b.querySelectorAll("*")).map((e) => e.className).filter((c) => typeof c === "string" && c !== ""))).slice(0, 30) : [],
        text: (b?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 300) };`);
    record("notiz-zeigt-base-block", basis !== null && feld.vorhanden && feld.zeilen > 0, `Block ${feld.vorhanden}, Zeilen/Zellen ${feld.zeilen}, Text ${q(feld.text)}, Klassen ${q(feld.klassen)}`);
    const lage = await cdp.evaluate<string>(`
      const b = document.querySelector(".workspace-leaf.mod-active .markdown-preview-view .block-language-base");
      if (!b) return "kein Block";
      let sc = b.parentElement;
      while (sc && !(sc.scrollHeight > sc.clientHeight + 2 && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
      if (!sc) return "kein Scrollbereich, Block oben " + Math.round(b.getBoundingClientRect().top) + " von " + innerHeight;
      b.scrollIntoView({ block: "center" });
      return "Block oben " + Math.round(b.getBoundingClientRect().top) + " von " + innerHeight + ", Scrollbereich " + sc.className.slice(0, 40) + " scrollTop " + Math.round(sc.scrollTop) + "/" + sc.scrollHeight;`);
    await sleep(500);
    console.log(`  · Base-Block im Bild: ${lage}`);
    await bild(cdp, "06-notiz-base");

    /* ── Einstellungen: Modellzeilen mit Symbol und Wort ───────────────────────────────────────────────────── */
    await cdp.evaluate(`app.setting.open(); app.setting.openTabById(${q(PLUGIN_ID)}); return true;`);
    await sleep(1500);
    const imHaupt = await cdp.evaluate<boolean>(`return Boolean(document.querySelector(".modal.mod-settings"));`);
    const ui = imHaupt ? cdp : await attachTo("settings", port, REPO_NAME);
    if (!ui) unmeasured("einstellungen-modellzeilen", "Einstellungsfenster nicht erreichbar");
    else {
      await pollUntil(ui, `return document.querySelectorAll(".pd-model-row, .setting-item .pd-status").length > 0;`, 10000, 250);
      const zeilen = await ui.evaluate<{ name: string; wort: string; icon: boolean; knoepfe: string[] }[]>(`
        return Array.from(document.querySelectorAll(".setting-item")).filter((e) => e.querySelector(".pd-status")).map((e) => ({
          name: e.querySelector(".setting-item-name")?.textContent ?? "", wort: e.querySelector(".pd-status-text")?.textContent ?? "", icon: Boolean(e.querySelector(".pd-status-icon svg")),
          knoepfe: Array.from(e.querySelectorAll("button")).map((b) => (b.textContent ?? "").trim()) }));`);
      const vollst = zeilen.length >= 5 && zeilen.every((z) => z.wort !== "" && z.icon);
      const geladenZ = zeilen.filter((z) => /asr|Speech|runtime|Runtime|VAD|Spracherkennung/i.test(z.name));
      await ui.evaluate(`document.querySelector(".pd-status")?.scrollIntoView({ block: "center" }); return true;`);
      const bildEinst = await bild(ui, "07-einstellungen-modelle");
      record("einstellungen-modellzeilen", vollst, `${zeilen.length} Modellzeilen: ${q(zeilen.map((z) => `${z.name}: ${z.wort}${z.icon ? "" : " (ohne Symbol)"} [${z.knoepfe.join("/")}]`))}${bildEinst ? "" : ""}; Bild 07-einstellungen-modelle selbst ansehen (${geladenZ.length} Zeilen zu Erkennung/Laufzeit)`);
      if (ui !== cdp) ui.close();
      await schliesseEinstellungen(cdp);
    }

    /* ── Live-Text: Sprache statt Töne als Mikrofon, damit die Erkennung etwas hört ─────────────────────────────── */
    if (!quelle.mitKorpus) unmeasured("live-text-erscheint", `${quelle.grund} (das künstliche Mikrofon trägt keine Sprache)`);
    else {
      await befehl(cdp, "open");
      await pollUntil(cdp, `return Boolean(document.querySelector(".pd-panel"));`, 10000, 250);
      await waehleTab(cdp, "recording");
      const an = await cdp.evaluate<boolean>(`const p = ${P}; p.settings.autoTranscribe = false; p.settings.liveText = true; await p.refreshVadReady(); return p.liveTextOn();`);
      if (!an) unmeasured("live-text-erscheint", "Live-Text ließ sich nicht einschalten (Modell oder VAD-Menge nicht vollständig)");
      else {
        await cdp.evaluate(`
          const p = ${P};
          const audio = await p.audioInput.readMeetingAudio([${q(quelle.rel)}]);
          const ctx = new AudioContext({ sampleRate: 16000 }); try { await ctx.resume(); } catch {}
          const buf = ctx.createBuffer(1, audio.pcm.length, 16000); buf.copyToChannel(audio.pcm, 0);
          const dest = ctx.createMediaStreamDestination();
          window.__pdSprache = { ctx, buf, dest, orig: navigator.mediaDevices.getUserMedia };
          navigator.mediaDevices.getUserMedia = async () => dest.stream;
          return true;
        `);
        await befehl(cdp, "toggle-recording");
        await pollUntil(cdp, `return document.querySelector(".pd-status-text")?.textContent === "Recording";`, 20000, 250);
        await cdp.evaluate(`const w = window.__pdSprache; const s = w.ctx.createBufferSource(); s.buffer = w.buf; s.connect(w.dest); s.start(); return true;`);
        const phrase = await pollUntil<boolean>(cdp, `return ${P}.liveText.state().text.length > 0;`, 90000, 1000);
        await sleep(1500);
        const live = await cdp.evaluate<{ zustand: { text: string; paused: boolean; reason: string | null; visible: boolean }; sichtbar: boolean; dom: string; status: string }>(`
          const w = document.querySelector(".pd-live");
          return { zustand: ${P}.liveText.state(), sichtbar: Boolean(w && !w.classList.contains("pd-hidden")), dom: (w?.querySelector(".okit-stream-body")?.textContent ?? "").trim(), status: (w?.querySelector(".pd-status-text")?.textContent ?? "").trim() };`);
        await bild(cdp, "08-live-text");
        record("live-text-erscheint", phrase !== null && live.sichtbar && live.dom.length > 0 && live.status !== "" && !live.zustand.paused,
          `Phrasen-Text ${q(live.zustand.text.slice(0, 120))}, Bereich sichtbar ${live.sichtbar}, Anzeige ${q(live.dom.slice(0, 80))}, Status ${q(live.status)}, pausiert ${live.zustand.paused} (${q(live.zustand.reason)})`);
        await cdp.evaluate(`const w = window.__pdSprache; navigator.mediaDevices.getUserMedia = w.orig; await ${P}.session.stop(); try { await w.ctx.close(); } catch {} window.__pdSprache = undefined; return true;`);
        await pollUntil<boolean>(cdp, `return ["done","idle","failed"].includes(${P}.session.state());`, 30000, 250);
      }
    }

    /* ── Worker ohne Netz: alles, was die Worker-Sitzungen angefragt haben ─────────────────────────────────────── */
    const blob = [...netlog.sitzungen.entries()].filter(([, v]) => v.startsWith("worker:blob:")).map(([id]) => id);
    const namen = new Map<string, string>();
    for (const id of blob) { try { namen.set(id, String(await netlog.evaluate(id, "self.name"))); } catch { namen.set(id, "?"); } }
    const pd = blob.filter((id) => namen.get(id) === "pd-worker");
    const vomWorker = netlog.eintraege.filter((e) => e.sitzung.startsWith("worker") && !e.url.startsWith("blob:") && !e.url.startsWith("data:"));
    if (pd.length === 0) unmeasured("worker-ohne-netz", `keine pd-worker-Sitzung erfasst (Worker-Sitzungen ${q([...namen.values()])}): Gegenstand nicht erreicht`);
    else record("worker-ohne-netz", vomWorker.length === 0, `abgelehnte CDP-Schritte ${q(netlog.fehler.slice(0, 3))}, pd-worker-Sitzungen ${pd.length}, Anfragen aus Workern ${vomWorker.length} ${q(vomWorker.map((e) => e.url).slice(0, 4))}, Anfragen insgesamt im CDP-Protokoll ${netlog.eintraege.length}`);
  } finally {
    try { await cdp.evaluate(`try { ${P}?.engine?.dispose(); } catch {} return true;`); } catch { /* Fenster weg */ }
    netlog.close();
    server.schliesse();
    try { rmSync(join(ctx.basePath, "Quelle"), { recursive: true, force: true }); } catch { /* weg */ }
  }
}

/** `--messung <modus>` übernimmt der Messtreiber; seine Flags (Port, Konfiguration, Korpus, Zusatzlauf) gehen unverändert durch. */
function passthrough(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--messung") { i++; continue; }
    out.push(a);
  }
  return out;
}

function setup(): void {
  // Das künstliche Mikrofon muss vor dem Start der Zweitinstanz da sein (nicht getrackt, wird erzeugt).
  execFileSync(process.execPath, [join(REPO_ROOT, "scripts/make-fixture.ts")], { stdio: "inherit" });
  const vaultDir = stagingVaultDir(REPO_NAME);
  const log = buildVault({ repoRoot: REPO_ROOT, vaultDir, fixtureDir: join(REPO_ROOT, "fixtures/vault"), pluginId: PLUGIN_ID });
  console.log(`Staging-Vault gebaut: ${vaultDir}`);
  for (const l of log) console.log(`  · ${l}`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.has("setup")) { setup(); return; }
  // `--messung <modus>`: der Messlauf des Dachs fährt nur `smoke:gui`; die Messungen von Plan 2 liegen in `scripts/messung.ts`.
  const messung = args.value("messung");
  if (messung) {
    const rc = spawnSync("npm", ["run", "messung", "--", "--modus", messung, ...passthrough(process.argv.slice(2))], { stdio: "inherit" });
    process.exit(rc.status ?? 2);
  }
  const portArg = args.value("port");
  if (!portArg || !Number.isInteger(Number(portArg))) throw new Error("--port <Port> ist Pflicht (Zweitinstanz, z. B. --port 9394) — kein Standardport.");
  const port = Number(portArg);
  if (port === 9222) throw new Error("Port 9222 ist die reguläre Instanz — nie anfassen. Zweitinstanz verwenden.");
  bilderDir = args.value("bilder") ?? null;

  console.log(`GUI-Smoke protocol-droid — Obsidian auf Port ${port}`);
  const cdp0 = await attachTo("workspace", port, REPO_NAME);
  if (!cdp0) throw new Error(`Kein Obsidian-Hauptfenster auf Port ${port} für Vault „${REPO_NAME}“. Läuft die Zweitinstanz mit --remote-debugging-port? (siehe Kopfkommentar)`);
  const cdp: Cdp = cdp0;
  const warnungen: string[] = [];

  try {
    await requireVisible(cdp);
    const klar = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" });
    console.log(`  (${klar.hinweis})`);
    await setWindowSize(cdp, 1100, 800);
    const vaultInfo = await cdp.evaluate<{ name: string; basePath: string; configDir: string }>(`
      return window.app ? { name: app.vault.getName(), basePath: app.vault.adapter.basePath, configDir: app.vault.configDir } : { name: "", basePath: "", configDir: "" };
    `);
    if (!vaultInfo.name) throw new Error("Obsidians `app` ist im Renderer nicht erreichbar.");
    requireEigenerBuild(join(vaultInfo.basePath, vaultInfo.configDir, "plugins", PLUGIN_ID, "main.js"), join(REPO_ROOT, "main.js"), (m) => warnungen.push(m));

    /* ── 1 · Plugin geladen ──────────────────────────────────────────────────────────────────────────────────── */
    console.log("1 · Grundlage");
    const g = await cdp.evaluate<{ geladen: boolean; version: string | null; befehle: string[]; ansichten: number }>(`
      const p = ${P};
      const ids = Object.keys(app.commands.commands).filter((c) => c.startsWith(${q(`${PLUGIN_ID}:`)}));
      return { geladen: Boolean(p), version: p ? p.manifest.version : null, befehle: ids, ansichten: p ? 1 : 0 };
    `);
    record("plugin-geladen", g.geladen && g.befehle.length >= 3, `Version ${g.version}, Befehle ${q(g.befehle)} ${klar.hinweis}`);
    if (!g.geladen) { for (const n of PUNKTE) unmeasured(n, "Plugin nicht geladen"); return; }
    await befehl(cdp, "open");
    await pollUntil(cdp, `return Boolean(document.querySelector(".pd-panel"));`, 10000, 250);

    /* ── 2 · Aufnahme startet, Pegel, Befunde ──────────────────────────────────────────────────────────────── */
    console.log("2 · Aufnahme, Pegel, Befund");
    // Vorprobe: liefert das künstliche Mikrofon im Renderer überhaupt Signal (Datei durchgereicht, AudioContext läuft)?
    const sonde = await cdp.evaluate<{ state0: string; state: string; peak: number; label: string; fehler: string }>(`
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const ctx = new AudioContext(); const state0 = ctx.state; try { await ctx.resume(); } catch {}
        const an = ctx.createAnalyser(); ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Float32Array(an.fftSize); let peak = 0;
        for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 100)); an.getFloatTimeDomainData(buf); for (const v of buf) peak = Math.max(peak, Math.abs(v)); }
        const label = stream.getAudioTracks()[0]?.label ?? "";
        const state = ctx.state; stream.getTracks().forEach((t) => t.stop()); await ctx.close();
        return { state0, state, peak, label, fehler: "" };
      } catch (e) { return { state0: "", state: "", peak: 0, label: "", fehler: String(e) }; }
    `);
    console.log(`  · Sonde künstliches Mikrofon: ${q(sonde)}`);
    const mikSignal = sonde.fehler === "" && sonde.peak > 0.001;
    const mikGrund = sonde.fehler !== "" ? `Mikrofon nicht zu öffnen: ${sonde.fehler}` : `künstliches Mikrofon liefert kein Signal (Peak ${sonde.peak}, AudioContext ${sonde.state0}→${sonde.state}, Gerät ${q(sonde.label)}): Datei nicht durchgereicht oder AudioContext angehalten`;
    await befehl(cdp, "toggle-recording");
    const laeuft = await pollUntil<boolean>(cdp, `return document.querySelector(".pd-status-text")?.textContent === "Recording" || Boolean(document.querySelector(".pd-error:not(.pd-hidden)"));`, 20000, 250);
    const a0 = await lese(cdp);
    const gestartet = laeuft !== null && a0.status === "Recording";
    record("aufnahme-startet", gestartet, `Status ${q(a0.status)}, Fehler ${q(a0.error)}`);
    if (!gestartet) {
      const grund = a0.error !== "" ? `Aufnahme startete nicht: ${a0.error}` : "Aufnahme startete nicht";
      for (const n of PUNKTE) if (!["plugin-geladen", "aufnahme-startet"].includes(n)) unmeasured(n, grund);
      return;
    }

    // Pegel: das Eingabegerät muss Frames liefern (Zeit läuft) und der Pegel sich bewegen.
    if (!mikSignal) warnungen.push(mikGrund);
    const werte = new Set<string>();
    const zeit0 = a0.time;
    for (let i = 0; i < 24; i++) { const a = await lese(cdp); if (a.level !== "") werte.add(a.level); await sleep(250); }
    const zeit1 = (await lese(cdp)).time;
    if (zeit0 === zeit1 || !mikSignal) unmeasured("pegel-bewegt-sich", zeit0 === zeit1 ? "Eingabegerät liefert keine Frames (die Zeit läuft nicht)" : mikGrund);
    else record("pegel-bewegt-sich", werte.size >= 2, `Zeit ${zeit0} → ${zeit1}, ${werte.size} verschiedene Pegel: ${q([...werte].slice(0, 6))}`);

    const silent = await pollUntil<string[]>(cdp, `const h = Array.from(document.querySelectorAll(".pd-hint")).map((e) => e.textContent ?? ""); return h.some((x) => /No signal/.test(x)) ? h : null;`, 25000, 250);
    const bSilent = await lese(cdp);
    record("befund-silent-erscheint", silent !== null, `Hinweise ${q(silent ?? bSilent.hints)}, Status ${q(bSilent.status)}`);
    const gebildert = await bild(cdp, "01-silent");

    const weg = await pollUntil<boolean>(cdp, `return !Array.from(document.querySelectorAll(".pd-hint")).some((e) => /No signal/.test(e.textContent ?? ""));`, 25000, 250);
    if (!mikSignal) unmeasured("befund-silent-erlischt", mikGrund);
    else record("befund-silent-erlischt", weg !== null && silent !== null, `nach den Bursts ${weg !== null ? "keine" : "weiterhin eine"} Meldung „No signal“`);

    const sb = await lese(cdp);
    record("statusleiste-zeigt-zeit", !sb.barHidden && /^Recording \d\d:\d\d$/.test(sb.bar), `Statusleiste ${q(sb.bar)}, ausgeblendet=${sb.barHidden}`);

    // Schalter „Statusleiste“ (Kit-Baustein createStatusBarItem): aus → Eintrag weg, auch während der Aufnahme; an → wieder da, mit dem laufenden Stand und verdrahtet.
    const schalter = async (an: boolean): Promise<void> => { await cdp.evaluate(`await ${P}.statusBar.item.setVisible(${an}); return true;`); };
    const zahl = (): Promise<number> => cdp.evaluate<number>(`return document.querySelectorAll(".pd-statusbar").length;`);
    await schalter(false);
    const aus = await zahl();
    await schalter(true);
    const wieder = await pollUntil<string>(cdp, `const e = document.querySelector(".pd-statusbar .pd-statusbar-text"); return e && /^Recording \\d\\d:\\d\\d$/.test(e.textContent ?? "") ? e.textContent : null;`, 5000, 100);
    const eins = await zahl();
    record("statusleiste-schalter", aus === 0 && wieder !== null && eins === 1, `aus: ${aus} Einträge · an: ${eins} Eintrag, Text ${q(wieder)}`);

    const ordner = await sitzungsOrdner(cdp);
    const j = ordner ? await dateien(cdp, `${ordner}/.recording-parts`) : null;
    const sichtbar = ordner ? await cdp.evaluate<boolean>(`return app.vault.getAbstractFileByPath(${q(`${ordner}/.recording-parts`)}) !== null;`) : null;
    record("journal-liegt-im-punktordner", Boolean(ordner) && (j?.files.some((f) => f.endsWith(".part")) ?? false) && (j?.files.some((f) => f.endsWith("manifest.json")) ?? false),
      `Ordner ${q(ordner)}, Journal ${q(j?.files.map((f) => f.slice(f.lastIndexOf("/") + 1)))}, in der Vault-API sichtbar=${sichtbar}`);

    /* ── 3 · Stop schreibt die Datei ───────────────────────────────────────────────────────────────────────── */
    console.log("3 · Stopp");
    await befehl(cdp, "toggle-recording");
    const fertig = await pollUntil<boolean>(cdp, `const t = document.querySelector(".pd-status-text")?.textContent; return t === "Saved" || t === "Failed";`, 30000, 250);
    const a1 = await lese(cdp);
    const d = ordner ? await dateien(cdp, ordner) : null;
    const audio = d?.files.find((f) => AUDIO_DATEI.test(f)) ?? null;
    const bytes = audio ? await cdp.evaluate<number>(`return (await app.vault.adapter.stat(${q(audio)}))?.size ?? 0;`) : 0;
    const notePfad = d?.files.find((f) => f.endsWith(".md")) ?? null;
    const text = notePfad ? await cdp.evaluate<string>(`return await app.vault.adapter.read(${q(notePfad)});`) : "";
    const rest = ordner ? await dateien(cdp, `${ordner}/.recording-parts`) : null;
    record("stop-schreibt-datei", fertig !== null && a1.status === "Saved" && bytes > 0 && /\naudio:\n\s+- "?\[\[.*aufnahme\.\w+\]\]/.test(text) && /\nend: "?\d\d:\d\d/.test(text) && /\nduration_min: \d+/.test(text) && (rest === null || rest.files.length === 0),
      `Status ${q(a1.status)}, Datei ${q(audio)} ${bytes} Bytes, Frontmatter audio/end/duration: ${/\naudio:/.test(text)}/${/\nend: /.test(text)}/${/\nduration_min: \d/.test(text)}, Journal danach ${rest === null ? "weg" : q(rest.files.length)}`);
    // Review P6 W8: `start` und `end` sind Uhrzeiten wie `15:37`; Obsidian (YAML 1.1) liest ein unquotetes `15:37` womöglich als Zahl 937. Gemessen wird der Typ im Metadaten-Cache, für Aufnahme und Import.
    const typen = async (pfad: string | null): Promise<string> => pfad === null ? "keine Notiz" : cdp.evaluate<string>(`const f = app.vault.getFileByPath(${q(pfad)}); const m = f ? app.metadataCache.getFileCache(f)?.frontmatter : null; const raw = f ? await app.vault.read(f) : ""; return "start " + typeof m?.start + " " + JSON.stringify(m?.start) + ", end " + typeof m?.end + " " + JSON.stringify(m?.end) + " | Rohtext " + (/\\nstart: .*/.exec(raw)?.[0] ?? "").trim() + " ; " + (/\\nend: .*/.exec(raw)?.[0] ?? "").trim();`);
    typenAufnahme = await typen(notePfad);
    await bild(cdp, "02-gespeichert");

    /* ── 4 · Neuladen mitten in der Aufnahme ───────────────────────────────────────────────────────────────── */
    console.log("4 · Neuladen mitten in der Aufnahme");
    await befehl(cdp, "toggle-recording");
    await pollUntil(cdp, `return document.querySelector(".pd-status-text")?.textContent === "Recording";`, 20000, 250);
    const ordner2 = await sitzungsOrdner(cdp);
    const teil = ordner2 ? await pollUntil<boolean>(cdp, `const l = await app.vault.adapter.list(${q(`${ordner2}/.recording-parts`)}); return l.files.some((f) => f.endsWith(".part"));`, 20000, 500) : null;
    await ladePluginNeu(cdp, PLUGIN_ID, { repoMainJs: join(REPO_ROOT, "main.js"), vorLaden: () => undefined });
    const angeboten = await pollUntil<boolean>(cdp, `const c = app.commands.commands[${q(`${PLUGIN_ID}:recover`)}]; return Boolean(c && c.checkCallback && c.checkCallback(true));`, 15000, 250);
    let nach = "";
    if (angeboten !== null) {
      await befehl(cdp, "recover");
      await pollUntil(cdp, `return ${P}.unfinished.length === 0;`, 15000, 250);
    }
    const d2 = ordner2 ? await dateien(cdp, ordner2) : null;
    const audio2 = d2?.files.find((f) => AUDIO_DATEI.test(f)) ?? null;
    const bytes2 = audio2 ? await cdp.evaluate<number>(`return (await app.vault.adapter.stat(${q(audio2)}))?.size ?? 0;`) : 0;
    const rest2 = ordner2 ? await dateien(cdp, `${ordner2}/.recording-parts`) : null;
    const notePfad2 = d2?.files.find((f) => f.endsWith(".md")) ?? null;
    nach = notePfad2 ? await cdp.evaluate<string>(`return await app.vault.adapter.read(${q(notePfad2)});`) : "";
    record("neuladen-mitten-in-aufnahme-bietet-wiederherstellung", teil !== null && angeboten !== null && bytes2 > 0 && (rest2 === null || rest2.files.length === 0) && /\naudio:\n\s+- "?\[\[.*aufnahme/.test(nach),
      `Teil vor dem Neuladen ${teil !== null}, Befehl angeboten ${angeboten !== null}, Datei ${q(audio2)} ${bytes2} Bytes, Teile-Ordner danach ${rest2 === null ? "weg" : q(rest2.files.length)}, Notiz trägt audio ${/\naudio:\n/.test(nach)}`);

    /* ── 5 · Bedienung wie im Alltag: Titel, Knöpfe, Container, Dauer (Plan 1b) ─────────────────────────────── */
    console.log("5 · Titel, Knöpfe, Container, Dauer");
    await befehl(cdp, "open");
    await pollUntil(cdp, `return Boolean(document.querySelector(".pd-panel"));`, 10000, 250);
    const TITEL = "Test Mac";
    const mimes = await cdp.evaluate<Record<string, boolean>>(`const o = {}; for (const m of ["audio/mp4", "audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/webm"]) o[m] = MediaRecorder.isTypeSupported(m); return o;`);
    console.log(`  · MediaRecorder.isTypeSupported: ${q(mimes)}`);
    // Johannes startete am Mac mit dem Befehl „Start/Stop“, nicht mit dem Knopf: Titel ins Feld, dann der Befehl (der Entwurf gilt für beide Wege).
    await cdp.evaluate(`const i = document.querySelector(".pd-title"); i.focus(); i.value = ${q(TITEL)}; i.dispatchEvent(new Event("input", { bubbles: true })); return true;`);
    const eingabe = await cdp.evaluate<string>(`return document.querySelector(".pd-title")?.value ?? "";`);
    const klickStart = await befehl(cdp, "toggle-recording");
    const laeuft2 = await pollUntil<boolean>(cdp, `return document.querySelector(".pd-status-text")?.textContent === "Recording" || Boolean(document.querySelector(".pd-error:not(.pd-hidden)"));`, 20000, 250);
    const ordner3 = await sitzungsOrdner(cdp);
    const name3 = ordner3 ? ordner3.slice(ordner3.lastIndexOf("/") + 1) : "";
    record("titel-bestimmt-ordnernamen", laeuft2 !== null && name3.endsWith(` ${TITEL}`), `Eingabe ${q(eingabe)}, Befehl ${klickStart}, Ordner ${q(name3)}`);
    const knoepfe = await cdp.evaluate<{ text: string; disabled: boolean; w: number; h: number }[]>(`
      return Array.from(document.querySelectorAll(".pd-panel button")).map((b) => { const r = b.getBoundingClientRect(); return { text: (b.textContent ?? "").trim(), disabled: b.disabled, w: Math.round(r.width), h: Math.round(r.height) }; });
    `);
    const stopp = knoepfe.find((b) => b.text === "Stop and save" && !b.disabled && b.w > 0 && b.h > 0);
    record("stopp-knopf-sichtbar", stopp !== undefined, `Knöpfe ${q(knoepfe)}`);
    await bild(cdp, "03-aufnahme-mit-titel");
    // Ohne Stopp 22 s weiterlaufen lassen (Johannes' Aufnahme endete nach 00:18 von selbst?).
    await sleep(22000);
    const a3 = await lese(cdp);
    record("aufnahme-laeuft-ohne-stopp-weiter", a3.status === "Recording" && a3.time >= "00:20", `Status ${q(a3.status)}, Zeit ${a3.time}, Fehler ${q(a3.error)}`);
    const stopp3 = await clickReal(cdp, `document.querySelector(".pd-primary")`);
    const fertig3 = await pollUntil<boolean>(cdp, `const t = document.querySelector(".pd-status-text")?.textContent; return t === "Saved" || t === "Failed";`, 30000, 250);
    const d3 = ordner3 ? await dateien(cdp, ordner3) : null;
    const audio3 = d3?.files.find((f) => AUDIO_DATEI.test(f)) ?? null;
    record("audio-ist-m4a", stopp3 && fertig3 !== null && audio3 !== null && audio3.endsWith(".m4a"), `Stopp-Klick ${stopp3}, Datei ${q(audio3)}`);
    let dauer = "";
    if (audio3 !== null) {
      const abs = join(vaultInfo.basePath, audio3);
      const pr = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration,format_name", "-of", "default=nw=1", abs], { encoding: "utf8" });
      dauer = `${pr.stdout}${pr.stderr}`.replace(/\n/g, " ").trim();
    }
    const sek = /duration=([\d.]+)/.exec(dauer);
    record("audio-hat-dauer", sek !== null && Number(sek[1]) > 15, `ffprobe: ${dauer || "keine Datei"}`);
    // Rest M15: die Datei lässt sich im Renderer dekodieren, und ihre Dauer passt zur angezeigten Zeit (±1 s).
    const zeitNach = (await lese(cdp)).time;
    const zeitAnzeige = /^00:00$/.test(zeitNach) ? a3.time : zeitNach;
    const sekAnzeige = Number(zeitAnzeige.slice(0, 2)) * 60 + Number(zeitAnzeige.slice(3, 5));
    const dek = audio3 === null ? null : await cdp.evaluate<{ dur?: number; ch?: number; fehler?: string }>(`
      try { const buf = await app.vault.adapter.readBinary(${q(audio3)}); const ab = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(buf); return { dur: ab.duration, ch: ab.numberOfChannels }; }
      catch (e) { return { fehler: String(e) }; }`);
    record("aufnahme-ist-dekodierbar", dek !== null && dek.fehler === undefined && dek.dur !== undefined && Math.abs(dek.dur - sekAnzeige) <= 1,
      `decodeAudioData: ${q(dek)}, angezeigte Zeit ${zeitAnzeige} (${sekAnzeige} s; vor dem Stopp ${a3.time})`);

    /* ── 5b · Aufnahmeordner mitten in der Aufnahme umbenennen (Task „Umbenennen des Aufnahmeordners“, P4/B3) ─────── */
    console.log("5b · Ordner umbenennen mitten in der Aufnahme");
    await befehl(cdp, "toggle-recording");
    const laeuftR = await pollUntil<boolean>(cdp, `return document.querySelector(".pd-status-text")?.textContent === "Recording";`, 20000, 250);
    const ordnerR = await sitzungsOrdner(cdp);
    await sleep(5000);
    const neuR = ordnerR === null ? null : `${ordnerR} umbenannt`;
    const renameFehler = ordnerR === null || neuR === null ? "kein Ordner" : await cdp.evaluate<string>(`
      try { const f = app.vault.getAbstractFileByPath(${q(ordnerR)}); if (!f) return "Ordner nicht gefunden"; await app.fileManager.renameFile(f, ${q(neuR)}); return ""; }
      catch (e) { return String(e); }`);
    await sleep(6000);
    const aR = await lese(cdp);
    // Welle 34: die Aufnahme folgt dem Ordner (code-kit `Journal.rebase`, `RecordingSession.onRename`). Vorher (gemessen 2026-11-12, n=2) schrieb das Journal in den alten Pfad und die Aufnahme
    // endete nach rund fünf Sekunden als „Failed“. Soll: sie läuft weiter, endet „Saved“, die Audiodatei liegt im umbenannten Ordner (nichts im alten) und ihre Dauer passt zur angezeigten Zeit.
    let wegR = "";
    let zeitVorStoppR = "";
    if (aR.status === "Recording") {
      zeitVorStoppR = (await lese(cdp)).time;
      await clickReal(cdp, `document.querySelector(".pd-primary")`);
      await pollUntil<boolean>(cdp, `const t = document.querySelector(".pd-status-text")?.textContent; return t === "Saved" || t === "Failed";`, 30000, 250);
      wegR = "Stopp";
    } else {
      const angebotenR = await pollUntil<boolean>(cdp, `const c = app.commands.commands[${q(`${PLUGIN_ID}:recover`)}]; return Boolean(c && c.checkCallback && c.checkCallback(true));`, 10000, 250);
      if (angebotenR !== null) { await befehl(cdp, "recover"); wegR = "Wiederherstellen"; } else wegR = "keine Wiederherstellung angeboten";
      await sleep(4000);
    }
    const aNachR = await lese(cdp);
    const dAlt = ordnerR ? await dateien(cdp, ordnerR) : null;
    const dNeu = neuR ? await dateien(cdp, neuR) : null;
    const audioNeu = dNeu?.files.find((f) => AUDIO_DATEI.test(f)) ?? null;
    const audioAlt = dAlt?.files.find((f) => AUDIO_DATEI.test(f)) ?? null;
    const bytesNeu = audioNeu ? await cdp.evaluate<number>(`return (await app.vault.adapter.stat(${q(audioNeu)}))?.size ?? 0;`) : 0;
    const teileNeu = neuR ? await dateien(cdp, `${neuR}/.recording-parts`) : null;
    const sekVorStoppR = zeitVorStoppR === "" ? null : Number(zeitVorStoppR.slice(0, 2)) * 60 + Number(zeitVorStoppR.slice(3, 5));
    const dekR = audioNeu === null ? null : await cdp.evaluate<{ dur?: number; fehler?: string }>(`
      try { const buf = await app.vault.adapter.readBinary(${q(audioNeu)}); const ab = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(buf); return { dur: ab.duration }; }
      catch (e) { return { fehler: String(e) }; }`);
    // Die Dauer liegt zwischen der Zeit vor dem Klick und dieser plus der Klick- und Nachlaufzeit (6 s); ohne das Folgen wäre sie rund 5 s (Zeit bis zum Umbenennen).
    const dauerPasst = dekR !== null && dekR.dur !== undefined && sekVorStoppR !== null && dekR.dur >= sekVorStoppR - 1 && dekR.dur <= sekVorStoppR + 6;
    record("umbenennen-mitten-in-aufnahme", laeuftR !== null && renameFehler === "" && aR.status === "Recording" && aNachR.status === "Saved" && audioNeu !== null && bytesNeu > 0 && audioAlt === null && dauerPasst,
      `Umbenennen ${q(renameFehler || "ok")}, Status 6 s danach ${q(aR.status)} ${aR.time}, Weg ${wegR}, am Ende ${q(aNachR.status)} (${q(aNachR.error)}), Audio im neuen Ordner ${q(audioNeu)} ${bytesNeu} B, im alten ${q(audioAlt)} (alter Ordner ${dAlt === null ? "weg" : q(dAlt.files)}), Teile-Ordner neu ${teileNeu === null ? "weg" : q(teileNeu.files.length)}, Dauer ${q(dekR)} gegen Zeit vor dem Stopp ${q(zeitVorStoppR)}`);

    /* ── 6 · App-Wechsel (iPhone): Seite verdeckt, Track stumm, Rückkehr ───────────────────────────────────────── */
    console.log("6 · App-Wechsel");
    await cdp.evaluate(`
      window.__pdStreams = [];
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => { const s = await orig(c); window.__pdStreams.push(s); return s; };
      return true;
    `);
    await befehl(cdp, "toggle-recording");
    await pollUntil(cdp, `return document.querySelector(".pd-status-text")?.textContent === "Recording";`, 20000, 250);
    await sleep(2000);
    await cdp.evaluate(`
      const setVis = (v) => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v }); document.dispatchEvent(new Event("visibilitychange")); };
      setVis("hidden");
      window.dispatchEvent(new Event("pagehide"));
      for (const s of window.__pdStreams) for (const t of s.getAudioTracks()) t.dispatchEvent(new Event("mute"));
      await new Promise((r) => setTimeout(r, 1500));
      for (const s of window.__pdStreams) for (const t of s.getAudioTracks()) t.dispatchEvent(new Event("unmute"));
      setVis("visible");
      return true;
    `);
    const unterbrochen = await pollUntil<boolean>(cdp, `return document.querySelector(".pd-status-text")?.textContent === "Interrupted";`, 8000, 250);
    const a4 = await lese(cdp);
    record("app-wechsel-bucht-unterbrechung", unterbrochen !== null, `Status ${q(a4.status)}, Hinweise/Fehler ${q(a4.error)}`);
    await cdp.evaluate(`delete document.visibilityState; return true;`);

    /* ── 7 · Plan 2: Besprechungen ──────────────────────────────────────────────────────────────────────────────── */
    await phaseBesprechungen(cdp, port, { basePath: vaultInfo.basePath, warnungen });

    /* ── 8 · Bild ──────────────────────────────────────────────────────────────────────────────────────────── */
    if (bilderDir === null) skipped("screenshot-panel", "ohne --bilder");
    else record("screenshot-panel", gebildert, "Bild 01-silent.png (Panel mit Befund) und 02-gespeichert.png; Lesbarkeit und Status nicht nur über Farbe selbst ansehen");
  } finally {
    // Eine noch laufende Aufnahme beenden, damit die Zweitinstanz sauber schließt.
    try { await cdp.evaluate(`const s = ${P}?.session; if (s && ["recording","paused","interrupted"].includes(s.state())) await s.stop(); return true;`); } catch { /* Fenster weg */ }
    cdp.close();
  }

  for (const w of warnungen) console.log(`  ⚠ ${w}`);
  bilanz.abschluss();
}

runDriver(main);
