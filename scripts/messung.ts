/**
 * Messtreiber Protocol Droid Plan 2 — fährt die Messungen der Modell-Laufzeit gegen eine LAUFENDE Zweitinstanz (eigenes Profil, eigener Port).
 *
 * ══ MESSVERTRAG (aus dem Plan 2 „Messvertrag“, vor der ersten Messung festgeschrieben, wird nicht verschoben; wörtlich) ══
 *
 * Spec §13 verlangt, dass die Auslöser vor der ersten Messung feststehen.
 *
 * Referenzgeräte: M5 und M1, jeweils Obsidian-Zweitinstanz derselben Version (im Bericht notiert).
 *
 * Prüfkorpus v1 (Aufgabe 1): Gespräche aus einzeln gesprochenen Äußerungen von VoxPopuli (facebook/voxpopuli, CC0, nicht gesperrt, gemessen 2026-11-03), Revision gepinnt.
 *   K1 de 2 Sprecher 10 min ohne Störgeräusch 0 % Überlappung (Trefferquote, ASR-Matrix) · K2 de 3 15 min 20 dB 5 % (Trefferquote) · K3 de 4 15 min 10 dB 5 % (Trefferquote)
 *   K4 en 3 10 min 20 dB 0 % (Trefferquote) · K5 de 4 60 min 20 dB 5 % (Trefferquote, Rechenzeit) · K6 de 5 90 min 15 dB 5 % (Speicher, Absturz)
 *   L1 de 2 5 min 20 dB 0 % (Live-Text) · C30, C20, C15, C10, C5 de 2 je 3 min 30 bis 5 dB 0 % (Kalibrierung Qualität)
 *
 * Sprechzeit-Trefferquote: Raster 10 ms. Referenz-Sprechzeit sind die Raster, in denen mindestens ein Referenzsprecher spricht, ohne einen Kragen von 250 ms beiderseits jeder
 *   Referenzgrenze. Hypothesensprecher werden den Referenzsprechern eins zu eins so zugeordnet, dass die richtig zugeordnete Zeit maximal wird. Ein Raster ist richtig, wenn der
 *   zugeordnete Hypothesensprecher unter den dort aktiven Referenzsprechern ist; fehlt ein Hypothesensprecher oder ist er nicht zugeordnet, ist es falsch. Quote = richtige Zeit /
 *   Referenz-Sprechzeit, zeitgewichtet über K1 bis K5.
 *
 * Konfigurationen der Sprechertrennung (genau diese vier, keine nachträglichen): Fensterschritt 1,0 s (pyannote-Vorgabe) oder 2,5 s, jeweils WeSpeaker auf wasm oder webgpu;
 *   Segmentierung immer wasm; Clustering mit Zentroid-Verknüpfung auf L2-normierten Embeddings, euklidisch, Schwelle 0,7045654963945799, kleinste Clustergröße 12 (pyannote 3.1,
 *   gleiches Embedding-Modell). Zusatzlauf nur zur Information: dieselbe beste Konfiguration mit vorgegebener Sprecherzahl.
 *
 * Sprechertrennung trägt, wenn mindestens eine der vier Konfigurationen auf beiden Geräten zugleich erfüllt: (a) Quote ≥ 0,85; (b) Rechenzeit der Sprechertrennung für K5 auf dem
 *   M1 ≤ 60 min (Dekodieren bis Ergebnis, Wanduhr); (c) K6 läuft auf M5 und M1 ohne Absturz durch. Der Anteil an der späteren Stufe-1-Rechnung wird mitberichtet, weil die
 *   Spracherkennung dazukommt.
 *
 * Stufe 1 gesamt (Aufgabe 9, Spec §13): trägt, wenn K5 auf dem M1 in ≤ 60 min fertig ist und K6 nicht abstürzt. Trägt sie nicht, gilt der Spec-Rückfall „längere Rechenzeit in
 *   Kauf nehmen oder audio-ui empfehlen“, ohne Halt.
 *
 * Live-Text trägt auf einem Gerät, wenn über alle Phrasen von L1 das 90. Perzentil von (Text bereit − Phrasenende), gemessen auf der Audio-Uhr der Aufnahme (an den Worker gelieferte Samples / 16000, `arrivedSec`), ≤ 3,0 s ist und die
 *   Aufnahme keine Aussetzer hat (Dauer der .m4a laut ffprobe ≥ angezeigte Aufnahmezeit − 0,5 s, kein Frame-Abstand über 500 ms).
 *
 * Gültig ist ein Lauf, wenn: die Korpusdateien die Prüfsummen aus SHA256SUMS tragen; die Zweitinstanz im Vordergrund läuft und das Netzteil angeschlossen ist (pmset -g batt im
 *   Bericht); vor dem Start keine zweite Zweitinstanz und kein Modelllauf parallel läuft (uptime im Bericht); die Engine verify ok meldet; Zeiten im Worker mit performance.now()
 *   und im Treiber als Wanduhr erfasst sind; der Spitzenspeicher als Maximum der RSS-Summe aller Prozesse der Zweitinstanz (jede Sekunde per ps, minus Ruhewert vor dem Lauf)
 *   vorliegt; und die Kontrollproben des Bewerters bestanden sind (Wahrheit gegen sich selbst = 1,0; Wahrheit mit vertauschten Namen = 1,0; alles einem Sprecher = Anteil des
 *   häufigsten Sprechers; Zufallslabels deutlich darunter, CORE-TEST-20). Ein abgebrochener oder gestorbener Lauf zählt bei K6 als Absturz, sonst als ungültig und wird wiederholt.
 *
 * ══ Ende des Messvertrags ══
 *
 * Modi (`--modus`): `ladeprobe` (Aufgabe 3), `sprechertrennung` (Aufgabe 4; `--konfig all|<schritt>-<gerät>[,…]`, `--korpus K1,K2,...`, `--zusatz`),
 * `mikrofon` (Aufgabe 10, Schritt 5; künstliches Mikrofon aus einer Korpusdatei über EXTRA_ARGS, `--datei C10`, `--verarbeitung browser,off`),
 * `live` (Aufgabe 11; künstliches Mikrofon aus `L1.wav` über EXTRA_ARGS wie bei `mikrofon`; `--modell asr-base,asr-small`, `--datei L1`, `--aufwaermen <Sek>` (Vorgabe 20: Schalter an, Panel-Aufwärmen, dann Wartezeit vor dem Aufnahmestart; 0 = ohne); je Modell eine Aufnahme mit Live-Text, 90. Perzentil
 * von (Text bereit − Phrasenende) auf der Audio-Uhr der Aufnahme (`arrivedSec`; die Uhr des Workers, `readyAudioSec`, steht still, solange die Erkennung ihn blockiert, und bleibt nur Vergleichswert), Aussetzer laut Vertrag über `ffprobe` und Frame-Abstände, WER des Live-Textes nur berichtet),
 * `importspeicher` (Welle 34; `--minuten 30|90|180`, ein Prozess je Länge): Spitzenspeicher des Import-Dekodierens (`decodeToMono`-Weg) für Stereo-AAC dieser Länge, RSS-Summe minus Ruhewert, Kontrollprobe auf Länge und Kanäle.
 * `stufe1` (Aufgabe 9; Matrix: `--asr asr-small:wasm,asr-small-webgpu:webgpu` auf `--korpus K1` mit WER und Echtzeitfaktor; voll: `--voll --asr <id>:<gerät> --korpus K5,K6`). Ausgabe je Lauf als JSON unter
 * `$PD_MESS_DIR` (Vorgabe `~/.cache/protocol-droid-messung/`). Spätere Modi (`stufe1`, `live`) kommen mit ihren Aufgaben dazu.

 *
 * Aufruf (der Messlauf startet die Instanz; Lock davor, Rezept wie `gui-smoke.ts`; Umgebung `SMOKE_ARGS` reicht den Modus durch):
 *
 *   REPO=protocol-droid PORT=9395 SMOKE_ARGS="--messung ladeprobe" \
 *     python3 ~/.claude/hooks/obsidian-cdp-lock.py acquire --label protocol-droid --intent "Ladeprobe" --exclusive focus --port 9395 --ttl 600 --warten 540 \
 *     && ../../tools/obsidian-cdp/messlauf.sh
 *
 * `gui-smoke.ts` übergibt bei `--messung <modus>` an diesen Treiber (`npm run messung -- --modus <modus> --port <port>`).
 *
 * Netz-Protokoll: eine zweite, eigene CDP-Verbindung (`NetLog`) hängt sich per `Target.setAutoAttach` (flatten, wartend) an jeden Worker der
 * Seite, schaltet dort `Network` ein und schreibt jede Anfrage mit. Kontrolle (CORE-TEST-08): ein Wegwerf-Worker lädt per `import()` eine Datei
 * vom Asset-Server; das Protokoll muss diese Anfrage mit der Worker-Sitzung zeigen, sonst misst es nichts.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { cwd } from "node:process";

import { createBilanz, parseArgs, runDriver } from "../../../tools/obsidian-cdp/bilanz.js";
import { Cdp, attachTo, bereiteInstanzVor, requireVisible } from "../../../tools/obsidian-cdp/cdp.js";
import { requireEigenerBuild } from "../../../tools/obsidian-cdp/vault.js";
import { speakerTimeAccuracy, type ScoredTurn } from "../src/vendor/code-kit/diarization-score.js";
import { ASR_MODELS, DEFAULT_DIARIZE, type AsrModel } from "../src/vendor/kit-app/protocol-droid/core/engine-manifest.js";
import { starteServer } from "./asset-server.js";
import { NetLog } from "./netlog.js";
import { perzentil, wer } from "./wer.js";

const REPO_NAME = "protocol-droid";
const PLUGIN_ID = "protocol-droid";
const REPO_ROOT = cwd();
const q = (s: unknown): string => JSON.stringify(s);
const P = `app.plugins.plugins[${q(PLUGIN_ID)}]`;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const CORPUS = process.env.PD_CORPUS_DIR ?? join(homedir(), ".cache/protocol-droid-corpus/v1");

const MESS_DIR = process.env.PD_MESS_DIR ?? join(homedir(), ".cache/protocol-droid-messung");
const UD = process.env.UD ?? "/tmp/obs-test-protocol-droid-smoke";

const PUNKTE_LADEPROBE = [
  "plugin-geladen",
  "assets-geladen",
  "pruefsumme-gegenprobe",
  "worker-startet",
  "segmentierung-form",
  "netz-kontrolle-sieht-worker",
  "pd-worker-sitzung-erfasst",
  "worker-ohne-anfragen",
  "pd-worker-ohne-node",
  "kein-cdn-oder-hf",
] as const;

/** 16-kHz-Samples [vonSek, bisSek) aus einer 16-bit-Mono-WAV des Korpus. */
function lesePcm(id: string, vonSek: number, bisSek: number): Float32Array {
  const wav = readFileSync(join(CORPUS, `${id}.wav`));
  const von = Math.floor(vonSek * 16000);
  const n = Math.floor((bisSek - vonSek) * 16000);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = wav.readInt16LE(44 + 2 * (von + i)) / 32768;
  return out;
}

