// Synthetischer Stundentest — Aufnahme am iPhone über das Kabel steuern und mitschreiben (Messrahmen Welle 38, docs/internal/messrahmen.md).
//
//   node scripts/stundentest/iphone-aufnahme.mjs --dauer 3600 --takt 5 --aus <ordner> [--start knopf|befehl] [--titel "Stundentest ST1"]
//        [--mac-vault <vault-ordner am Mac>] [--sync-warten 900] [--port 9240] [--geraet "iPhone JK"]
//
// Ablauf: Gerätename lesen (nur „iPhone JK“, ein anderes Gerät bricht ab), ios_webkit_debug_proxy auf --port starten, Seite capacitor://localhost suchen,
// Vault und Plugin prüfen (Vaultname gleich dem Ordnernamen von --mac-vault), Aufnahme starten (Knopf .pd-primary in der Ansicht oder Befehl toggle-recording),
// alle --takt Sekunden Zustand, Zeit, Pegel, JS-Speicher (falls WebKit ihn zeigt) und Bytes im Besprechungsordner als JSON-Zeile schreiben, nach --dauer
// stoppen und speichern, dann am Mac auf die Audiodatei warten (Größe gleich der am Gerät) und sie mit ffprobe lesen.
// Den CDP-Lock greift der Aufrufer davor (acquire … --port 9240 … && node …) und gibt ihn danach frei; .claude/rules/cdp-lock.md im Dach.
// Grenzen: Fingertipps simuliert das Skript nicht; ob der Start ohne Nutzergeste geht, misst der erste Lauf (Feld startOhneFingertipp).
// WebKit liefert bei awaitPromise keinen Wert (tools/iphone-webview/README.md): asynchrone Ergebnisse landen in window.__pdSt und werden im nächsten Aufruf gelesen.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";

const { values: a } = parseArgs({
  options: {
    dauer: { type: "string", default: "3600" }, takt: { type: "string", default: "5" }, aus: { type: "string" }, start: { type: "string", default: "knopf" },
    titel: { type: "string", default: "Stundentest ST1" }, "mac-vault": { type: "string" }, "sync-warten": { type: "string", default: "900" },
    port: { type: "string", default: "9240" }, geraet: { type: "string", default: "iPhone JK" },
  },
});
const DAUER = Number(a.dauer); const TAKT = Number(a.takt); const PORT = Number(a.port); const SYNC_WARTEN = Number(a["sync-warten"]);
const MAC_VAULT = a["mac-vault"] ?? process.env.CODING_COCKPIT_VAULT ?? null;
if (!a.aus) { console.error("--aus <ordner> fehlt"); process.exit(2); }
if (!["knopf", "befehl"].includes(a.start)) { console.error("--start knopf|befehl"); process.exit(2); }
mkdirSync(a.aus, { recursive: true });
const JSONL = join(a.aus, "verlauf.jsonl");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const ergebnis = { gestartet: new Date().toISOString(), geraet: null, udid: null, vault: null, plugin: null, start: a.start, startOhneFingertipp: null, startFehler: null, takte: 0, ausfaelle: 0, zustaende: {}, stopp: null, dateien: [], mac: [], urteil: null, gruende: [] };
const fertig = (code) => { writeFileSync(join(a.aus, "ergebnis.json"), JSON.stringify(ergebnis, null, 1)); process.exit(code); };

// 1. Gerät: nur „iPhone JK“ (nie „iPhone AK“), Name vor jedem Proxy gelesen.
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", timeout: 15000 }).trim();
let udid = null;
for (const u of sh("idevice_id", ["-l"]).split("\n").map((s) => s.trim()).filter(Boolean)) {
  let name = "";
  try { name = sh("ideviceinfo", ["-u", u, "-k", "DeviceName"]); } catch { name = ""; }
  log(`Gerät ${u.slice(0, 8)}…: „${name}“`);
  if (name === a.geraet) udid = u;
}
if (udid === null) { ergebnis.gruende.push(`kein Gerät „${a.geraet}“ am Kabel (idevice_id -l)`); log(ergebnis.gruende[0]); fertig(3); }
ergebnis.geraet = a.geraet; ergebnis.udid = `${udid.slice(0, 8)}…`;

