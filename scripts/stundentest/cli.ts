/**
 * Synthetischer Stundentest — Befehlszeile (Messrahmen Welle 38, `docs/internal/messrahmen.md`). Aufruf über `scripts/stundentest/stundentest.sh <befehl> …`.
 *
 *   wahrheit  [--gespraech <txt>] [--aus <json>]                Wahrheit mit geplanten Zeiten aus dem Gesprächstext (Vorgabe: die Fixture im Repo)
 *   attrappen [--wahrheit <json>] --ordner <dir>                Attrappen-Transkripte exakt, falsch, leer samt erwartet.json
 *   rechne    [--wahrheit <json>] --transkript <name>=<pfad> …  Kontrollproben, dann WER und Sprecherzuordnung je Transkript; Tabelle auf stdout und nach --aus
 *             [--wer-max 0.2] [--sprecher-min 0.85] [--aus <md>] [--json <json>]
 *   trocken   [--ordner <dir>]                                  Trockenlauf mit Gegenprobe: exakt muss bestehen, falsch und leer müssen mit der erwarteten Zahl durchfallen
 *   tempo     --ordner <dir> (--faktor 1.3 | --ziel-wpm 157)    ST1.wav, ST1-24k.wav und ST1.truth.json einer Synthese aufs Tempo bringen (ffmpeg atempo, Ausgang die Fassung *-x1.0.*), Manifest synthese.json stempeln;
 *             [--anmerkung <text>]                              --ziel-wpm rechnet den Faktor als Ziel geteilt durch die Wörter je Minute der Fassung 1,0 (auf 0,01 gerundet)
 *
 * Exit: 0 alles bestanden (bei `trocken`: Gegenprobe hält), 1 mindestens ein Lauf nicht bestanden (bei `trocken`: Gegenprobe verletzt), 2 Eingabe oder Kontrollprobe ungültig.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { parseTranscript } from "../../src/vendor/kit-app/protocol-droid/core/transcript.js";
import { ATTRAPPEN_ARTEN, attrappe } from "./attrappe.js";
import { SCHWELLEN_VORGABE, bewerte, hypotheseAusTranskript, kontrollproben, pruefe, tabelle, type Schwellen, type Wahrheit, type Zeile } from "./bewertung.js";
import { faktorFuerZiel, passtZurDatei, tempoWahrheit, woerterJeMinute } from "./tempo.js";
import { baueWahrheit } from "./wahrheit.js";

const REPO = process.env.PD_REPO ?? process.cwd();
const FIXTURE_TEXT = join(REPO, "tests/fixtures/stundentest/gespraech.txt");
const FIXTURE_WAHRHEIT = join(REPO, "tests/fixtures/stundentest/ST1.truth.json");

class Ungueltig extends Error {}

function leseWahrheit(pfad: string): Wahrheit {
  const w = JSON.parse(readFileSync(pfad, "utf8")) as Partial<Wahrheit>;
  if (typeof w.id !== "string" || !Array.isArray(w.speakers) || !Array.isArray(w.segments) || w.segments.some((s) => typeof s.text !== "string" || typeof s.speaker !== "string")) {
    throw new Ungueltig(`${pfad}: keine Wahrheitsdatei (id, speakers, segments mit speaker und text)`);
  }
  return w as Wahrheit;
}

function leseTranskript(pfad: string): ReturnType<typeof hypotheseAusTranskript> {
  const t = parseTranscript(readFileSync(pfad, "utf8"));
  if (t === null) throw new Ungueltig(`${pfad}: kein transkript.json des Plugins (Schema protocol-droid/transcript, Version 1)`);
  return hypotheseAusTranskript(t);
}

function kontrolleOderAbbruch(w: Wahrheit): void {
  const k = kontrollproben(w);
  const z = `Kontrollproben ${w.id}: selbst WER ${k.selbstWer} Sprecher ${k.selbst}; vertauscht ${k.vertauscht}; ein Sprecher ${k.einSprecher.toFixed(4)} (erwartet ${k.erwartetEinSprecher.toFixed(4)}); zufällig ${k.zufall.toFixed(4)} (< 0,7)`;
  console.log(`${k.ok ? "ok" : "UNGÜLTIG"} · ${z}`);
  if (!k.ok) throw new Ungueltig("Kontrollproben des Bewerters nicht bestanden, Auswertung ungültig (CORE-TEST-20)");
}

function rechne(w: Wahrheit, laeufe: { name: string; pfad: string }[], s: Schwellen): Zeile[] {
  kontrolleOderAbbruch(w);
  return laeufe.map(({ name, pfad }) => {
    const b = bewerte(w, leseTranskript(pfad));
    return { name, bewertung: b, pruefung: pruefe(b, s) };
  });
}

function schreibe(pfad: string | undefined, inhalt: string): void {
  if (pfad === undefined) return;
  writeFileSync(pfad, inhalt);
  console.log(`→ ${pfad}`);
}

function main(argv: string[]): number {
  const [befehl, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      gespraech: { type: "string" }, aus: { type: "string" }, wahrheit: { type: "string" }, ordner: { type: "string" },
      transkript: { type: "string", multiple: true }, "wer-max": { type: "string" }, "sprecher-min": { type: "string" }, json: { type: "string" },
      faktor: { type: "string" }, "ziel-wpm": { type: "string" }, anmerkung: { type: "string" },
    },
  });
  const wahrheitPfad = resolve(values.wahrheit ?? FIXTURE_WAHRHEIT);

  if (befehl === "wahrheit") {
    const w = baueWahrheit(readFileSync(resolve(values.gespraech ?? FIXTURE_TEXT), "utf8"));
    const aus = resolve(values.aus ?? FIXTURE_WAHRHEIT);
    writeFileSync(aus, `${JSON.stringify(w, null, 1)}\n`);
    console.log(`${aus}: ${w.segments.length} Abschnitte, ${String(w.meta?.["woerter"])} Wörter, geplant ${(w.durationSec / 60).toFixed(1)} min`);
    return 0;
  }

  if (befehl === "attrappen" || befehl === "trocken") {
    const ordner = resolve(values.ordner ?? join(tmpdir(), `pd-stundentest-trocken-${process.pid}`));
    mkdirSync(ordner, { recursive: true });
    const w = leseWahrheit(wahrheitPfad);
    const erwartet: Record<string, { wer: number; sprecher: number }> = {};
    for (const art of ATTRAPPEN_ARTEN) {
      const a = attrappe(w, art);
      writeFileSync(join(ordner, `${art}.transkript.json`), JSON.stringify(a.transkript, null, 1));
      erwartet[art] = a.erwartet;
    }
    writeFileSync(join(ordner, "erwartet.json"), JSON.stringify(erwartet, null, 1));
    console.log(`Attrappen nach ${ordner}: ${ATTRAPPEN_ARTEN.join(", ")}`);
    if (befehl === "attrappen") return 0;

    const zeilen = rechne(w, ATTRAPPEN_ARTEN.map((art) => ({ name: `attrappe-${art}`, pfad: join(ordner, `${art}.transkript.json`) })), SCHWELLEN_VORGABE);
    const md = tabelle(zeilen);
    console.log(`\n${md}\n`);
    schreibe(join(ordner, "trockenlauf.md"), `${md}\n`);
    const verstoesse: string[] = [];
    for (const z of zeilen) {
      const art = z.name.replace("attrappe-", "");
      const e = erwartet[art];
      if (e === undefined) continue;
      const sollBestehen = art === "exakt";
      if (z.pruefung.bestanden !== sollBestehen) verstoesse.push(`${z.name}: ${z.pruefung.bestanden ? "bestanden" : "durchgefallen"}, erwartet ${sollBestehen ? "bestanden" : "durchgefallen"}`);
      if (Math.abs(z.bewertung.wer - e.wer) > 1e-9) verstoesse.push(`${z.name}: WER ${z.bewertung.wer} statt ${e.wer}`);
      if (Math.abs(z.bewertung.sprecher - e.sprecher) > 1e-9) verstoesse.push(`${z.name}: Sprecher ${z.bewertung.sprecher} statt ${e.sprecher}`);
    }
    console.log(verstoesse.length === 0 ? "Gegenprobe hält: exakt besteht, falsch und leer fallen mit der erwarteten Zahl durch." : `GEGENPROBE VERLETZT:\n  ${verstoesse.join("\n  ")}`);
    return verstoesse.length === 0 ? 0 : 1;
  }

  if (befehl === "rechne") {
    const laeufe = (values.transkript ?? []).map((t) => {
      const i = t.indexOf("=");
      return i > 0 ? { name: t.slice(0, i), pfad: resolve(t.slice(i + 1)) } : { name: t, pfad: resolve(t) };
    });
    if (laeufe.length === 0) throw new Ungueltig("rechne: mindestens ein --transkript <name>=<pfad>");
    const s: Schwellen = {
      werMax: values["wer-max"] !== undefined ? Number(values["wer-max"]) : SCHWELLEN_VORGABE.werMax,
      sprecherMin: values["sprecher-min"] !== undefined ? Number(values["sprecher-min"]) : SCHWELLEN_VORGABE.sprecherMin,
    };
    if (!Number.isFinite(s.werMax) || !Number.isFinite(s.sprecherMin)) throw new Ungueltig("rechne: --wer-max und --sprecher-min sind Zahlen");
    const w = leseWahrheit(wahrheitPfad);
    const zeilen = rechne(w, laeufe, s);
    const md = tabelle(zeilen);
    console.log(`\n${md}\n`);
    schreibe(values.aus, `${md}\n`);
    schreibe(values.json, JSON.stringify({ wahrheit: wahrheitPfad, schwellen: s, zeilen }, null, 1));
    return zeilen.every((z) => z.pruefung.bestanden) ? 0 : 1;
  }

  if (befehl === "tempo") {
    if (values.ordner === undefined || (values.faktor === undefined) === (values["ziel-wpm"] === undefined)) throw new Ungueltig("tempo: --ordner <dir> und genau eins von --faktor <zahl>, --ziel-wpm <zahl>");
    const ordner = resolve(values.ordner);
    const dauer = (pfad: string): number => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", pfad], { encoding: "utf8" }).trim());
    const basis = (name: string): string => name.replace(/(\.[a-z]+)$/u, "-x1.0$1");
    const wPfad = join(ordner, "ST1.truth.json");
    for (const name of ["ST1.wav", "ST1-24k.wav", "ST1.truth.json"]) {
      const quelle = join(ordner, name);
      if (!existsSync(join(ordner, basis(name)))) {
        if (!existsSync(quelle)) throw new Ungueltig(`tempo: ${quelle} fehlt`);
        if (name.endsWith(".json") && (JSON.parse(readFileSync(quelle, "utf8")) as Wahrheit).meta?.["tempo"] !== undefined) throw new Ungueltig(`tempo: ${quelle} trägt schon ein Tempo und es gibt keine Fassung 1,0`);
        copyFileSync(quelle, join(ordner, basis(name)));
      }
    }
    const w1 = leseWahrheit(join(ordner, basis("ST1.truth.json")));
    const wpm1 = woerterJeMinute(w1, dauer(join(ordner, basis("ST1-24k.wav"))));
    const zielWpm = values["ziel-wpm"] === undefined ? undefined : Number(values["ziel-wpm"]);
    const faktor = zielWpm === undefined ? Number(values.faktor) : faktorFuerZiel(wpm1, zielWpm);
    console.log(`Fassung 1,0: ${wpm1} Wörter je Minute; Faktor ${faktor}${zielWpm === undefined ? "" : ` (Ziel ${zielWpm})`}`);
    const version = execFileSync("ffmpeg", ["-version"], { encoding: "utf8" }).split("\n")[0]?.split(" ")[2] ?? "?";
    const werkzeug = `ffmpeg ${version} atempo=${faktor}`;
    const w = tempoWahrheit(w1, faktor, werkzeug);
    const ergebnis: Record<string, unknown> = { faktor, werkzeug, wpmFassung1: wpm1, zielWpm: zielWpm ?? null, anmerkung: values.anmerkung ?? null };
    for (const [name, extra] of [["ST1-24k.wav", []], ["ST1.wav", ["-ar", "16000", "-ac", "1", "-sample_fmt", "s16"]]] as const) {
      const von = join(ordner, basis(name));
      execFileSync("ffmpeg", ["-v", "error", "-y", "-i", von, "-filter:a", `atempo=${faktor}`, ...extra, join(ordner, name)]);
      const d0 = dauer(von), d1 = dauer(join(ordner, name));
      const soll = d0 / faktor;
      const p = passtZurDatei(w, d1);
      ergebnis[name] = { dauerVorher: d0, dauerNachher: d1, soll: Math.round(soll * 1000) / 1000, wpmVorher: woerterJeMinute(w1, d0), wpmNachher: woerterJeMinute(w, d1), wahrheit: p };
      console.log(`${name}: ${d0.toFixed(2)} s → ${d1.toFixed(2)} s (soll ${soll.toFixed(2)}), ${woerterJeMinute(w1, d0)} → ${woerterJeMinute(w, d1)} Wörter je Minute; letzte Endzeit ${p.letztesEnde} s, Abstand ${p.abstand} s ${p.ok ? "ok" : "PASST NICHT"}`);
      if (Math.abs(d1 - soll) > 0.5 || !p.ok) throw new Ungueltig(`tempo: ${name} passt nicht zur Wahrheit oder zum Faktor`);
    }
    writeFileSync(wPfad, `${JSON.stringify(w, null, 1)}\n`);
    const mPfad = join(ordner, "synthese.json");
    if (existsSync(mPfad)) {
      const m = JSON.parse(readFileSync(mPfad, "utf8")) as Record<string, unknown>;
      writeFileSync(mPfad, `${JSON.stringify({ ...m, tempo: ergebnis }, null, 1)}\n`);
    }
    console.log(`→ ${wPfad} (Tempo ${faktor}), Manifest ${existsSync(mPfad) ? "gestempelt" : "fehlt"}`);
    return 0;
  }

  throw new Ungueltig(`Unbekannter Befehl „${befehl ?? ""}“ (bekannt: wahrheit, attrappen, rechne, trocken, tempo)`);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 2;
}