const base64 = (f: Float32Array): string => Buffer.from(f.buffer, f.byteOffset, f.byteLength).toString("base64");

/* ── Ladeprobe ─────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

async function ladeprobe(port: number): Promise<void> {
  const bilanz = createBilanz({ punkte: PUNKTE_LADEPROBE });
  const { record } = bilanz;
  const server = await starteServer();
  const netlog = await NetLog.verbinde(port, REPO_NAME);
  const cdp0 = await attachTo("workspace", port, REPO_NAME);
  if (!cdp0) throw new Error(`Kein Obsidian-Hauptfenster auf Port ${port} für Vault „${REPO_NAME}“.`);
  const cdp: Cdp = cdp0;
  const warnungen: string[] = [];
  try {
    await requireVisible(cdp, { vordergrund: "nie" });
    const klar = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" });
    console.log(`  (${klar.hinweis})`);
    const vaultInfo = await cdp.evaluate<{ basePath: string; configDir: string }>(`return { basePath: app.vault.adapter.basePath, configDir: app.vault.configDir };`);
    requireEigenerBuild(join(vaultInfo.basePath, vaultInfo.configDir, "plugins", PLUGIN_ID, "main.js"), join(REPO_ROOT, "main.js"), (m) => warnungen.push(m));
    const geladen = await cdp.evaluate<boolean>(`return Boolean(${P}) && Boolean(${P}.rebuildEngine);`);
    record("plugin-geladen", geladen, klar.hinweis);
    if (!geladen) { for (const n of PUNKTE_LADEPROBE) if (n !== "plugin-geladen") bilanz.unmeasured(n, "Plugin nicht geladen"); return; }

    const von = netlog.eintraege.length;
    const assets = `${server.base}/assets`;
    await cdp.evaluate(`
      const p = ${P};
      await caches.delete("protocol-droid-engines");
      p.settings.assetBaseUrl = ${q(assets)};
      const eng = p.rebuildEngine();
      window.__pdJob = { fertig: false };
      (async () => {
        const t = {}; let s = performance.now();
        const ac = new AbortController();
        await eng.download(["runtime", "diarization"], () => {}, ac.signal);
        t.downloadMs = performance.now() - s;
        t.statusRuntime = await eng.status("runtime"); t.statusDiarization = await eng.status("diarization");
        window.__pdJob.t = t;
        s = performance.now();
        await eng.ensure(["runtime", "diarization"]);
        t.ensureMs = performance.now() - s;
        s = performance.now();
        const bin = atob(${q(base64(lesePcm("K1", 60, 70)))});
        const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const pcm = new Float32Array(bytes.buffer);
        const r = await eng.probeSegmentation(pcm);
        t.probeMs = performance.now() - s; t.workerMs = r.timingsMs;
        window.__pdJob.shape = r.shape;
      })().then(() => { window.__pdJob.fertig = true; }, (e) => { window.__pdJob.fehler = String(e && e.message || e); window.__pdJob.fertig = true; });
      return true;
    `);
    let job: { fertig: boolean; fehler?: string; shape?: number[]; t?: Record<string, unknown> } = { fertig: false };
    const frist = Date.now() + 240_000;
    while (Date.now() < frist) {
      job = await cdp.evaluate(`return window.__pdJob;`);
      if (job.fertig) break;
      await sleep(1000);
    }
    console.log(`  Job: ${q(job)}`);
    const t = job.t ?? {};
    const komplett = t.statusRuntime === "complete" && t.statusDiarization === "complete";
    record("assets-geladen", komplett, `download ${Math.round(Number(t.downloadMs))} ms, Status ${q([t.statusRuntime, t.statusDiarization])}`);
    record("worker-startet", job.fertig && job.fehler === undefined && t.ensureMs !== undefined, `ensure ${Math.round(Number(t.ensureMs))} ms${job.fehler ? `, Fehler ${job.fehler}` : ""}`);
    const shape = job.shape ?? [];
    record("segmentierung-form", shape.length === 3 && shape[0] === 1 && shape[2] === 7, `Form ${q(shape)} (F=${shape[1]}), Aufruf ${Math.round(Number((t.workerMs as { totalMs?: number } | undefined)?.totalMs))} ms`);

    // Der pd-worker lebt noch (Leerlauffrist 5 min): seine Sitzung eindeutig an `name` erkennen und von innen befragen (vor der Gegenprobe, die den Host neu baut).
    const blobSitzungen = [...netlog.sitzungen.entries()].filter(([, v]) => v.startsWith("worker:blob:")).map(([id]) => id);
    const namen = new Map<string, string>();
    for (const id of blobSitzungen) namen.set(id, String(await netlog.evaluate(id, "self.name")));
    const pdSitzungen = blobSitzungen.filter((id) => namen.get(id) === "pd-worker");
    record("pd-worker-sitzung-erfasst", pdSitzungen.length === 1, `Worker-Sitzungen ${q([...namen.values()])}`);
    let knoten = "keine pd-worker-Sitzung";
    let ohneNode = false;
    const pdId = pdSitzungen[0];
    if (pdId !== undefined) {
      const innen = (await netlog.evaluate(pdId, `(async () => {
        const probe = (f) => { try { return String(f()); } catch (e) { return "wirft: " + (e && e.message || e); } };
        return {
          typeofProcess: typeof process, typeofModule: typeof module,
          require: probe(() => require("node:https")),
          worker: probe(() => new Worker("blob:x")),
          fetch: await fetch("https://example.invalid/").then(() => "geht", (e) => "wirft: " + (e && e.message || e)),
        };
      })()`)) as { typeofProcess: string; typeofModule: string; require: string; worker: string; fetch: string };
      knoten = q(innen);
      ohneNode = innen.typeofProcess === "undefined" && innen.typeofModule === "undefined" && /kein Netz \(require\)/.test(innen.require) && /kein Netz/.test(innen.worker) && /kein Netz/.test(innen.fetch);
    }
    record("pd-worker-ohne-node", ohneNode, knoten);

    // Gegenprobe Prüfsumme: einen Cache-Eintrag verfälschen, der Host muss mit dem Dateinamen ablehnen und den Eintrag entfernen (CORE-TEST-08/20).
    const gegen = await cdp.evaluate<{ abgelehnt: boolean; meldung: string; entfernt: boolean }>(`
      const p = ${P};
      const cache = await caches.open("protocol-droid-engines");
      const keys = await cache.keys();
      const modell = keys.find((k) => k.url.endsWith("pyannote-segmentation-3.0--onnx--model.onnx"));
      if (!modell) return { abgelehnt: false, meldung: "kein Modell im Cache", entfernt: false };
      const alt = await (await cache.match(modell)).arrayBuffer();
      const kaputt = new Uint8Array(alt.slice(0)); kaputt[100] = (kaputt[100] + 1) % 256;
      await cache.put(modell, new Response(kaputt));
      const eng = p.rebuildEngine();
      let meldung = "";
      try { await eng.ensure(["runtime", "diarization"]); } catch (e) { meldung = String(e && e.message || e); }
      const entfernt = (await cache.match(modell)) === undefined;
      await cache.put(modell, new Response(alt));
      return { abgelehnt: /checksum mismatch/.test(meldung) && /pyannote-segmentation-3.0--onnx--model.onnx/.test(meldung), meldung, entfernt };
    `);
    record("pruefsumme-gegenprobe", gegen.abgelehnt && gegen.entfernt, `${gegen.meldung}; Eintrag danach entfernt: ${gegen.entfernt}`);

    // Kontrolle des Protokolls: ein ungeschützter Wegwerf-Worker holt per import() eine Datei vom Server und hat Node.
    await cdp.evaluate(`
      const url = URL.createObjectURL(new Blob([${q(`import(${q(`${server.base}/kontrolle.mjs`)}).catch(() => {});`)}], { type: "text/javascript" }));
      window.__pdKontrolle = new Worker(url, { type: "module", name: "kontrolle" });
      return true;
    `);
    await sleep(2000);
    const nachher = netlog.eintraege.slice(von);
    const kontrolle = nachher.find((e) => e.url.endsWith("/kontrolle.mjs"));
    record("netz-kontrolle-sieht-worker", kontrolle !== undefined && kontrolle.sitzung.startsWith("worker"), kontrolle ? `Anfrage in Sitzung ${kontrolle.sitzung}` : "Anfrage des Kontroll-Workers nicht protokolliert");

    // Anfragen aus Worker-Sitzungen außer der Kontrolle (und dem eigenen Blob-Skript): keine. WebSocket/WebTransport zählen mit.
    const vomWorker = nachher.filter((e) => e.sitzung.startsWith("worker") && !e.url.endsWith("/kontrolle.mjs") && !e.url.startsWith("blob:") && !e.url.startsWith("data:"));
    record("worker-ohne-anfragen", pdSitzungen.length === 1 && vomWorker.length === 0, `pd-worker-Sitzung ${pdSitzungen.length}, Anfragen aus Workern ${q(vomWorker.map((e) => e.url))}`);
    const verboten = netlog.eintraege.filter((e) => /cdn\.jsdelivr\.net|huggingface\.co|unpkg\.com|\.invalid/.test(e.url));
    record("kein-cdn-oder-hf", verboten.length === 0, `Anfragen im CDP-Protokoll ${netlog.eintraege.length} (seit Start ${nachher.length}); verbotene ${verboten.length}. Hauptbeleg für „nur nach Klick, nur vom Release“ ist das Chromium-Net-Log (EXTRA_ARGS --log-net-log), das auch requestUrl sieht; CDP sieht requestUrl nicht.`);
    console.log("  Anfragen seit Start (gekürzt):");
    for (const e of nachher.slice(0, 40)) console.log(`   ${e.sitzung.slice(0, 20)} ${e.methode} ${e.url.slice(0, 110)}`);
  } finally {
    try { await cdp.evaluate(`try { ${P}?.engine?.dispose(); window.__pdKontrolle?.terminate(); } catch {} return true;`); } catch { /* Fenster weg */ }
    cdp.close();
    netlog.close();
    server.schliesse();
  }
  for (const w of warnungen) console.log(`  ⚠ ${w}`);
  bilanz.abschluss();
}

/* ── Sprechertrennung (Aufgabe 4) ──────────────────────────────────────────────────────────────────────────────────────────── */

interface Konfig { name: string; stepSec: 1 | 2.5; device: "wasm" | "webgpu" }
// Reihenfolge nur zur Planung der Läufe (die schnell erwarteten zuerst); die Menge der vier Konfigurationen steht im Messvertrag.
const KONFIGS: Konfig[] = [
  { name: "2.5-webgpu", stepSec: 2.5, device: "webgpu" },
  { name: "1.0-webgpu", stepSec: 1, device: "webgpu" },
  { name: "2.5-wasm", stepSec: 2.5, device: "wasm" },
  { name: "1.0-wasm", stepSec: 1, device: "wasm" },
];
const CLUSTERING = { threshold: 0.7045654963945799, minClusterSize: 12 };