// 2. Proxy und Seite.
const proxy = spawn("ios_webkit_debug_proxy", ["-c", `${udid}:${PORT}`], { stdio: "ignore" });
process.on("exit", () => { try { proxy.kill(); } catch { /* weg */ } });
let seite = null;
for (let i = 0; i < 30 && seite === null; i++) {
  await sleep(1000);
  try { const l = await (await fetch(`http://localhost:${PORT}/json`)).json(); seite = l.find((p) => String(p.url).startsWith("capacitor://localhost")) ?? null; } catch { /* noch nicht da */ }
}
if (seite === null) { ergebnis.gruende.push("keine Obsidian-Seite (capacitor://localhost) am Proxy; App vorn, Gerät entsperrt, Web-Inspektor an?"); fertig(3); }

// 3. CDP über WebKits Target-Hülle (wie tools/iphone-webview/mess-loop.mjs).
let ws = null; let targetId = null; let nr = 100; const offen = new Map();
async function verbinde() {
  targetId = null;
  ws = new WebSocket(seite.webSocketDebuggerUrl);
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.method === "Target.targetCreated" && targetId === null) { targetId = d.params.targetInfo.targetId; return; }
    if (d.method === "Target.dispatchMessageFromTarget") {
      const inner = JSON.parse(d.params.message);
      const cb = offen.get(inner.id); if (!cb) return; offen.delete(inner.id);
      cb(inner.error ? { fehler: inner.error.message } : inner.result?.result?.value);
    }
  };
  for (let i = 0; i < 50 && targetId === null; i++) await sleep(100);
  if (targetId === null) throw new Error("kein Target von der Seite");
}
function ev(ausdruck, frist = 8000) {
  return new Promise((resolve, reject) => {
    const id = ++nr;
    const t = setTimeout(() => { offen.delete(id); reject(new Error("Zeitüberschreitung")); }, frist);
    offen.set(id, (v) => { clearTimeout(t); resolve(v); });
    ws.send(JSON.stringify({ id, method: "Target.sendMessageToTarget", params: { targetId, message: JSON.stringify({ id, method: "Runtime.evaluate", params: { expression: ausdruck, returnByValue: true } }) } }));
  });
}
const json = async (ausdruck) => JSON.parse((await ev(`JSON.stringify((() => { ${ausdruck} })())`)) ?? "null");
const P = `app.plugins.plugins["protocol-droid"]`;
await verbinde();

// 4. Vorprüfung: Vault, Plugin, Zustand.
const vor = await json(`return { vault: app.vault.getName(), version: app.plugins.manifests["protocol-droid"]?.version ?? null, geladen: Boolean(${P}), zustand: ${P}?.session?.state() ?? null, mobil: document.body.classList.contains("is-mobile") };`);
ergebnis.vault = vor?.vault ?? null; ergebnis.plugin = vor?.version ?? null;
log(`Vault „${vor?.vault}“, Protocol Droid ${vor?.version ?? "fehlt"}, Zustand ${vor?.zustand}`);
if (!vor?.geladen) { ergebnis.gruende.push("Protocol Droid ist am Gerät nicht geladen"); fertig(3); }
if (MAC_VAULT && basename(MAC_VAULT) !== vor.vault) { ergebnis.gruende.push(`Vault am Gerät „${vor.vault}“ ≠ Mac-Vault „${basename(MAC_VAULT)}“`); fertig(3); }
if (!["idle", "done", "failed"].includes(vor.zustand)) { ergebnis.gruende.push(`am Gerät läuft schon etwas (Zustand ${vor.zustand}); nichts angefasst`); fertig(3); }

// 5. Start ohne Fingertipp.
await ev(`(() => { const s = ${P}.session; s.setDraft({ title: ${JSON.stringify(a.titel)}, announced: false }); return true; })()`);
if (a.start === "befehl") {
  await ev(`app.commands.executeCommandById("protocol-droid:toggle-recording")`);
} else {
  await ev(`app.commands.executeCommandById("protocol-droid:open")`);
  await sleep(1500);
  const geklickt = await ev(`(() => { const l = app.workspace.getLeavesOfType("protocol-droid-view")[0]; const b = l?.view?.containerEl?.querySelector(".pd-primary"); if (!b) return false; b.click(); return true; })()`);
  if (!geklickt) { ergebnis.gruende.push("Knopf .pd-primary in der Ansicht nicht gefunden"); fertig(1); }
}
let st = null;
for (let i = 0; i < 30; i++) {
  await sleep(500);
  st = await json(`let v = null; const off = ${P}.session.subscribe((x) => { v = x; }); off(); return { zustand: v.model.state, fehler: v.model.error, warnung: v.warning };`);
  if (st && !["idle", "starting"].includes(st.zustand)) break;
}
ergebnis.startOhneFingertipp = st?.zustand === "recording";
ergebnis.startFehler = st?.zustand === "recording" ? null : st;
log(`Start: ${st?.zustand}${st?.fehler ? ` (${st.fehler})` : ""}${st?.warnung ? ` · Warnung ${st.warnung}` : ""}`);
if (!ergebnis.startOhneFingertipp) { ergebnis.gruende.push(`Start ohne Fingertipp gelang nicht: ${JSON.stringify(st)}`); fertig(1); }

