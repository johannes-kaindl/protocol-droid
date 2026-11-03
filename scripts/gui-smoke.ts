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
 * Rezept (aus dem Plugin-Ordner, im Hintergrund, Lock davor):
 *
 *   REPO=protocol-droid PORT=9394 BILDER=<ordner> EXTRA_ARGS="--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=$PWD/fixtures/smoke/signal.wav --disable-features=AudioServiceSandbox" \
 *     python3 ~/.claude/hooks/obsidian-cdp-lock.py acquire --label protocol-droid --intent "GUI-Smoke" --exclusive focus --port 9394 --ttl 600 --warten 540 \
 *     && ../tools/obsidian-cdp/messlauf.sh
 *
 * Flags: `--port` (Pflicht), `--setup` (Staging-Vault bauen), `--bilder <ordner>` (Screenshots).
 * Bilanz: `createBilanz` mit Soll-Liste `PUNKTE` als Nenner. Exit 1 bei Rot ODER „nichts gemessen“, Exit 2 bei Abbruch.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cwd } from "node:process";

import { createBilanz, parseArgs, runDriver } from "../../tools/obsidian-cdp/bilanz.js";
import { Cdp, attachTo, bereiteInstanzVor, clickReal, ladePluginNeu, pollUntil, requireVisible } from "../../tools/obsidian-cdp/cdp.js";
import { buildVault, requireEigenerBuild, stagingVaultDir } from "../../tools/obsidian-cdp/vault.js";
import { capture, setWindowSize } from "../../tools/obsidian-cdp/shot.js";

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
  "journal-liegt-im-punktordner",
  "stop-schreibt-datei",
  "neuladen-mitten-in-aufnahme-bietet-wiederherstellung",
  "titel-bestimmt-ordnernamen",
  "stopp-knopf-sichtbar",
  "aufnahme-laeuft-ohne-stopp-weiter",
  "audio-ist-m4a",
  "audio-hat-dauer",
  "app-wechsel-bucht-unterbrechung",
  "screenshot-panel",
] as const;

const bilanz = createBilanz({ punkte: PUNKTE });
const { record, skipped } = bilanz;
const unmeasured = (name: (typeof PUNKTE)[number], grund: string): void => bilanz.unmeasured(name, grund);

const q = (s: unknown): string => JSON.stringify(s);
const P = `app.plugins.plugins[${q(PLUGIN_ID)}]`;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let bilderDir: string | null = null;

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
      bar: bar ? (bar.querySelector(".pd-statusbar-text")?.textContent ?? "") : "", barHidden: bar ? bar.classList.contains("pd-hidden") : true };
  `);

/** Der Ordner der laufenden bzw. letzten Aufnahme (die Sitzung meldet ihn beim Abonnieren sofort). */
const sitzungsOrdner = (cdp: Cdp): Promise<string | null> =>
  cdp.evaluate<string | null>(`let f = null; const off = ${P}.session.subscribe((v) => { f = v.folder; }); off(); return f;`);

const dateien = (cdp: Cdp, dir: string): Promise<{ files: string[]; folders: string[] } | null> =>
  cdp.evaluate(`try { return await app.vault.adapter.list(${q(dir)}); } catch { return null; }`);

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
    const audio = d?.files.find((f) => /\/aufnahme\.\w+$/.test(f)) ?? null;
    const bytes = audio ? await cdp.evaluate<number>(`return (await app.vault.adapter.stat(${q(audio)}))?.size ?? 0;`) : 0;
    const notePfad = d?.files.find((f) => f.endsWith(".md")) ?? null;
    const text = notePfad ? await cdp.evaluate<string>(`return await app.vault.adapter.read(${q(notePfad)});`) : "";
    const rest = ordner ? await dateien(cdp, `${ordner}/.recording-parts`) : null;
    record("stop-schreibt-datei", fertig !== null && a1.status === "Saved" && bytes > 0 && /\naudio:\n\s+- "?\[\[.*aufnahme\.\w+\]\]/.test(text) && /\nend: \d\d:\d\d/.test(text) && /\nduration_min: \d+/.test(text) && (rest === null || rest.files.length === 0),
      `Status ${q(a1.status)}, Datei ${q(audio)} ${bytes} Bytes, Frontmatter audio/end/duration: ${/\naudio:/.test(text)}/${/\nend: /.test(text)}/${/\nduration_min: \d/.test(text)}, Journal danach ${rest === null ? "weg" : q(rest.files.length)}`);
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
    const audio2 = d2?.files.find((f) => /\/aufnahme\.\w+$/.test(f)) ?? null;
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
    const audio3 = d3?.files.find((f) => /\/aufnahme\.\w+$/.test(f)) ?? null;
    record("audio-ist-m4a", stopp3 && fertig3 !== null && audio3 !== null && audio3.endsWith(".m4a"), `Stopp-Klick ${stopp3}, Datei ${q(audio3)}`);
    let dauer = "";
    if (audio3 !== null) {
      const abs = join(vaultInfo.basePath, audio3);
      const pr = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration,format_name", "-of", "default=nw=1", abs], { encoding: "utf8" });
      dauer = `${pr.stdout}${pr.stderr}`.replace(/\n/g, " ").trim();
    }
    const sek = /duration=([\d.]+)/.exec(dauer);
    record("audio-hat-dauer", sek !== null && Number(sek[1]) > 15, `ffprobe: ${dauer || "keine Datei"}`);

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

    /* ── 7 · Bild ──────────────────────────────────────────────────────────────────────────────────────────── */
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
