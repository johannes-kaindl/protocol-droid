import {
  findUnfinished,
  JOURNAL_DIR,
  readManifest,
  recoverJournal,
  type BinaryStore,
  type FinalizedSegment,
  type JournalManifest,
} from "../vendor/code-kit/chunk-journal";
import { extensionForMime, sniffMime } from "../vendor/code-kit/audio-mime";
import { localTime } from "../vendor/code-kit/local-stamp";
import { joinVaultPath, normalizeVaultDir } from "../vendor/kit/vault-path";
import { meetingFrontmatter } from "../core/meeting";
import { buildRecordingLog, parseRecordingLog, RECORDING_LOG_FILE, type RecordingLogV1 } from "../core/recording-log";

/** Wiederherstellung unfertiger Aufnahmen und die gemeinsamen Helfer für Dateinamen und `aufnahme.json`. Importiert `obsidian` nicht;
 *  aus `recording-session.ts` herausgelöst (Plan 2, Aufgabe 7, Rest M16). */

export interface RecoveryDeps {
  store: BinaryStore;
  now(): Date;
  /** Kit `frontmatter-patch`: setzt die genannten Schlüssel, der Rest der Notiz bleibt byte-gleich. */
  updateFrontmatter(path: string, patch: Record<string, unknown>): Promise<void>;
}

export const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
/** Ordnerpfad in der Form, die Obsidians Adapter zurückgibt (ohne Rand-Schrägstriche, NFC); für Vergleiche, nie für Namen auf der Platte. */
export const canon = (path: string): string => normalizeVaultDir(path).normalize("NFC");

/** Segment 1 `aufnahme.<ext>`, ab 2 `aufnahme-<n>.<ext>` (Spec §3: Dateinamen nie überschreiben). */
export function audioFileName(segment: number, ext: string): string {
  return segment <= 1 ? `aufnahme.${ext}` : `aufnahme-${segment}.${ext}`;
}

export function extFor(mime: string): string | null {
  return mime === "application/octet-stream" ? null : extensionForMime(mime);
}

const MIME_BY_EXT: Record<string, string> = { m4a: "audio/mp4", webm: "audio/webm", ogg: "audio/ogg", mp3: "audio/mpeg", wav: "audio/wav" };

/** Mime-Typ zu einer Audiodatei nach der Endung; unbekannt heißt `application/octet-stream`. */
export function mimeForFile(file: string): string {
  const dot = file.lastIndexOf(".");
  return (dot === -1 ? undefined : MIME_BY_EXT[file.slice(dot + 1).toLowerCase()]) ?? "application/octet-stream";
}