// 6. Mitschrift alle --takt Sekunden.
const LESEN = `let v = null; const off = ${P}.session.subscribe((x) => { v = x; }); off();
  const q = v.quality; const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
  window.__pdSt = window.__pdSt || {};
  if (v.folder) app.vault.adapter.list(v.folder).then(async (l) => { let b = 0; for (const f of l.files) { const s = await app.vault.adapter.stat(f); b += s?.size ?? 0; } window.__pdSt.bytes = b; window.__pdSt.dateien = l.files.length; }, () => {});
  return { zeit: new Date().toISOString(), zustand: v.model.state, ms: v.model.elapsedMs, segment: v.model.segment, fehler: v.model.error, warnung: v.warning, ordner: v.folder, notiz: v.notePath,
    pegelDb: q ? Math.round(q.levelDb) : null, sprache: q ? q.speaking : null, befunde: q ? q.active : null, jsHeapMb: mem, bytesOrdner: window.__pdSt.bytes ?? null, dateien: window.__pdSt.dateien ?? null,
    sichtbar: document.visibilityState };`;
const ende = Date.now() + DAUER * 1000;
let letzter = null; let ausfallSeit = null;
while (Date.now() < ende) {
  try {
    const z = await json(LESEN);
    appendFileSync(JSONL, `${JSON.stringify(z)}\n`);
    ergebnis.takte++; ergebnis.zustaende[z.zustand] = (ergebnis.zustaende[z.zustand] ?? 0) + 1; letzter = z; ausfallSeit = null;
    if (ergebnis.takte % Math.max(1, Math.round(60 / TAKT)) === 0) log(`${z.zustand} ${(z.ms / 60000).toFixed(1)} min · Pegel ${z.pegelDb} dB · ${z.bytesOrdner ?? "?"} Bytes · Heap ${z.jsHeapMb ?? "–"} MB`);
  } catch (e) {
    ergebnis.ausfaelle++; ausfallSeit ??= Date.now();
    appendFileSync(JSONL, `${JSON.stringify({ zeit: new Date().toISOString(), ausfall: String(e.message ?? e) })}\n`);
    log(`Gerät antwortet nicht (${e.message ?? e}); neu verbinden`);
    if (Date.now() - ausfallSeit > 120000) { ergebnis.gruende.push("Gerät über zwei Minuten nicht erreichbar; Aufnahme am Gerät läuft womöglich weiter, Johannes stoppt sie von Hand"); fertig(1); }
    try { ws.close(); } catch { /* weg */ } try { await verbinde(); } catch { /* nächster Takt */ }
  }
  await sleep(TAKT * 1000);
}

// 7. Stoppen und speichern.
await ev(`(() => { const s = ${P}.session; if (["recording","paused","interrupted"].includes(s.state())) void s.stop(); return true; })()`);
const t0 = Date.now(); let nach = null;
while (Date.now() - t0 < 180000) {
  await sleep(1000);
  nach = await json(`let v = null; const off = ${P}.session.subscribe((x) => { v = x; }); off(); return { zustand: v.model.state, ms: v.model.elapsedMs, fehler: v.model.error, ordner: v.folder, notiz: v.notePath };`);
  if (["done", "failed", "idle"].includes(nach?.zustand)) break;
}
ergebnis.stopp = { ...nach, speichernMs: Date.now() - t0 };
log(`Stopp: ${nach?.zustand} nach ${Date.now() - t0} ms, ${(nach?.ms / 60000).toFixed(1)} min aufgenommen`);
const ordner = nach?.ordner ?? letzter?.ordner ?? null;
if (ordner) {
  await ev(`(() => { window.__pdSt = window.__pdSt || {}; window.__pdSt.liste = null; app.vault.adapter.list(${JSON.stringify(ordner)}).then(async (l) => { const o = []; for (const f of l.files) { const s = await app.vault.adapter.stat(f); o.push({ pfad: f, bytes: s?.size ?? null }); } window.__pdSt.liste = o; }); return true; })()`);
  for (let i = 0; i < 20; i++) { await sleep(500); const l = await json(`return window.__pdSt.liste;`); if (l) { ergebnis.dateien = l; break; } }
}