interface Truth { id: string; lang: string; durationSec: number; speakers: string[]; segments: { start: number; end: number; speaker: string }[] }

const sh = (cmd: string, args: string[]): string => { try { return execFileSync(cmd, args, { encoding: "utf8" }).trim(); } catch (e) { return `FEHLER ${String(e).slice(0, 120)}`; } };

/** Summe der RSS (MB) aller Prozesse der Zweitinstanz: Hauptprozess (Profil im Kommandozeilen-Argument) samt allen Nachfahren (Renderer, GPU, Dienste;
 *  die Hilfsprozesse tragen das Argument nicht, gemessen 2026-11-03: nur der Hauptprozess, 198 MB). */
function rssSummeMb(): number {
  const rows = sh("ps", ["-axo", "pid=,ppid=,rss=,command="]).split("\n").map((l) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l);
    return m ? { pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]), cmd: m[4] ?? "" } : null;
  }).filter((r): r is { pid: number; ppid: number; rss: number; cmd: string } => r !== null);
  const dabei = new Set(rows.filter((r) => r.cmd.includes(`user-data-dir=${UD}`)).map((r) => r.pid));
  for (let rund = 0; rund < 8; rund++) for (const r of rows) if (dabei.has(r.ppid)) dabei.add(r.pid);
  return rows.filter((r) => dabei.has(r.pid)).reduce((n, r) => n + r.rss, 0) / 1024;
}

/** Andere Obsidian-Instanzen mit Debug-Port (außer unserer): laufende Zweitinstanzen stören die Zeitmessung. */
function fremdeInstanzen(port: number): string[] {
  return sh("ps", ["-axo", "pid=,command="]).split("\n")
    .filter((l) => /Obsidian\.app\/Contents\/MacOS\/Obsidian /.test(l) && /remote-debugging-port=\d+/.test(l) && !l.includes(`remote-debugging-port=${port}`))
    .map((l) => l.trim().slice(0, 140));
}

function pruefeKorpus(ids: string[]): { ok: boolean; abweichend: string[] } {
  const sums = new Map<string, string>();
  for (const line of readFileSync(join(CORPUS, "SHA256SUMS"), "utf8").split("\n")) {
    const m = /^([0-9a-f]{64})\s+(.+)$/.exec(line.trim());
    if (m?.[1] && m[2]) sums.set(m[2], m[1]);
  }
  const abweichend: string[] = [];
  for (const id of ids) {
    for (const f of [`${id}.wav`, `${id}.truth.json`]) {
      const h = createHash("sha256").update(readFileSync(join(CORPUS, f))).digest("hex");
      if (sums.get(f) !== h) abweichend.push(f);
    }
  }
  return { ok: abweichend.length === 0, abweichend };
}

function lcg(seed: number): () => number {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 0x100000000; };
}

/** Kontrollproben des Bewerters an dieser Wahrheit (CORE-TEST-20). */
function kontrollproben(truth: Truth): { ok: boolean; selbst: number; vertauscht: number; einSprecher: number; erwartetEinSprecher: number; zufall: number } {
  const ref: ScoredTurn[] = truth.segments.map((x) => ({ start: x.start, end: x.end, speaker: x.speaker }));
  const selbst = speakerTimeAccuracy(ref, ref).accuracy;
  const rename = new Map(truth.speakers.map((sp, i) => [sp, truth.speakers[(i + 1) % truth.speakers.length] ?? sp]));
  const vertauscht = speakerTimeAccuracy(ref, ref.map((t) => ({ ...t, speaker: rename.get(t.speaker) ?? t.speaker }))).accuracy;
  const einSprecher = speakerTimeAccuracy(ref, [{ start: 0, end: truth.durationSec, speaker: "X" }]).accuracy;
  // Erwartung unabhängig: größter Sprecher-Anteil an der Sprechzeit (grob, ohne Kragen; Toleranz 0,03)
  const dauer = new Map<string, number>(); let gesamt = 0;
  for (const t of ref) { const d = t.end - t.start; dauer.set(t.speaker, (dauer.get(t.speaker) ?? 0) + d); gesamt += d; }
  const erwartetEinSprecher = Math.max(...dauer.values()) / gesamt;
  const rnd = lcg(42); const zufallRef: ScoredTurn[] = [];
  for (let t = 0; t < truth.durationSec; t += 1) zufallRef.push({ start: t, end: t + 1, speaker: `R${Math.floor(rnd() * truth.speakers.length)}` });
  const zufall = speakerTimeAccuracy(ref, zufallRef).accuracy;
  const ok = selbst === 1 && vertauscht === 1 && Math.abs(einSprecher - erwartetEinSprecher) < 0.03 && zufall < 0.7;
  return { ok, selbst, vertauscht, einSprecher, erwartetEinSprecher, zufall };
}

