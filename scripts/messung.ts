/**
 * Messtreiber Protocol Droid Plan 2 — fährt die Messungen der Modell-Laufzeit gegen eine LAUFENDE Zweitinstanz (eigenes Profil, eigener Port).
 *
 * Modi (`--modus`): `ladeprobe` (Aufgabe 3). Spätere Modi (`sprechertrennung`, `stufe1`, `live`) kommen mit ihren Aufgaben dazu.
 *
 * Aufruf (der Messlauf startet die Instanz; Lock davor, Rezept wie `gui-smoke.ts`; Umgebung `SMOKE_ARGS` reicht den Modus durch):
 *
 *   REPO=protocol-droid PORT=9395 SMOKE_ARGS="--messung ladeprobe" \
 *     python3 ~/.claude/hooks/obsidian-cdp-lock.py acquire --label protocol-droid --intent "Ladeprobe" --exclusive focus --port 9395 --ttl 600 --warten 540 \
 *     && ../tools/obsidian-cdp/messlauf.sh
 *
 * `gui-smoke.ts` übergibt bei `--messung <modus>` an diesen Treiber (`npm run messung -- --modus <modus> --port <port>`).
 *
 * Netz-Protokoll: eine zweite, eigene CDP-Verbindung (`NetLog`) hängt sich per `Target.setAutoAttach` (flatten, wartend) an jeden Worker der
 * Seite, schaltet dort `Network` ein und schreibt jede Anfrage mit. Kontrolle (CORE-TEST-08): ein Wegwerf-Worker lädt per `import()` eine Datei
 * vom Asset-Server; das Protokoll muss diese Anfrage mit der Worker-Sitzung zeigen, sonst misst es nichts.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { cwd } from "node:process";

import { createBilanz, parseArgs, runDriver } from "../../tools/obsidian-cdp/bilanz.js";
import { Cdp, attachTo, bereiteInstanzVor, requireVisible } from "../../tools/obsidian-cdp/cdp.js";
import { requireEigenerBuild } from "../../tools/obsidian-cdp/vault.js";

const REPO_NAME = "protocol-droid";
const PLUGIN_ID = "protocol-droid";
const REPO_ROOT = cwd();
const q = (s: unknown): string => JSON.stringify(s);
const P = `app.plugins.plugins[${q(PLUGIN_ID)}]`;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const CORPUS = process.env.PD_CORPUS_DIR ?? join(homedir(), ".cache/protocol-droid-corpus/v1");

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

/* ── Netz-Protokoll über eine eigene CDP-Verbindung mit Sitzungen ───────────────────────────────────────────────────────────────── */

interface NetEintrag { sitzung: string; art: string; url: string; methode: string; zeit: number }

class NetLog {
  readonly eintraege: NetEintrag[] = [];
  readonly sitzungen = new Map<string, string>(); // sessionId → "page" | "worker:<url>"
  private ws!: WebSocket;
  private nextId = 1;
  private readonly offen = new Map<number, (r: unknown) => void>();

  static async verbinde(port: number, vault: string): Promise<NetLog> {
    const liste = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; title: string; url: string; webSocketDebuggerUrl?: string }[];
    const seite = liste.find((t) => t.type === "page" && t.url.startsWith("app://obsidian.md") && t.title.toLowerCase().includes(vault.toLowerCase()) && t.webSocketDebuggerUrl);
    if (!seite?.webSocketDebuggerUrl) throw new Error("NetLog: kein Obsidian-Fenster gefunden");
    const log = new NetLog();
    log.ws = new WebSocket(seite.webSocketDebuggerUrl);
    await new Promise<void>((res, rej) => { log.ws.addEventListener("open", () => res(), { once: true }); log.ws.addEventListener("error", () => rej(new Error("NetLog: Verbindung fehlgeschlagen")), { once: true }); });
    log.ws.addEventListener("message", (e: MessageEvent) => log.eingang(JSON.parse(String(e.data)) as Record<string, unknown>));
    await log.sende("Network.enable");
    log.sitzungen.set("", "page");
    // Auto-Attach mit Warten: ein neuer Worker hält an, bis wir `Network` eingeschaltet haben — so geht keine frühe Anfrage verloren.
    await log.sende("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    return log;
  }