const validDate = (s: string | undefined): Date | null => {
  if (s === undefined) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Ereignisse des Journals in der Form von `aufnahme.json`; Einträge mit ungültiger Zeit fallen weg. */
export function logEvents(manifest: JournalManifest | null): RecordingLogV1["events"] {
  return (manifest?.events ?? []).filter((e) => validDate(e.at) !== null).map((e) => ({ at: e.at, kind: e.kind, segment: e.segment }));
}

/** Schreibt `aufnahme.json` in `folder`, außer es liegt schon eine gültige da (die bleibt unverändert). Gibt zurück, ob geschrieben wurde. */
export async function writeRecordingLog(store: BinaryStore, folder: string, log: RecordingLogV1): Promise<boolean> {
  const path = joinVaultPath(folder, RECORDING_LOG_FILE);
  if (await store.exists(path)) {
    // Eine gültige Datei bleibt; ein abgeschnittenes JSON (Absturz mitten im Schreiben) wird ersetzt (P4 B5).
    let valid = false;
    try { valid = parseRecordingLog(new TextDecoder().decode(await store.readBinary(path))) !== null; } catch { valid = false; }
    if (valid) return false;
  }
  const bytes = new TextEncoder().encode(`${JSON.stringify(log, null, 2)}\n`);
  await store.writeBinary(path, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return true;
}

/** Container je Segment aus dem ersten Teil erkennen. Koppelt an das Teilnamensschema des Kits (`<segment>-<seq>.part`), das `recoverAll`-Test festhält. */
async function sniffExtensions(store: BinaryStore, folder: string): Promise<Map<number, string>> {
  const firstPart = new Map<number, { seq: number; path: string }>();
  try {
    for (const path of (await store.list(`${folder}/${JOURNAL_DIR}`)).files) {
      const m = /^(\d+)-(\d+)\.part$/.exec(baseName(path));
      if (m === null) continue;
      const segment = Number(m[1]);
      const seq = Number(m[2]);
      const cur = firstPart.get(segment);
      if (cur === undefined || seq < cur.seq) firstPart.set(segment, { seq, path });
    }
  } catch {
    return new Map();
  }
  const out = new Map<number, string>();
  for (const [segment, { path }] of firstPart) {
    try {
      const head = new Uint8Array((await store.readBinary(path)).slice(0, 16));
      const mime = sniffMime(head);
      const ext = mime === null ? null : extensionForMime(mime);
      if (ext !== null) out.set(segment, ext);
    } catch { /* unlesbar: Rückfall webm */ }
  }
  return out;
}

export interface RecoverEntry { folder: string; files: string[]; error?: string }

/** Stellt jede unfertige Aufnahme unter `rootFolder` wieder her und trägt `audio` (und `end`, wenn das Journal ein stop-Ereignis hat) in die Notiz ein.
 *  Schreibt außerdem `aufnahme.json` (ein vorhandenes bleibt unverändert). Ein kaputter Ordner blockiert die anderen nicht: sein Eintrag trägt `error`. */
export async function recoverAll(
  deps: RecoveryDeps,
  rootFolder: string,
  /** Ordner, die nicht angefasst werden (die laufende Aufnahme: `RecordingSession.activeFolder()`). Eine Funktion, die je Ordner neu gefragt wird:
   *  eine Aufnahme, die während der Wiederherstellung beginnt, darf nicht zusammengesetzt werden (P4 B4). */
  skip: readonly (string | null)[] | (() => readonly (string | null)[]) = [],
): Promise<RecoverEntry[]> {
  const out: RecoverEntry[] = [];
  const skipped = (f: string): boolean => (typeof skip === "function" ? skip() : skip).some((x) => x !== null && canon(x) === canon(f));
  for (const folder of await findUnfinished(deps.store, rootFolder)) {
    if (skipped(folder)) continue;
    const manifest = await readManifest(deps.store, folder);
    const sniffed = await sniffExtensions(deps.store, folder);
    let segments: FinalizedSegment[];
    try {
      segments = await recoverJournal(
        deps.store,
        folder,
        (segment, mime) => audioFileName(segment, extFor(mime) ?? sniffed.get(segment) ?? "webm"),
        () => deps.now(),
      );
    } catch (e) {
      out.push({ folder, files: [], error: `finalize-failed: ${message(e)}` });
      continue;
    }
    const files = segments.map((s) => s.path);
    if (files.length === 0) {
      out.push({ folder, files, error: "no-audio" });
      continue;
    }
    const entry: RecoverEntry = { folder, files };
    // `startedAt` aus einem beschädigten Manifest darf die Wiederherstellung nicht werfen (`localTime` und `toISOString` täten es bei ungültigem Datum).
    const start = validDate(manifest?.startedAt) ?? deps.now();
    try {
      const mimeOf = new Map((manifest?.segments ?? []).map((s) => [s.index, s.mimeType]));
      await writeRecordingLog(deps.store, folder, buildRecordingLog({
        startedAt: start.toISOString(),
        source: "recording",
        segments: segments.map((s) => {
          const file = baseName(s.path);
          const mime = mimeOf.get(s.segment);
          return { file, mime: mime !== undefined && mime !== "application/octet-stream" ? mime : mimeForFile(file), bytes: s.bytes };
        }),
        events: [...logEvents(manifest), { at: deps.now().toISOString(), kind: "recovered" as const }],
      }));
    } catch (e) {
      entry.error = `finalize-failed: ${message(e)}`;
    }
    const notePath = joinVaultPath(folder, `${baseName(folder)}.md`);
    try {
      if (await deps.store.exists(notePath)) {
        const stop = [...(manifest?.events ?? [])].reverse().find((ev) => ev.kind === "stop" && validDate(ev.at) !== null);
        const end = stop !== undefined ? validDate(stop.at) ?? undefined : undefined;
        const fm = meetingFrontmatter({ start, title: "", announced: false, audio: files, end });
        await deps.updateFrontmatter(notePath, end === undefined ? { audio: fm["audio"] } : { audio: fm["audio"], end: localTime(end), duration_min: fm["duration_min"] });
      } else {
        // Notiz oder Ordner wurde umbenannt: das Audio ist da, die Notiz bekommt keinen Verweis. Nicht still bleiben (P4 B6).
        entry.error ??= `note-update-failed: ${files.join(", ")} (${notePath} not found)`;
      }
    } catch (e) {
      entry.error ??= `finalize-failed: ${message(e)}`;
    }
    out.push(entry);
  }
  return out;
}

/** Die Wurzelordner, in denen nach unfertigen Aufnahmen gesucht wird: der eingestellte und alle gemerkten (M9: ein Ordnerwechsel in den Einstellungen
 *  lässt eine offene Aufnahme im alten Ordner nicht unauffindbar zurück). Normalisiert, ohne Doppelte, der eingestellte zuerst. */
export function recoveryRoots(current: string, known: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of [current, ...(known ?? [])]) {
    const c = canon(r);
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(normalizeVaultDir(r));
  }
  return out;
}

/** Unfertige Aufnahmen in allen Wurzeln; eine Wurzel, die es nicht mehr gibt, bricht die Suche der anderen nicht ab. */
export async function findUnfinishedIn(store: BinaryStore, roots: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const root of roots) {
    try {
      out.push(...(await findUnfinished(store, root)));
    } catch { /* Wurzel fehlt */ }
  }
  return out;
}

/** Unfertige Aufnahmen in einer Wurzel; `null`, wenn die Suche scheitert (anders als `[]`: „nichts gefunden“). */
export async function listUnfinished(store: BinaryStore, root: string): Promise<string[] | null> {
  try { return await findUnfinished(store, root); } catch { return null; }
}

/** Wie {@link recoverAll} über alle Wurzeln. */
export async function recoverAllIn(deps: RecoveryDeps, roots: readonly string[], skip: readonly (string | null)[] | (() => readonly (string | null)[]) = []): Promise<RecoverEntry[]> {
  const out: RecoverEntry[] = [];
  for (const root of roots) {
    try {
      // Ein gemerkter Ordner, den es nicht mehr gibt, hat nichts Offenes.
      if (root !== "" && !(await deps.store.exists(root))) continue;
      out.push(...(await recoverAll(deps, root, skip)));
    } catch (e) {
      out.push({ folder: root, files: [], error: `finalize-failed: ${message(e)}` });
    }
  }
  return out;
}