async function sprechertrennung(port: number, args: ReturnType<typeof parseArgs>): Promise<void> {
  const konfigArg = args.value("konfig") ?? "all";
  const namen = konfigArg.split(",");
  const konfigs = konfigArg === "all" ? KONFIGS : namen.map((n) => KONFIGS.find((k) => k.name === n)).filter((k): k is Konfig => k !== undefined);
  if (konfigs.length === 0) throw new Error(`Unbekannte --konfig „${konfigArg}“ (bekannt: all, ${KONFIGS.map((k) => k.name).join(", ")})`);
  const korpus = (args.value("korpus") ?? "K1,K2,K3,K4,K5").split(",").filter(Boolean);
  const zusatz = args.has("zusatz");
  mkdirSync(MESS_DIR, { recursive: true });

  // Gültigkeit vor dem Start
  const korpusPruefung = pruefeKorpus(korpus);
  const pmset = sh("pmset", ["-g", "batt"]);
  const netzteil = /AC Power/.test(pmset);
  const prozent = Number(/(\d+)%/.exec(pmset)?.[1] ?? 0);
  const uptime = sh("uptime", []);
  const fremde = fremdeInstanzen(port);
  console.log(`  Korpus ${korpusPruefung.ok ? "ok" : `ABWEICHEND ${q(korpusPruefung.abweichend)}`}; ${pmset.split("\n")[0]} / ${pmset.split("\n")[1]?.trim().slice(0, 60) ?? ""}; ${uptime}; fremde Instanzen ${fremde.length}`);
  if (!korpusPruefung.ok) throw new Error(`Korpusdateien tragen nicht die Prüfsummen aus SHA256SUMS: ${korpusPruefung.abweichend.join(", ")}`);
  if (!netzteil) throw new Error("Kein Netzteil angeschlossen (pmset): Lauf wäre ungültig; Johannes fragen (Memory strom-vor-modell-last).");

  const server = await starteServer();
  const cdp0 = await attachTo("workspace", port, REPO_NAME);
  if (!cdp0) throw new Error(`Kein Obsidian-Hauptfenster auf Port ${port} für Vault „${REPO_NAME}“.`);
  const cdp: Cdp = cdp0;
  const kopierte: string[] = [];
  const bilanz = createBilanz({ punkte: ["plugin-geladen", "laeufe-gueltig"] as const });
  const ergebnisse: Record<string, unknown>[] = [];
  try {
    // Vertrag: Zweitinstanz im Vordergrund. `PD_VORDERGRUND=nehmen` holt das Fenster dafür nach vorn (Lock `--exclusive focus`); ohne den Schalter bleibt es, wie es ist, und die Lücken tragen ihren `visibilityState`.
    await requireVisible(cdp, { vordergrund: process.env["PD_VORDERGRUND"] === "nehmen" ? "nehmen" : "nie" });
    const klar = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" });
    const vaultInfo = await cdp.evaluate<{ basePath: string; configDir: string; version: string }>(`return { basePath: app.vault.adapter.basePath, configDir: app.vault.configDir, version: navigator.userAgent };`);
    requireEigenerBuild(join(vaultInfo.basePath, vaultInfo.configDir, "plugins", PLUGIN_ID, "main.js"), join(REPO_ROOT, "main.js"), () => undefined);
    bilanz.record("plugin-geladen", await cdp.evaluate<boolean>(`return Boolean(${P}) && Boolean(${P}.audioInput);`), klar.hinweis);
    const commit = sh("git", ["rev-parse", "--short", "HEAD"]);

    // Audio in den Staging-Vault legen: so läuft der echte Weg (Vault lesen, Web Audio dekodieren) und der Treiber muss keine 230 MB durch CDP schicken.
    const vaultDir = join(vaultInfo.basePath, "Messung");
    mkdirSync(vaultDir, { recursive: true });
    for (const id of korpus) { copyFileSync(join(CORPUS, `${id}.wav`), join(vaultDir, `${id}.wav`)); kopierte.push(join(vaultDir, `${id}.wav`)); }
    await cdp.evaluate(`${P}.settings.assetBaseUrl = ${q(`${server.base}/assets`)}; await caches.delete("protocol-droid-engines"); return true;`);
    await cdp.evaluate(`
      const eng = ${P}.rebuildEngine();
      await eng.download(["runtime", "diarization"], () => {}, new AbortController().signal);
      return true;
    `);

    for (const k of konfigs) {
      for (const id of korpus) {
        const truth = JSON.parse(readFileSync(join(CORPUS, `${id}.truth.json`), "utf8")) as Truth;
        const kontrolle = kontrollproben(truth);
        const numSpeakers = zusatz ? truth.speakers.length : undefined;
        const lauf = `${id}-${k.name}${zusatz ? "-zusatz" : ""}`;
        // vor dem Start: keine fremde Instanz (bis 30 min warten), Ruhewert des Speichers
        const bis = Date.now() + 30 * 60_000;
        let fremdeStart = fremdeInstanzen(port);
        while (fremdeStart.length > 0 && Date.now() < bis) { console.log(`  warte auf ${fremdeStart.length} fremde Zweitinstanz(en) …`); await sleep(30_000); fremdeStart = fremdeInstanzen(port); }
        // Ruhewert nach dem Freigeben des vorigen Workers (sonst steckt dessen Speicher im „Ruhewert“ des nächsten Laufs).
        await cdp.evaluate(`try { ${P}.engine?.dispose(); } catch {} window.__pdLauf = undefined; return true;`);
        await sleep(3000);
        const ruhe = [rssSummeMb(), rssSummeMb(), rssSummeMb()].sort((a, b) => a - b)[1] ?? 0;
        const loadStart = sh("uptime", []);
        console.log(`▶ ${lauf}: ${truth.durationSec} s, ${truth.speakers.length} Sprecher (Kontrollproben ${kontrolle.ok ? "ok" : "ROT"})`);
        const start = Date.now();
        await cdp.evaluate(`
          const p = ${P};
          const eng = p.rebuildEngine();
          window.__pdLauf = { fertig: false, fortschritt: {} };
          (async () => {
            const L = window.__pdLauf;
            const t0 = performance.now();
            await eng.ensure(["runtime", "diarization"]);
            L.ensureMs = performance.now() - t0;
            const t1 = performance.now();
            const audio = await p.audioInput.readMeetingAudio([${q(`Messung/${id}.wav`)}]);
            L.decodeMs = performance.now() - t1; L.audioSec = audio.pcm.length / 16000;
            const t2 = performance.now();
            const r = await eng.diarize(audio.pcm, { stepSec: ${k.stepSec}, embeddingDevice: ${q(k.device)}, clustering: ${q({ ...CLUSTERING, ...(numSpeakers ? { numSpeakers } : {}) })} }, (pr) => { L.fortschritt = { stage: pr.stage, done: pr.done, total: pr.total }; });
            L.diarizeMs = performance.now() - t2; L.turns = r.turns; L.timingsMs = r.timingsMs;
          })().then(() => { window.__pdLauf.fertig = true; }, (e) => { window.__pdLauf.fehler = String(e && e.message || e); window.__pdLauf.fertig = true; });
          return true;
        `);
        let spitze = ruhe;
        let status: { fertig: boolean; fehler?: string; fortschritt?: { stage: string; done: number; total: number }; decodeMs?: number; diarizeMs?: number; ensureMs?: number; audioSec?: number; turns?: { start: number; end: number; speaker: number }[]; timingsMs?: Record<string, number> } = { fertig: false };
        let letzteAusgabe = 0; let absturz: string | null = null;
        const frist = Date.now() + 4 * 3600_000;
        while (Date.now() < frist) {
          const rss = rssSummeMb(); if (rss > spitze) spitze = rss;
          try { status = await cdp.evaluate(`return window.__pdLauf;`); } catch (e) { absturz = `Renderer nicht erreichbar: ${String(e).slice(0, 160)}`; break; }
          if (status.fertig) break;
          if (Date.now() - letzteAusgabe > 60_000) { letzteAusgabe = Date.now(); console.log(`   ${Math.round((Date.now() - start) / 1000)} s · ${q(status.fortschritt)} · RSS ${Math.round(rss)} MB`); }
          await sleep(1000);
        }
        const wallMs = Date.now() - start;
        const fremdeEnde = fremdeInstanzen(port);
        const gueltig = absturz === null && status.fertig && status.fehler === undefined && kontrolle.ok && korpusPruefung.ok && netzteil && fremdeStart.length === 0 && fremdeEnde.length === 0;
        let score: ReturnType<typeof speakerTimeAccuracy> | null = null;
        if (status.turns) {
          const hyp: ScoredTurn[] = status.turns.map((t) => ({ start: t.start, end: t.end, speaker: `P${t.speaker}` }));
          score = speakerTimeAccuracy(truth.segments.map((x) => ({ start: x.start, end: x.end, speaker: x.speaker })), hyp);
        }
        const ergebnis = {
          lauf, korpus: id, konfig: k.name, zusatzSprecherzahl: numSpeakers ?? null, gueltig, absturz, fehler: status.fehler ?? null, plugin: commit, gemessenUm: new Date().toISOString(), obsidian: vaultInfo.version.match(/Obsidian\/[\d.]+/)?.[0] ?? vaultInfo.version.slice(0, 80),
          audioSec: status.audioSec ?? null, wallMs, ensureMs: status.ensureMs ?? null, decodeMs: status.decodeMs ?? null, diarizeMs: status.diarizeMs ?? null,
          dekodierenBisErgebnisMs: status.decodeMs !== undefined && status.diarizeMs !== undefined ? Math.round(status.decodeMs + status.diarizeMs) : null, workerTimingsMs: status.timingsMs ?? null,
          quote: score?.accuracy ?? null, score, sprecherHypothese: status.turns ? new Set(status.turns.map((t) => t.speaker)).size : null, sprecherReferenz: truth.speakers.length, turns: status.turns?.length ?? null, turnsListe: status.turns ?? null,
          spitzeRssMb: Math.round(spitze), ruheRssMb: Math.round(ruhe), spitzeNettoMb: Math.round(spitze - ruhe),
          validity: { korpusPruefsummen: korpusPruefung.ok, pmsetNetzteil: netzteil, pmset: pmset.split("\n").slice(0, 2).join(" | "), batterieProzent: prozent, uptimeStart: loadStart, uptimeEnde: sh("uptime", []), fremdeInstanzenStart: fremdeStart, fremdeInstanzenEnde: fremdeEnde, engineVerify: status.ensureMs !== undefined, kontrollproben: kontrolle },
        };
        writeFileSync(join(MESS_DIR, `${lauf}-${commit}-${port}-${Date.now()}.json`), JSON.stringify(ergebnis, null, 1));
        ergebnisse.push(ergebnis);
        console.log(`  ${gueltig ? "gültig" : "UNGÜLTIG"} · Quote ${score ? score.accuracy.toFixed(4) : "–"} · Sprecher ${ergebnis.sprecherHypothese}/${truth.speakers.length} · Dekodieren bis Ergebnis ${((Number(status.decodeMs) + Number(status.diarizeMs)) / 60000).toFixed(1)} min (Dekodieren ${(Number(status.decodeMs) / 1000).toFixed(1)} s, Wanduhr gesamt ${(wallMs / 60000).toFixed(1)} min) · Spitze ${ergebnis.spitzeNettoMb} MB netto${status.fehler ? ` · Fehler ${status.fehler}` : ""}${absturz ? ` · ${absturz}` : ""}`);
        if (absturz) throw new Error(`Lauf ${lauf} abgestürzt: ${absturz}`);
      }
    }
    const ungueltig = ergebnisse.filter((e) => e.gueltig !== true).map((e) => String(e.lauf));
    bilanz.record("laeufe-gueltig", ungueltig.length === 0, ungueltig.length === 0 ? `${ergebnisse.length} Läufe gültig, JSON unter ${MESS_DIR}` : `ungültig: ${ungueltig.join(", ")}`);
  } finally {
    try { await cdp.evaluate(`try { ${P}?.engine?.dispose(); } catch {} return true;`); } catch { /* Fenster weg */ }
    cdp.close();
    server.schliesse();
    for (const f of kopierte) { try { rmSync(f); } catch { /* weg */ } }
    void existsSync;
  }
  bilanz.abschluss();
}

/* ── Stufe 1: Spracherkennung (Aufgabe 9) ─────────────────────────────────────────────────────────────────────────────────── */

interface AsrKonfig { model: AsrModel; device: "wasm" | "webgpu" }

function asrKonfigs(arg: string): AsrKonfig[] {
  return arg.split(",").filter(Boolean).map((e) => {
    const [id, device] = e.split(":");
    const model = ASR_MODELS.find((m) => m.id === id);
    if (!model || (device !== "wasm" && device !== "webgpu")) throw new Error(`Unbekannte --asr „${e}“ (Form <menge>:<wasm|webgpu>; bekannt: ${ASR_MODELS.map((m) => m.id).join(", ")})`);
    return { model, device };
  });
}