// 8. Ankunft am Mac: Audiodatei gleich groß, ffprobe liest eine Dauer.
const audio = ergebnis.dateien.filter((f) => /\.(m4a|webm|mp4)$/i.test(f.pfad));
if (audio.length === 0) ergebnis.gruende.push("keine Audiodatei im Besprechungsordner am Gerät");
if (!MAC_VAULT) ergebnis.gruende.push("--mac-vault fehlt (oder CODING_COCKPIT_VAULT): Ankunft am Mac nicht geprüft");
else for (const f of audio) {
  const ziel = join(MAC_VAULT, f.pfad); const t1 = Date.now(); let da = false;
  while (Date.now() - t1 < SYNC_WARTEN * 1000) { if (existsSync(ziel) && statSync(ziel).size === f.bytes) { da = true; break; } await sleep(5000); }
  let dauerSek = null;
  if (da) { try { dauerSek = Number(JSON.parse(sh("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", ziel])).format.duration); } catch { dauerSek = null; } }
  const aufgenommen = (nach?.ms ?? 0) / 1000;
  const m = { pfad: f.pfad, bytesGeraet: f.bytes, angekommen: da, ankunftSek: da ? Math.round((Date.now() - t1) / 1000) : null, ffprobeSek: dauerSek, aufgenommenSek: aufgenommen };
  ergebnis.mac.push(m);
  log(`Mac: ${f.pfad} ${da ? `da nach ${m.ankunftSek} s, ffprobe ${dauerSek} s` : `nach ${SYNC_WARTEN} s nicht da`}`);
  if (!da) ergebnis.gruende.push(`${f.pfad} kam nicht am Mac an (${SYNC_WARTEN} s)`);
  else if (dauerSek === null) ergebnis.gruende.push(`${f.pfad}: ffprobe liest keine Dauer`);
}
// Bei mehreren Teildateien (Unterbrechung) zählt die Summe; Vertrag wie im Messtreiber: Dauer ≥ angezeigte Aufnahmezeit − 0,5 s.
const summe = ergebnis.mac.reduce((s, m) => s + (m.ffprobeSek ?? 0), 0);
if (ergebnis.mac.length > 0 && summe < (nach?.ms ?? 0) / 1000 - 0.5) ergebnis.gruende.push(`Audiodauer ${summe.toFixed(1)} s kürzer als die angezeigte Aufnahmezeit ${((nach?.ms ?? 0) / 1000).toFixed(1)} s`);
if (nach?.zustand !== "done") ergebnis.gruende.push(`Endzustand ${nach?.zustand} statt done`);
if ((ergebnis.zustaende.interrupted ?? 0) > 0) ergebnis.gruende.push(`${ergebnis.zustaende.interrupted} Takte im Zustand interrupted`);
ergebnis.urteil = ergebnis.gruende.length === 0 ? "bestanden" : "nicht bestanden";
const md = [
  "| Gerät | Vault | Plugin | Start ohne Fingertipp | Takte (Ausfälle) | aufgenommen | Speichern | Datei am Mac | ffprobe | Urteil | Grund |",
  "|---|---|---|---|---:|---:|---:|---|---:|---|---|",
  `| ${ergebnis.geraet} | ${ergebnis.vault} | ${ergebnis.plugin} | ${ergebnis.startOhneFingertipp ? "ja" : "nein"} | ${ergebnis.takte} (${ergebnis.ausfaelle}) | ${((nach?.ms ?? 0) / 60000).toFixed(1)} min | ${(ergebnis.stopp.speichernMs / 1000).toFixed(1)} s | ${ergebnis.mac.map((m) => (m.angekommen ? `da (${m.ankunftSek} s)` : "fehlt")).join(", ") || "–"} | ${summe.toFixed(1)} s | ${ergebnis.urteil} | ${ergebnis.gruende.join("; ") || "–"} |`,
].join("\n");
writeFileSync(join(a.aus, "ergebnis.md"), `${md}\n`);
console.log(`\n${md}\n`);
fertig(ergebnis.gruende.length === 0 ? 0 : 1);
