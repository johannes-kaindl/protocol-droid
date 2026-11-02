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
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cwd } from "node:process";

import { createBilanz, parseArgs, runDriver } from "../../tools/obsidian-cdp/bilanz.js";
import { Cdp, attachTo, bereiteInstanzVor, ladePluginNeu, pollUntil, requireVisible } from "../../tools/obsidian-cdp/cdp.js";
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

    /* ── 5 · Bild ──────────────────────────────────────────────────────────────────────────────────────────── */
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