async function stufe1(port: number, args: ReturnType<typeof parseArgs>): Promise<void> {
  const voll = args.has("voll");
  const konfigs = asrKonfigs(args.value("asr") ?? "asr-small:wasm");
  const korpus = (args.value("korpus") ?? (voll ? "K5" : "K1")).split(",").filter(Boolean);
  mkdirSync(MESS_DIR, { recursive: true });

  const korpusPruefung = pruefeKorpus(korpus);
  const pmset = sh("pmset", ["-g", "batt"]);
  const netzteil = /AC Power/.test(pmset);
  const prozent = Number(/(\d+)%/.exec(pmset)?.[1] ?? 0);
  const fremde = fremdeInstanzen(port);
  console.log(`  Korpus ${korpusPruefung.ok ? "ok" : `ABWEICHEND ${q(korpusPruefung.abweichend)}`}; ${pmset.split("\n")[0]}; ${sh("uptime", [])}; fremde Instanzen ${fremde.length}`);
  if (!korpusPruefung.ok) throw new Error(`Korpusdateien tragen nicht die Prüfsummen aus SHA256SUMS: ${korpusPruefung.abweichend.join(", ")}`);
  if (!netzteil) throw new Error("Kein Netzteil angeschlossen (pmset): Lauf wäre ungültig; Johannes fragen (Memory strom-vor-modell-last).");

  const server = await starteServer();
  const cdp0 = await attachTo("workspace", port, REPO_NAME);
  if (!cdp0) throw new Error(`Kein Obsidian-Hauptfenster auf Port ${port} für Vault „${REPO_NAME}“.`);
  const cdp: Cdp = cdp0;
  const kopierte: string[] = [];
  const bilanz = createBilanz({ punkte: ["plugin-geladen", "laeufe-gueltig"] as const });
  const ergebnisse: Record<string, unknown>[] = [];
  try {
    await requireVisible(cdp, { vordergrund: "nie" });
    const klar = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" });
    const vaultInfo = await cdp.evaluate<{ basePath: string; configDir: string; version: string }>(`return { basePath: app.vault.adapter.basePath, configDir: app.vault.configDir, version: navigator.userAgent };`);
    requireEigenerBuild(join(vaultInfo.basePath, vaultInfo.configDir, "plugins", PLUGIN_ID, "main.js"), join(REPO_ROOT, "main.js"), () => undefined);
    bilanz.record("plugin-geladen", await cdp.evaluate<boolean>(`return Boolean(${P}) && Boolean(${P}.audioInput);`), klar.hinweis);
    const commit = sh("git", ["rev-parse", "--short", "HEAD"]);
    const vaultDir = join(vaultInfo.basePath, "Messung");
    mkdirSync(vaultDir, { recursive: true });
    for (const id of korpus) { copyFileSync(join(CORPUS, `${id}.wav`), join(vaultDir, `${id}.wav`)); kopierte.push(join(vaultDir, `${id}.wav`)); }
    await cdp.evaluate(`${P}.settings.assetBaseUrl = ${q(`${server.base}/assets`)}; await caches.delete("protocol-droid-engines"); return true;`);

    for (const k of konfigs) {
      const sets = voll ? ["runtime", "diarization", k.model.id] : ["runtime", k.model.id];
      await cdp.evaluate(`const eng = ${P}.rebuildEngine(); await eng.download(${q(sets)}, () => {}, new AbortController().signal); return true;`);
      for (const id of korpus) {
        const truth = JSON.parse(readFileSync(join(CORPUS, `${id}.truth.json`), "utf8")) as Truth & { language?: string; lang?: string };
        const sprache = (truth.lang ?? truth.language ?? "de") === "en" ? "en" : "de";
        const lauf = `${voll ? "s1voll" : "asr"}-${id}-${k.model.id}-${k.device}`;
        const bis = Date.now() + 30 * 60_000;
        let fremdeStart = fremdeInstanzen(port);
        while (fremdeStart.length > 0 && Date.now() < bis) { console.log(`  warte auf ${fremdeStart.length} fremde Zweitinstanz(en) …`); await sleep(30_000); fremdeStart = fremdeInstanzen(port); }
        await cdp.evaluate(`try { ${P}.engine?.dispose(); } catch {} window.__pdLauf = undefined; return true;`);
        await sleep(3000);
        const ruhe = [rssSummeMb(), rssSummeMb(), rssSummeMb()].sort((a, b) => a - b)[1] ?? 0;
        const uptimeStart = sh("uptime", []);
        console.log(`▶ ${lauf}: ${truth.durationSec} s (${voll ? "volle Stufe 1" : "nur Spracherkennung"})`);
        const start = Date.now();
        const asrOpts = { language: sprache, device: k.device, modelId: k.model.modelId, dtype: k.model.dtype };
        await cdp.evaluate(`
          const p = ${P};
          const eng = p.rebuildEngine();
          window.__pdLauf = { fertig: false, fortschritt: {} };
          (async () => {
            const L = window.__pdLauf;
            let t = performance.now();
            await eng.ensure(${q(sets)});
            L.ensureMs = performance.now() - t; t = performance.now();
            const audio = await p.audioInput.readMeetingAudio([${q(`Messung/${id}.wav`)}]);
            L.decodeMs = performance.now() - t; L.audioSec = audio.pcm.length / 16000;
            ${voll ? `t = performance.now();
            const d = await eng.diarize(audio.pcm, ${q(DEFAULT_DIARIZE)}, (pr) => { L.fortschritt = { stage: pr.stage, done: pr.done, total: pr.total }; });
            L.diarizeMs = performance.now() - t; L.turns = d.turns.length;` : ""}
            t = performance.now();
            const r = await eng.transcribe(audio.pcm, ${q(asrOpts)}, (pr) => { L.fortschritt = { stage: pr.stage, done: pr.done, total: pr.total }; });
            L.asrMs = performance.now() - t; L.segments = r.segments; L.timingsMs = r.timingsMs;
          })().then(() => { window.__pdLauf.fertig = true; }, (e) => { window.__pdLauf.fehler = String(e && e.message || e); window.__pdLauf.fertig = true; });
          return true;
        `);
        let spitze = ruhe;
        type Status = { fertig: boolean; fehler?: string; fortschritt?: unknown; ensureMs?: number; decodeMs?: number; diarizeMs?: number; asrMs?: number; audioSec?: number; turns?: number; segments?: { start: number; end: number; text: string }[]; timingsMs?: Record<string, number> };
        let status: Status = { fertig: false };
        let letzteAusgabe = 0; let absturz: string | null = null;
        const frist = Date.now() + 6 * 3600_000;
        while (Date.now() < frist) {
          const rss = rssSummeMb(); if (rss > spitze) spitze = rss;
          try { status = await cdp.evaluate<Status>(`return window.__pdLauf;`); } catch (e) { absturz = `Renderer nicht erreichbar: ${String(e).slice(0, 160)}`; break; }
          if (status.fertig) break;
          if (Date.now() - letzteAusgabe > 60_000) { letzteAusgabe = Date.now(); console.log(`   ${Math.round((Date.now() - start) / 1000)} s · ${q(status.fortschritt)} · RSS ${Math.round(rss)} MB`); }
          await sleep(1000);
        }
        const wallMs = Date.now() - start;
        const fremdeEnde = fremdeInstanzen(port);
        const gueltig = absturz === null && status.fertig && status.fehler === undefined && korpusPruefung.ok && netzteil && fremdeStart.length === 0 && fremdeEnde.length === 0;
        const referenz = truth.segments.map((x) => (x as { text?: string }).text ?? "").join(" ");
        const hypothese = (status.segments ?? []).map((x) => x.text).join(" ");
        const w = status.segments ? wer(referenz, hypothese) : null;
        const ergebnis = {
          lauf, korpus: id, asr: k.model.id, geraet: k.device, voll, gueltig, absturz, fehler: status.fehler ?? null, plugin: commit, gemessenUm: new Date().toISOString(),
          obsidian: vaultInfo.version.match(/Obsidian\/[\d.]+/)?.[0] ?? vaultInfo.version, audioSec: status.audioSec ?? null, wallMs, ensureMs: status.ensureMs ?? null, decodeMs: status.decodeMs ?? null,
          diarizeMs: status.diarizeMs ?? null, asrMs: status.asrMs ?? null, echtzeitfaktorAsr: status.asrMs !== undefined && status.audioSec ? status.asrMs / 1000 / status.audioSec : null,
          gesamtMs: status.decodeMs !== undefined ? Math.round(status.decodeMs + (status.diarizeMs ?? 0) + (status.asrMs ?? 0)) : null, workerTimingsMs: status.timingsMs ?? null,
          wer: w?.wer ?? null, werDetail: w, segmente: status.segments?.length ?? null, segmenteListe: status.segments ?? null,
          spitzeRssMb: Math.round(spitze), ruheRssMb: Math.round(ruhe), spitzeNettoMb: Math.round(spitze - ruhe),
          validity: { korpusPruefsummen: korpusPruefung.ok, pmsetNetzteil: netzteil, pmset: pmset.split("\n").slice(0, 2).join(" | "), batterieProzent: prozent, uptimeStart, uptimeEnde: sh("uptime", []), fremdeInstanzenStart: fremdeStart, fremdeInstanzenEnde: fremdeEnde },
        };
        writeFileSync(join(MESS_DIR, `${lauf}-${commit}-${port}-${Date.now()}.json`), JSON.stringify(ergebnis, null, 1));
        ergebnisse.push(ergebnis);
        console.log(`  ${gueltig ? "gültig" : "UNGÜLTIG"} · WER ${w ? w.wer.toFixed(4) : "–"} · ASR ${status.asrMs !== undefined ? (status.asrMs / 1000).toFixed(0) : "–"} s (RTF ${ergebnis.echtzeitfaktorAsr?.toFixed(2) ?? "–"}) · Spitze netto ${Math.round(spitze - ruhe)} MB${status.fehler ? ` · FEHLER ${status.fehler}` : ""}`);
        if (absturz) throw new Error(`Lauf ${lauf} abgestürzt: ${absturz}`);
      }
    }
    const ungueltig = ergebnisse.filter((e) => e["gueltig"] !== true).map((e) => String(e["lauf"]));
    bilanz.record("laeufe-gueltig", ungueltig.length === 0, ungueltig.length === 0 ? `${ergebnisse.length} Läufe gültig, JSON unter ${MESS_DIR}` : `ungültig: ${ungueltig.join(", ")}`);
  } finally {
    try { await cdp.evaluate(`try { ${P}?.engine?.dispose(); } catch {} return true;`); } catch { /* Fenster weg */ }
    cdp.close();
    server.schliesse();
    for (const f of kopierte) { try { rmSync(f); } catch { /* weg */ } }
  }
  bilanz.abschluss();
}

/* ── Mikrofon-Verarbeitung (Aufgabe 10, Schritt 5) ───────────────────────────────────────────────────────────────────────── */

/** Nimmt das künstliche Mikrofon (Datei per `--use-file-for-fake-audio-capture` beim Start der Zweitinstanz) mit und ohne Verarbeitung des Browsers auf und zählt, wie
 *  viel der Sprechzeit die Qualitätsmessung als `noisy` meldet. Feste Regel (Plan): meldet die Vorgabe auf C10 weniger als 50 % der Sprechzeit, ohne Verarbeitung aber
 *  mindestens 80 %, schaltet das Plugin die Verarbeitung für Besprechungen aus. */