  /** Ausdruck in der Sitzung (Worker) auswerten. */
  async evaluate(sessionId: string, expression: string): Promise<unknown> {
    const r = (await this.sende("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId)) as { result?: { value?: unknown }; exceptionDetails?: { text?: string } } | undefined;
    if (r?.exceptionDetails) throw new Error(`Worker-Auswertung: ${r.exceptionDetails.text ?? "Ausnahme"}`);
    return r?.result?.value;
  }

  private sende(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.offen.set(id, resolve);
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  private eingang(m: Record<string, unknown>): void {
    if (typeof m.id === "number") { this.offen.get(m.id)?.(m.result); this.offen.delete(m.id); return; }
    const method = String(m.method ?? "");
    const sid = typeof m.sessionId === "string" ? m.sessionId : "";
    const params = (m.params ?? {}) as Record<string, unknown>;
    if (method === "Target.attachedToTarget") {
      const info = (params.targetInfo ?? {}) as { type?: string; url?: string };
      const neu = String(params.sessionId ?? "");
      this.sitzungen.set(neu, `${info.type ?? "?"}:${info.url ?? ""}`);
      void (async () => {
        await this.sende("Network.enable", {}, neu);
        await this.sende("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, neu);
        await this.sende("Runtime.runIfWaitingForDebugger", {}, neu);
      })();
      return;
    }
    if (method === "Network.webSocketCreated" || method === "Network.webTransportCreated") {
      this.eintraege.push({ sitzung: this.sitzungen.get(sid) ?? `?:${sid}`, art: method, url: String(params.url ?? ""), methode: method, zeit: Date.now() });
      return;
    }
    if (method === "Network.requestWillBeSent") {
      const req = (params.request ?? {}) as { url?: string; method?: string };
      this.eintraege.push({ sitzung: this.sitzungen.get(sid) ?? `?:${sid}`, art: "request", url: String(req.url ?? ""), methode: String(req.method ?? ""), zeit: Date.now() });
    }
  }

  close(): void { this.ws.close(); }
}

/* ── Asset-Server (nur Loopback, nur dist-assets plus eine Kontrolldatei) ───────────────────────────────────────────────────── */

function starteServer(): Promise<{ base: string; anfragen: string[]; schliesse(): void }> {
  const anfragen: string[] = [];
  const server = createServer((req, res) => {
    const url = (req.url ?? "/").split("?")[0] ?? "/";
    anfragen.push(url);
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (url === "/kontrolle.mjs") { res.setHeader("Content-Type", "text/javascript"); res.end("export default 1;\n"); return; }
    try {
      const name = decodeURIComponent(url.replace(/^\/assets\//, ""));
      if (name.includes("/") || name.includes("..")) throw new Error("pfad");
      const body = readFileSync(join(REPO_ROOT, "dist-assets", name));
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Length", body.length);
      res.end(body);
    } catch {
      res.statusCode = 404;
      res.end("nicht gefunden");
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      resolve({ base: `http://127.0.0.1:${port}`, anfragen, schliesse: () => { server.close(); } });
    });
  });
}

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

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const portArg = args.value("port");
  if (!portArg || !Number.isInteger(Number(portArg))) throw new Error("--port <Port> ist Pflicht (Zweitinstanz) — kein Standardport.");
  const port = Number(portArg);
  if (port === 9222) throw new Error("Port 9222 ist die reguläre Instanz — nie anfassen. Zweitinstanz verwenden.");
  const modus = args.value("modus") ?? "";
  if (modus === "ladeprobe") { await ladeprobe(port); return; }
  throw new Error(`Unbekannter --modus „${modus}“ (bekannt: ladeprobe).`);
}

runDriver(main);