async function mikrofon(port: number, args: ReturnType<typeof parseArgs>): Promise<void> {
  const datei = args.value("datei") ?? "C10";
  const modi = (args.value("verarbeitung") ?? "browser,off").split(",").filter((m): m is "browser" | "off" => m === "browser" || m === "off");
  const truth = JSON.parse(readFileSync(join(CORPUS, `${datei}.truth.json`), "utf8")) as Truth;
  mkdirSync(MESS_DIR, { recursive: true });
  const pmset = sh("pmset", ["-g", "batt"]);
  const netzteil = /AC Power/.test(pmset);
  if (!netzteil) throw new Error("Kein Netzteil angeschlossen (pmset): Johannes fragen (Memory strom-vor-modell-last).");
  // Gültigkeit wie im Vertrag: Prüfsumme der gespielten Datei, keine Fremdinstanz am Anfang und Ende, Last und Netzteil im JSON.
  const korpusPruefung = pruefeKorpus([datei]);
  if (!korpusPruefung.ok) throw new Error(`Korpusdatei ${datei} trägt nicht die Prüfsumme aus SHA256SUMS: ${korpusPruefung.abweichend.join(", ")}`);
  const fremdeStart = fremdeInstanzen(port);
  const uptimeStart = sh("uptime", []);
  const server = await starteServer();
  const cdp0 = await attachTo("workspace", port, REPO_NAME);
  if (!cdp0) throw new Error(`Kein Obsidian-Hauptfenster auf Port ${port} für Vault „${REPO_NAME}“.`);
  const cdp: Cdp = cdp0;
  const bilanz = createBilanz({ punkte: ["plugin-geladen", "laeufe-gueltig"] as const });
  const ergebnisse: Record<string, unknown>[] = [];
  try {
    await requireVisible(cdp, { vordergrund: "nie" });
    const klar = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" });
    const vaultInfo = await cdp.evaluate<{ basePath: string; configDir: string; version: string }>(`return { basePath: app.vault.adapter.basePath, configDir: app.vault.configDir, version: navigator.userAgent };`);
    requireEigenerBuild(join(vaultInfo.basePath, vaultInfo.configDir, "plugins", PLUGIN_ID, "main.js"), join(REPO_ROOT, "main.js"), () => undefined);
    bilanz.record("plugin-geladen", await cdp.evaluate<boolean>(`return Boolean(${P}) && Boolean(${P}.session);`), klar.hinweis);
    const commit = sh("git", ["rev-parse", "--short", "HEAD"]);
    await cdp.evaluate(`${P}.settings.assetBaseUrl = ${q(`${server.base}/assets`)}; await caches.delete("protocol-droid-engines"); return true;`);
    await cdp.evaluate(`const eng = ${P}.rebuildEngine(); await eng.download(["runtime", "vad"], () => {}, new AbortController().signal); await ${P}.refreshVadReady(); ${P}.settings.modelVad = true; return true;`);
    const vadBereit = await cdp.evaluate<boolean>(`return ${P}.vadComplete === true;`);
    for (const modus of modi) {
      const lauf = `mikrofon-${datei}-${modus}`;
      console.log(`▶ ${lauf}: ${truth.durationSec} s Aufnahme, Modell-VAD ${vadBereit ? "an" : "AUS (Set fehlt)"}`);
      await cdp.evaluate(`
        const p = ${P};
        p.settings.micProcessing = ${q(modus)};
        const M = window.__pdMic = { frames: 0, speaking: 0, noisy: 0, vadFrames: 0, snr: [], zustand: [], fehler: null, ende: null, vadBloecke: 0, angehaengt: new WeakSet() };
        // Kontrollprobe (CORE-TEST-08): kommt überhaupt PCM beim Strom der Modell-VAD an? Ohne Blöcke entschiede das Energie-Gate, und die Messung gälte einem anderen Pfad.
        window.__pdMicTimer = window.setInterval(() => {
          const en = p.engine;
          if (!en || M.angehaengt.has(en)) return;
          M.angehaengt.add(en);
          const f = en.liveFeed.bind(en); en.liveFeed = (...a) => { M.vadBloecke++; return f(...a); };
        }, 100);
        // Anfangszustand der Sitzung mitschreiben: ein „done“ aus dem Vorlauf darf den Lauf nicht gültig machen (nur der Endzustand nach stop() zählt).
        window.__pdMicUnsub = p.session.subscribe((v) => {
          if (v.model.error) M.fehler = v.model.error;
          if (M.zustand[M.zustand.length - 1] !== v.model.state) M.zustand.push(v.model.state);
          if (v.model.state !== "recording" || !v.quality) return;
          M.frames++;
          if (v.quality.speaking) { M.speaking++; if (v.quality.active.includes("noisy")) M.noisy++; if (typeof v.quality.snrDb === "number") M.snr.push(v.quality.snrDb); }
        });
        p.session.setDraft({ title: "Mikrofon ${datei} ${modus}", announced: false });
        await p.session.startFromDraft();
        return true;
      `);
      await sleep((truth.durationSec + 3) * 1000);
      const m = await cdp.evaluate<{ frames: number; speaking: number; noisy: number; snr: number[]; zustand: string[]; fehler: string | null; ende: string; vadBloecke: number }>(`
        await ${P}.session.stop(); for (let i = 0; i < 50 && ${P}.session.state() !== "done" && ${P}.session.state() !== "failed"; i++) await new Promise((r) => setTimeout(r, 200));
        window.__pdMicUnsub(); window.clearInterval(window.__pdMicTimer); window.__pdMic.angehaengt = undefined; window.__pdMic.ende = ${P}.session.state();
        return window.__pdMic;
      `);
      const anteil = m.speaking > 0 ? m.noisy / m.speaking : null;
      const snr = [...m.snr].sort((a, b) => a - b);
      const ergebnis = {
        lauf, datei, verarbeitung: modus, modellVad: vadBereit, plugin: commit, gemessenUm: new Date().toISOString(), obsidian: vaultInfo.version.match(/Obsidian\/[\d.]+/)?.[0] ?? vaultInfo.version,
        frames: m.frames, sprechFrames: m.speaking, noisyFrames: m.noisy, noisyAnteilSprechzeit: anteil, snrMedianDb: snr[Math.floor(snr.length / 2)] ?? null, zustand: m.zustand, ende: m.ende, vadBloecke: m.vadBloecke, fehler: m.fehler,
        gueltig: m.fehler === null && m.frames > 0 && netzteil && m.ende === "done" && (!vadBereit || m.vadBloecke > 0) && korpusPruefung.ok && fremdeStart.length === 0 && fremdeInstanzen(port).length === 0,
        validity: { korpusPruefsummen: korpusPruefung.ok, pmsetNetzteil: netzteil, pmset: pmset.split("\n").slice(0, 2).join(" | "), uptimeStart, uptimeEnde: sh("uptime", []), fremdeInstanzenStart: fremdeStart, vadBloecke: m.vadBloecke },
      };
      writeFileSync(join(MESS_DIR, `${lauf}-${commit}-${port}-${Date.now()}.json`), JSON.stringify(ergebnis, null, 1));
      ergebnisse.push(ergebnis);
      console.log(`  ${ergebnis.gueltig ? "gültig" : "UNGÜLTIG"} · noisy ${anteil === null ? "–" : (anteil * 100).toFixed(0)} % der Sprechzeit · SNR-Median ${ergebnis.snrMedianDb?.toFixed(1) ?? "–"} dB · ${m.frames} Frames · ${m.zustand.join(">")}`);
    }
    const ungueltig = ergebnisse.filter((e) => e["gueltig"] !== true).map((e) => String(e["lauf"]));
    bilanz.record("laeufe-gueltig", ungueltig.length === 0, ungueltig.length === 0 ? `${ergebnisse.length} Läufe gültig, JSON unter ${MESS_DIR}` : `ungültig: ${ungueltig.join(", ")}`);
  } finally {
    try { await cdp.evaluate(`try { ${P}?.engine?.dispose(); } catch {} return true;`); } catch { /* Fenster weg */ }
    cdp.close();
    server.schliesse();
  }
  bilanz.abschluss();
}

/* ── Live-Text (Aufgabe 11) ────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Dauer einer Audiodatei in Sekunden laut `ffprobe`; `null`, wenn sie sich nicht lesen lässt. */
function ffprobeDauer(datei: string): number | null {
  const ausgabe = sh("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", datei]);
  const n = Number(ausgabe);
  return ausgabe !== "" && !ausgabe.startsWith("FEHLER") && Number.isFinite(n) ? n : null;
}

/** Nimmt `L1` über das künstliche Mikrofon auf, mit Live-Text je Modell, und misst gegen den Messvertrag: Verzögerung (Text bereit − Phrasenende) auf einer Audio-Uhr, nie auf der Wanduhr
 *  des Treibers: der Uhr des Renderers (`arrivedSec` = an den Worker gelieferte Samples / 16000 beim Eintreffen des Textes; schließt den Rückstand eines blockierten Workers ein).
 *  Die Uhr des Workers (`readyAudioSec`, nur verarbeitete Samples) steht still, solange die wasm-Erkennung den Worker blockiert, und ist deshalb nur Vergleichswert (Prüfer P5, Befund 1).
 *  Aussetzer = Anzeige-Stockung (Dauer der Audiodatei laut `ffprobe` gegen die angezeigte Aufnahmezeit, größter Abstand der Qualitätsmeldungen im Renderer); WER des Live-Textes nur berichtet. */
async function live(port: number, args: ReturnType<typeof parseArgs>): Promise<void> {
  const datei = args.value("datei") ?? "L1";
  const modelle = (args.value("modell") ?? "asr-base,asr-small").split(",").filter(Boolean);
  /** Diagnose: kürzere Aufnahme als die Datei; so ein Lauf ist nie gültig. */
  const kurzSek = args.value("sekunden") !== undefined ? Number(args.value("sekunden")) : null;
  /** Aufwärmen wie beim Nutzer: Schalter ist an, das Panel wird geöffnet (`warmLiveText`), erst nach dieser Wartezeit beginnt die Aufnahme. 0 = ohne Aufwärmen (Vergleichslauf zum Stand vor der Änderung). */
  const aufwaermSek = args.value("aufwaermen") !== undefined ? Number(args.value("aufwaermen")) : 20;
  if (!Number.isFinite(aufwaermSek) || aufwaermSek < 0) throw new Error("--aufwaermen <Sekunden ≥ 0> erwartet");
  for (const m of modelle) if (!ASR_MODELS.some((a) => a.id === m)) throw new Error(`Unbekanntes --modell „${m}“ (bekannt: ${ASR_MODELS.map((a) => a.id).join(", ")})`);
  const truth = JSON.parse(readFileSync(join(CORPUS, `${datei}.truth.json`), "utf8")) as Truth & { language?: string; lang?: string };
  const sprache = (truth.lang ?? truth.language ?? "de") === "en" ? "en" : "de";
  mkdirSync(MESS_DIR, { recursive: true });
  const korpusPruefung = pruefeKorpus([datei]);
  const pmset = sh("pmset", ["-g", "batt"]);
  const netzteil = /AC Power/.test(pmset);
  const fremde = fremdeInstanzen(port);
  console.log(`  Korpus ${korpusPruefung.ok ? "ok" : `ABWEICHEND ${q(korpusPruefung.abweichend)}`}; ${pmset.split("\n")[0]}; ${sh("uptime", [])}; fremde Instanzen ${fremde.length}`);
  if (!korpusPruefung.ok) throw new Error(`Korpusdateien tragen nicht die Prüfsummen aus SHA256SUMS: ${korpusPruefung.abweichend.join(", ")}`);
  if (!netzteil) throw new Error("Kein Netzteil angeschlossen (pmset): Lauf wäre ungültig; Johannes fragen (Memory strom-vor-modell-last).");
  if (sh("ffprobe", ["-version"]).startsWith("FEHLER")) throw new Error("ffprobe fehlt: der Aussetzer-Test des Messvertrags braucht es (brew install ffmpeg).");

  const server = await starteServer();
  const cdp0 = await attachTo("workspace", port, REPO_NAME);
  if (!cdp0) throw new Error(`Kein Obsidian-Hauptfenster auf Port ${port} für Vault „${REPO_NAME}“.`);
  const cdp: Cdp = cdp0;
  const bilanz = createBilanz({ punkte: ["plugin-geladen", "laeufe-gueltig"] as const });
  const ergebnisse: Record<string, unknown>[] = [];
  try {
    await requireVisible(cdp, { vordergrund: "nie" });
    const klar = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" });
    const vaultInfo = await cdp.evaluate<{ basePath: string; configDir: string; version: string }>(`return { basePath: app.vault.adapter.basePath, configDir: app.vault.configDir, version: navigator.userAgent };`);
    requireEigenerBuild(join(vaultInfo.basePath, vaultInfo.configDir, "plugins", PLUGIN_ID, "main.js"), join(REPO_ROOT, "main.js"), () => undefined);
    bilanz.record("plugin-geladen", await cdp.evaluate<boolean>(`return Boolean(${P}) && Boolean(${P}.session) && Boolean(${P}.liveText);`), klar.hinweis);
    const commit = sh("git", ["rev-parse", "--short", "HEAD"]);
    await cdp.evaluate(`${P}.settings.assetBaseUrl = ${q(`${server.base}/assets`)}; await caches.delete("protocol-droid-engines"); return true;`);

    for (const modell of modelle) {
      const lauf = `live-${datei}-${modell}`;
      const bis = Date.now() + 30 * 60_000;
      let fremdeStart = fremdeInstanzen(port);
      while (fremdeStart.length > 0 && Date.now() < bis) { console.log(`  warte auf ${fremdeStart.length} fremde Zweitinstanz(en) …`); await sleep(30_000); fremdeStart = fremdeInstanzen(port); }
      await cdp.evaluate(`try { ${P}.engine?.dispose(); } catch {} return true;`);
      await sleep(3000);
      const uptimeStart = sh("uptime", []);
      // Modelle laden und Einstellungen setzen; ohne geladenes Set bliebe der Live-Text aus (dann ist der Lauf ungültig, nicht still ohne Text).
      const bereit = await cdp.evaluate<{ sichtbar: boolean; vad: boolean }>(`
        const p = ${P};
        const eng = p.rebuildEngine();
        await eng.download(["runtime", "vad", ${q(modell)}], () => {}, new AbortController().signal);
        p.settings.modelVad = true; p.settings.meetingLanguage = ${q(sprache)}; p.settings.liveModel = ${q(modell)}; p.settings.liveText = true;
        await p.refreshVadReady();
        return { sichtbar: p.liveText.state().visible === true, vad: p.vadComplete === true };
      `);
      console.log(`▶ ${lauf}: ${truth.durationSec} s Aufnahme, Live-Text ${bereit.sichtbar ? "an" : "AUS (Modelle fehlen)"}`);
      // Aufwärmen vor dem Aufnahmestart (Kontrollprobe: `liveWarm` wurde gerufen und ist ohne Fehler zurückgekehrt; sonst ist der Lauf kein Lauf mit Aufwärmen).
      const aufwaermen = await cdp.evaluate<{ gerufen: number; fehler: string | null }>(`
        const p = ${P};
        const W = { gerufen: 0, fehler: null };
        const en = p.engine;
        const f = en.liveWarm.bind(en);
        en.liveWarm = (...a) => { W.gerufen++; return f(...a).catch((e) => { W.fehler = String(e?.message ?? e); throw e; }); };
        if (${aufwaermSek} > 0) { p.warmLiveText(); await new Promise((r) => setTimeout(r, ${aufwaermSek * 1000})); }
        en.liveWarm = f;
        return W;
      `);
      await cdp.evaluate(`
        const p = ${P};
        const M = window.__pdLive = { frames: 0, letzteQualitaet: null, letzterTakt: null, maxAbstandMs: 0, maxElapsedMs: 0, zustand: [], fehler: null, ende: null, folder: null, gestoppt: false, t0: performance.now(), luecken: [], sichtbar: [], ersteNachricht: {} };
        window.__pdLiveUnsub = p.session.subscribe((v) => {
          if (v.model.error) M.fehler = v.model.error;
          if (M.zustand[M.zustand.length - 1] !== v.model.state) M.zustand.push(v.model.state);
          if (v.folder) M.folder = v.folder;
          if (v.model.elapsedMs > M.maxElapsedMs) M.maxElapsedMs = v.model.elapsedMs;
          // Abstand der Qualitätsmeldungen im Renderer (Rekorder-Takt 100 ms): ein Wert über 500 ms ist ein Aussetzer im Vertrag.
          if (v.model.state !== "recording" || !v.quality || v.quality === M.letzteQualitaet) return;
          M.letzteQualitaet = v.quality; M.frames++;
          const jetzt = performance.now();
          if (M.letzterTakt !== null) {
            const abstand = jetzt - M.letzterTakt;
            M.maxAbstandMs = Math.max(M.maxAbstandMs, abstand);
            // Jede Lücke über 500 ms mit Zeitpunkt relativ zu „Aufnahme gestartet“ (live-start geht in derselben Sekunde an den Worker) und dem Zustand der Seite.
            if (abstand > 500) M.luecken.push({ imSek: Math.round((jetzt - M.t0) / 100) / 10, abstandMs: Math.round(abstand), sichtbar: document.visibilityState, fokus: document.hasFocus(), elapsedMs: v.model.elapsedMs });
          }
          M.letzterTakt = jetzt;
        });
        // Diagnose: Nachrichten des Workers nach Art zählen (ein Strom, der nichts meldet, ist sonst nicht von einem stillen Strom zu unterscheiden).
        M.nachrichten = {}; M.fehlerTexte = []; M.angehaengt = new WeakSet(); M.aufrufe = {}; M.konsole = [];
        const alt = console.error; console.error = (...a) => { M.konsole.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(" ").slice(0, 300)); alt.apply(console, a); };
        M.konsoleAlt = alt;
        window.__pdLiveTimer = window.setInterval(() => {
          const sek = Math.floor((performance.now() - M.t0) / 1000);
          if (M.sichtbar.length <= sek) M.sichtbar.push(document.visibilityState === "visible" ? "v" : "h");
          const en = p.engine;
          if (en && !M.angehaengt.has(en)) {
            M.angehaengt.add(en);
            for (const n of ["liveStart", "liveFeed", "liveStop", "ensure"]) { const f = en[n].bind(en); en[n] = (...a) => { M.aufrufe[n] = (M.aufrufe[n] ?? 0) + 1; return f(...a); }; }
          }
          const w = p.engine?.worker;
          if (!w || M.angehaengt.has(w)) return;
          M.angehaengt.add(w);
          w.addEventListener("message", (e) => { const t = e.data?.type ?? "?"; M.nachrichten[t] = (M.nachrichten[t] ?? 0) + 1; if (!(t in M.ersteNachricht)) M.ersteNachricht[t] = Math.round(performance.now() - M.t0); if (t === "error" || t === "live-error") M.fehlerTexte.push(String(e.data.message).slice(0, 300)); });
        }, 200);
        p.session.setDraft({ title: "Live ${datei} ${modell}", announced: false });
        await p.session.startFromDraft();
        return true;
      `);
      const start = Date.now();
      await sleep((kurzSek ?? truth.durationSec) * 1000 + 1000);
      // Die letzte Phrase ist erst nach dem Schnitt (700 ms Stille) und der Erkennung da: bis zu 40 s warten, solange noch eine läuft (das Mikrofon spielt die Datei danach von vorn).
      for (let i = 0; i < 40; i++) {
        const pending = await cdp.evaluate<boolean>(`return ${P}.liveText.state().pending;`);
        if (!pending) break;
        await sleep(1000);
      }
      const m = await cdp.evaluate<{ frames: number; maxAbstandMs: number; maxElapsedMs: number; zustand: string[]; fehler: string | null; ende: string; folder: string | null; paused: boolean; luecken: { imSek: number; abstandMs: number; sichtbar: string; fokus: boolean; elapsedMs: number }[]; sichtbar: string[]; ersteNachricht: Record<string, number>; nachrichten: Record<string, number>; fehlerTexte: string[]; aufrufe: Record<string, number>; konsole: string[]; files: string[]; phrases: { text: string; startSec: number; endSec: number; readyAudioSec: number; arrivedSec: number; skipped: number }[]; elapsedAmEnde: number }>(`
        const p = ${P};
        await p.session.stop(); for (let i = 0; i < 100 && p.session.state() !== "done" && p.session.state() !== "failed"; i++) await new Promise((r) => setTimeout(r, 200));
        window.__pdLiveUnsub(); window.clearInterval(window.__pdLiveTimer); console.error = window.__pdLive.konsoleAlt; const M = window.__pdLive; M.ende = p.session.state(); M.angehaengt = undefined;
        const l = await app.vault.adapter.list(M.folder);
        return { ...M, letzteQualitaet: undefined, paused: p.liveText.state().paused, files: l.files, phrases: p.liveText.phrases().map((x) => ({ ...x })) };
      `);
      const wallMs = Date.now() - start;
      const audioDateien = m.files.filter((f) => /\.(m4a|mp4|webm|ogg|wav)$/i.test(f));
      const dauern = audioDateien.map((f) => ffprobeDauer(join(vaultInfo.basePath, f)));
      const dauerLaut = dauern.every((d): d is number => d !== null) && dauern.length > 0 ? (dauern as number[]).reduce((a, b) => a + b, 0) : null;
      const angezeigtSek = m.maxElapsedMs / 1000;
      // Audio-Uhr des Renderers (an den Worker gelieferte Samples / 16000): schließt den Rückstand eines blockierten Workers ein. Die Uhr des Workers (`readyAudioSec`) steht still, solange
      // die wasm-Erkennung ihn blockiert, und läge dann zu niedrig (Prüfer P5, Befund 1); sie bleibt als Vergleichswert im JSON.
      const verzoegerungen = m.phrases.map((x) => x.arrivedSec - x.endSec);
      const verzoegerungenWorkerUhr = m.phrases.map((x) => x.readyAudioSec - x.endSec);
      const p90 = perzentil(verzoegerungen, 90);
      const aussetzerOk = dauerLaut !== null && dauerLaut >= angezeigtSek - 0.5 && m.maxAbstandMs <= 500;
      const referenz = truth.segments.map((x) => (x as { text?: string }).text ?? "").join(" ");
      // Das Mikrofon spielt die Datei nach dem Ende von vorn: nur Phrasen, die innerhalb der Dauer der Datei beginnen, gehören zur WER.
      const hypothese = m.phrases.filter((x) => x.startSec < truth.durationSec).map((x) => x.text).join(" ");
      const w = hypothese !== "" ? wer(referenz, hypothese) : null;
      // Kontrollproben (CORE-TEST-08): das Mikrofon hat die Datei `datei` gespielt (Dauer der Aufnahme ≥ Dauer der Datei, WER weit unter dem, was das Tonsignal des Smokes ergibt: 0,98), und das Aufwärmen lief, wenn es verlangt war.
      const mikrofonOk = kurzSek !== null || (dauerLaut !== null && dauerLaut >= truth.durationSec - 2 && w !== null && w.wer <= 0.6);
      const aufwaermenOk = aufwaermSek === 0 || (aufwaermen.gerufen === 1 && aufwaermen.fehler === null);
      const gueltig = mikrofonOk && aufwaermenOk && m.fehler === null && m.ende === "done" && m.frames > 0 && bereit.sichtbar && bereit.vad && korpusPruefung.ok && netzteil && fremdeStart.length === 0 && fremdeInstanzen(port).length === 0 && m.phrases.length > 0 && kurzSek === null;
      const traegt = gueltig && !m.paused && p90 !== null && p90 <= 3.0 && aussetzerOk;
      const ergebnis = {
        lauf, korpus: datei, aufwaermSek, aufwaermen, mikrofonOk, modell, geraet: (ASR_MODELS.find((a) => a.id === modell)?.devices[0]) ?? null, plugin: commit, gemessenUm: new Date().toISOString(),
        obsidian: vaultInfo.version.match(/Obsidian\/[\d.]+/)?.[0] ?? vaultInfo.version, gueltig, traegt, wallMs,
        uhr: "Verzögerung = arrivedSec − phraseEndSec: Audio-Uhr des Renderers (an den Worker gelieferte Samples / 16000) beim Eintreffen des Textes minus Phrasenende auf der Audioachse; die Wanduhr (wallMs) geht nicht ein, ein blockierter Worker zählt mit. Vergleich: verzoegerungenWorkerUhr (readyAudioSec, blind für den Rückstand)",
        verzoegerungenWorkerUhr,
        phrasen: m.phrases.length, verzoegerungP90Sek: p90, verzoegerungMedianSek: perzentil(verzoegerungen, 50), verzoegerungMaxSek: verzoegerungen.length > 0 ? Math.max(...verzoegerungen) : null,
        verzoegerungen, verworfenePhrasen: m.phrases[m.phrases.length - 1]?.skipped ?? 0, liveTextPausiert: m.paused,
        luecken: m.luecken, sichtbarJeSekunde: m.sichtbar.join(""), sekundenVerdeckt: m.sichtbar.filter((x) => x === "h").length, ersteWorkerNachrichtMs: m.ersteNachricht,
        aussetzer: { ok: aussetzerOk, dauerLautFfprobeSek: dauerLaut, audioDateien, angezeigteAufnahmezeitSek: angezeigtSek, maxAbstandQualitaetsmeldungMs: Math.round(m.maxAbstandMs), meldungen: m.frames },
        wer: w?.wer ?? null, werDetail: w, phrasenListe: m.phrases, zustand: m.zustand, ende: m.ende, fehler: m.fehler, workerNachrichten: m.nachrichten, workerFehler: m.fehlerTexte, aufrufeEngine: m.aufrufe, konsoleFehler: m.konsole, kurzSek,
        validity: { korpusPruefsummen: korpusPruefung.ok, pmsetNetzteil: netzteil, pmset: pmset.split("\n").slice(0, 2).join(" | "), uptimeStart, uptimeEnde: sh("uptime", []), fremdeInstanzenStart: fremdeStart, modelleGeladen: bereit },
      };
      writeFileSync(join(MESS_DIR, `${lauf}-${commit}-${port}-${Date.now()}.json`), JSON.stringify(ergebnis, null, 1));
      ergebnisse.push(ergebnis);
      console.log(`  ${gueltig ? "gültig" : "UNGÜLTIG"} · ${traegt ? "TRÄGT" : "trägt nicht"} · ${m.phrases.length} Phrasen · P90 ${p90?.toFixed(2) ?? "–"} s · Aussetzer ${aussetzerOk ? "keine" : `JA (ffprobe ${dauerLaut?.toFixed(1) ?? "–"} s, angezeigt ${angezeigtSek.toFixed(1)} s, Abstand ${Math.round(m.maxAbstandMs)} ms)`} · WER ${w ? w.wer.toFixed(4) : "–"}`);
    }
    const ungueltig = ergebnisse.filter((e) => e["gueltig"] !== true).map((e) => String(e["lauf"]));
    bilanz.record("laeufe-gueltig", ungueltig.length === 0, ungueltig.length === 0 ? `${ergebnisse.length} Läufe gültig, JSON unter ${MESS_DIR}` : `ungültig: ${ungueltig.join(", ")}`);
  } finally {
    try { await cdp.evaluate(`try { ${P}?.engine?.dispose(); } catch {} return true;`); } catch { /* Fenster weg */ }
    cdp.close();
    server.schliesse();
  }
  bilanz.abschluss();
}

/* ── Import: Speicherspitze von decodeToMono (Welle 34) ────────────────────────────────────────────────────────────────── */

/** Eine Aufnahme von `--minuten` Minuten Stereo (AAC, 44,1 kHz, 128 kbit/s, ein Sinus) wird so dekodiert wie der Import es tut: Datei lesen, Probekopie, `decodeAudioData` auf einem
 *  `OfflineAudioContext` mit 16 kHz, Mischen zu Mono. Die Summe der RSS aller Prozesse der Zweitinstanz wird jede halbe Sekunde gelesen (Spitze minus Ruhewert vor dem Lauf, Rezept wie
 *  bei der Stufe 1). Ein Prozess je Länge (frischer Renderer; ein zweiter Durchlauf im selben Renderer erbte den Rest des ersten). Kontrollprobe (CORE-TEST-08): die dekodierte Länge
 *  stimmt auf 1 % mit der erzeugten Dauer überein und der Puffer hat zwei Kanäle; sonst ist der Lauf ungültig. */
async function importspeicher(port: number, args: ReturnType<typeof parseArgs>): Promise<void> {
  const minuten = Number(args.value("minuten") ?? "30");
  if (!Number.isFinite(minuten) || minuten <= 0) throw new Error("--minuten <Zahl> erwartet");
  const bilanz = createBilanz({ punkte: ["plugin-geladen", "lauf-gueltig"] as const });
  const cdp0 = await attachTo("workspace", port, REPO_NAME);
  if (!cdp0) throw new Error(`Kein Obsidian-Hauptfenster auf Port ${port} für Vault „${REPO_NAME}“.`);
  const cdp: Cdp = cdp0;
  try {
    await requireVisible(cdp, { vordergrund: "nie" });
    const klar = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" });
    const vaultInfo = await cdp.evaluate<{ basePath: string; configDir: string; version: string }>(`return { basePath: app.vault.adapter.basePath, configDir: app.vault.configDir, version: navigator.userAgent };`);
    requireEigenerBuild(join(vaultInfo.basePath, vaultInfo.configDir, "plugins", PLUGIN_ID, "main.js"), join(REPO_ROOT, "main.js"), () => undefined);
    bilanz.record("plugin-geladen", await cdp.evaluate<boolean>(`return Boolean(${P});`), klar.hinweis);

    const rel = `Quelle/import-${minuten}min.m4a`;
    const abs = join(vaultInfo.basePath, rel);
    mkdirSync(join(vaultInfo.basePath, "Quelle"), { recursive: true });
    const gen = sh("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `sine=frequency=440:sample_rate=44100:duration=${Math.round(minuten * 60)}`, "-ac", "2", "-c:a", "aac", "-b:a", "128k", abs]);
    if (gen.startsWith("FEHLER")) throw new Error(`ffmpeg: ${gen}`);
    const dateiMb = statSync(abs).size / 1024 / 1024;
    console.log(`▶ Import ${minuten} min Stereo, Datei ${dateiMb.toFixed(0)} MB`);

    const ruhe = [rssSummeMb(), rssSummeMb(), rssSummeMb()].sort((a, b) => a - b)[1] ?? 0;
    await cdp.evaluate(`
      window.__pdDec = { fertig: false };
      (async () => {
        const t0 = performance.now();
        try {
          const bytes = await app.vault.adapter.readBinary(${q(rel)});
          const kopie = bytes.slice(0); // Probekopie wie in importAudio
          const d = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(kopie);
          const kanaele = []; for (let i = 0; i < d.numberOfChannels; i++) kanaele.push(d.getChannelData(i));
          const mono = new Float32Array(kanaele[0].length);
          for (let i = 0; i < mono.length; i++) { let s = 0; for (const c of kanaele) s += c[i]; mono[i] = s / kanaele.length; }
          window.__pdDec = { fertig: true, ms: Math.round(performance.now() - t0), samples: mono.length, rate: d.sampleRate, kanaele: d.numberOfChannels };
        } catch (e) { window.__pdDec = { fertig: true, fehler: String(e), ms: Math.round(performance.now() - t0) }; }
      })();
      return true;`);
    let spitze = ruhe;
    const start = Date.now();
    let letzteAusgabe = start;
    for (;;) {
      const rss = rssSummeMb(); if (rss > spitze) spitze = rss;
      if (Date.now() - letzteAusgabe > 20_000) { letzteAusgabe = Date.now(); console.log(`   ${Math.round((Date.now() - start) / 1000)} s · RSS ${Math.round(rss)} MB`); }
      const fertig = await cdp.evaluate<boolean>(`return window.__pdDec.fertig === true;`);
      if (fertig) break;
      if (Date.now() - start > 15 * 60_000) throw new Error("Dekodieren dauert über 15 min");
      await sleep(500);
    }
    // Nach dem Ende noch zwei Sekunden lesen: die Spitze kann beim Freigeben der Kopien liegen.
    for (let i = 0; i < 4; i++) { await sleep(500); const rss = rssSummeMb(); if (rss > spitze) spitze = rss; }
    const r = await cdp.evaluate<{ ms: number; samples?: number; rate?: number; kanaele?: number; fehler?: string }>(`return window.__pdDec;`);
    const erwartetSamples = minuten * 60 * 16000;
    const gueltig = r.fehler === undefined && r.samples !== undefined && Math.abs(r.samples - erwartetSamples) / erwartetSamples < 0.01 && r.kanaele === 2 && r.rate === 16000;
    const ergebnis = {
      lauf: `importspeicher-${minuten}min`, minuten, dateiMb: Math.round(dateiMb), plugin: sh("git", ["rev-parse", "--short", "HEAD"]), gemessenUm: new Date().toISOString(),
      obsidian: vaultInfo.version.match(/Obsidian\/[\d.]+/)?.[0] ?? vaultInfo.version, gueltig, decodeMs: r.ms, samples: r.samples ?? null, rate: r.rate ?? null, kanaele: r.kanaele ?? null, fehler: r.fehler ?? null,
      spitzeRssMb: Math.round(spitze), ruheRssMb: Math.round(ruhe), spitzeNettoMb: Math.round(spitze - ruhe),
      rechnungMb: Math.round(((minuten * 60 * 16000 * 4 * 2) + (minuten * 60 * 16000 * 4)) / 1024 / 1024 + dateiMb * 2),
      rechnung: "Stereo 16 kHz Float32 (128 KB/s) + Mono (64 KB/s) + Datei und Probekopie; die Werte im Code folgten dieser Rechnung",
    };
    writeFileSync(join(MESS_DIR, `${ergebnis.lauf}-${ergebnis.plugin}-${port}-${Date.now()}.json`), JSON.stringify(ergebnis, null, 1));
    console.log(`  ${gueltig ? "gültig" : "UNGÜLTIG"} · Spitze netto ${ergebnis.spitzeNettoMb} MB (Rechnung ${ergebnis.rechnungMb} MB) · Dekodieren ${(r.ms / 1000).toFixed(1)} s${r.fehler ? ` · Fehler ${r.fehler}` : ""}`);
    bilanz.record("lauf-gueltig", gueltig, `${minuten} min: Spitze netto ${ergebnis.spitzeNettoMb} MB, Rechnung ${ergebnis.rechnungMb} MB, Dekodieren ${(r.ms / 1000).toFixed(1)} s`);
    rmSync(abs, { force: true });
  } finally {
    cdp.close();
  }
  bilanz.abschluss();
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const portArg = args.value("port");
  if (!portArg || !Number.isInteger(Number(portArg))) throw new Error("--port <Port> ist Pflicht (Zweitinstanz) — kein Standardport.");
  const port = Number(portArg);
  if (port === 9222) throw new Error("Port 9222 ist die reguläre Instanz — nie anfassen. Zweitinstanz verwenden.");
  const modus = args.value("modus") ?? "";
  if (modus === "ladeprobe") { await ladeprobe(port); return; }
  if (modus === "sprechertrennung") { await sprechertrennung(port, args); return; }
  if (modus === "stufe1") { await stufe1(port, args); return; }
  if (modus === "mikrofon") { await mikrofon(port, args); return; }
  if (modus === "live") { await live(port, args); return; }
  if (modus === "importspeicher") { await importspeicher(port, args); return; }
  throw new Error(`Unbekannter --modus „${modus}“ (bekannt: ladeprobe, sprechertrennung, stufe1, mikrofon, live, importspeicher).`);
}

runDriver(main);
