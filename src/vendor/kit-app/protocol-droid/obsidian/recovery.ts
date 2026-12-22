// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/obsidian/recovery.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import {
  findUnfinished,
  JOURNAL_DIR,
  planRecovery,
  readManifest,
  recoverJournal,
  type BinaryStore,
  type FinalizedSegment,
  type JournalManifest,
} from "../../../code-kit/chunk-journal";
import { extensionForMime, mimeForFileName } from "../../../code-kit/audio-mime";
import { errorMessage } from "../../../code-kit/error-message";
import { baseName } from "../../../code-kit/rel-path";
import { localTime } from "../../../code-kit/local-stamp";
import { canonVaultDir, joinVaultPath, normalizeVaultDir } from "../../../kit/vault-path";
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


/** Segment 1 `aufnahme.<ext>`, ab 2 `aufnahme-<n>.<ext>` (Spec §3: Dateinamen nie überschreiben). */
export function audioFileName(segment: number, ext: string): string {
  return segment <= 1 ? `aufnahme.${ext}` : `aufnahme-${segment}.${ext}`;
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

export interface RecoverEntry {
  folder: string;
  files: string[];
  error?: string;
  /** Geänderte Besprechungsnotiz. */
  note?: string;
  /** Geschriebene `aufnahme.json`. */
  log?: string;
}

/** Was eine Wiederherstellung täte, ohne zu schreiben: je unfertigem Ordner die Audio-Dateien und, wenn vorhanden, die Notiz, die einen Verweis bekäme.
 *  Dieselbe Namensregel und Überspringliste wie {@link recoverAll}. */
export async function planRecoveryIn(deps: RecoveryDeps, roots: readonly string[], skip: readonly (string | null)[] = []): Promise<RecoverEntry[]> {
  const skipped = (f: string): boolean => skip.some((x) => x !== null && canonVaultDir(x) === canonVaultDir(f));
  const out: RecoverEntry[] = [];
  for (const root of roots) {
    try {
      if (root !== "" && !(await deps.store.exists(root))) continue;
      for (const folder of await findUnfinished(deps.store, root)) {
        if (skipped(folder)) continue;
        try {
          const planned = await planRecovery(deps.store, folder, (segment, mime) => audioFileName(segment, extensionForMime(mime) ?? "webm"));
          const files = planned.map((p) => p.path);
          const note = joinVaultPath(folder, `${baseName(folder)}.md`);
          const entry: RecoverEntry = { folder, files };
          if (files.length > 0) entry.log = joinVaultPath(folder, RECORDING_LOG_FILE);
          if (files.length === 0) entry.error = "no-audio";
          else if (await deps.store.exists(note)) entry.note = note;
          else entry.error = `note-update-failed: ${files.join(", ")} (${note} not found)`;
          out.push(entry);
        } catch (e) {
          out.push({ folder, files: [], error: `finalize-failed: ${errorMessage(e)}` });
        }
      }
    } catch (e) {
      out.push({ folder: root, files: [], error: `finalize-failed: ${errorMessage(e)}` });
    }
  }
  return out;
}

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
  const skipped = (f: string): boolean => (typeof skip === "function" ? skip() : skip).some((x) => x !== null && canonVaultDir(x) === canonVaultDir(f));
  for (const folder of await findUnfinished(deps.store, rootFolder)) {
    if (skipped(folder)) continue;
    // Eine Aufnahme, die während des Laufs zu Ende ging, hat ihr Journal schon selbst zusammengesetzt.
    if (!(await deps.store.exists(joinVaultPath(folder, JOURNAL_DIR)))) continue;
    const manifest = await readManifest(deps.store, folder);
    let segments: FinalizedSegment[];
    try {
      segments = await recoverJournal(
        deps.store,
        folder,
        // Ein unbekannter Manifest-Mime (`application/octet-stream`) kommt schon aus den Bytes gelesen an (code-kit 0.96.0, K7).
        (segment, mime) => audioFileName(segment, extensionForMime(mime) ?? "webm"),
        () => deps.now(),
      );
    } catch (e) {
      out.push({ folder, files: [], error: `finalize-failed: ${errorMessage(e)}` });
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
      const wrote = await writeRecordingLog(deps.store, folder, buildRecordingLog({
        startedAt: start.toISOString(),
        source: "recording",
        segments: segments.map((s) => {
          const file = baseName(s.path);
          const mime = mimeOf.get(s.segment);
          return { file, mime: mime !== undefined && mime !== "application/octet-stream" ? mime : (mimeForFileName(file) ?? "application/octet-stream"), bytes: s.bytes };
        }),
        events: [...logEvents(manifest), { at: deps.now().toISOString(), kind: "recovered" as const }],
      }));
      if (wrote) entry.log = joinVaultPath(folder, RECORDING_LOG_FILE);
    } catch (e) {
      entry.error = `finalize-failed: ${errorMessage(e)}`;
    }
    const notePath = joinVaultPath(folder, `${baseName(folder)}.md`);
    try {
      if (await deps.store.exists(notePath)) {
        const stop = [...(manifest?.events ?? [])].reverse().find((ev) => ev.kind === "stop" && validDate(ev.at) !== null);
        const end = stop !== undefined ? validDate(stop.at) ?? undefined : undefined;
        const fm = meetingFrontmatter({ start, title: "", announced: false, audio: files, end });
        await deps.updateFrontmatter(notePath, end === undefined ? { audio: fm["audio"] } : { audio: fm["audio"], end: localTime(end), duration_min: fm["duration_min"] });
        entry.note = notePath;
      } else {
        // Notiz oder Ordner wurde umbenannt: das Audio ist da, die Notiz bekommt keinen Verweis. Nicht still bleiben (P4 B6).
        entry.error ??= `note-update-failed: ${files.join(", ")} (${notePath} not found)`;
      }
    } catch (e) {
      entry.error ??= `finalize-failed: ${errorMessage(e)}`;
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
    const c = canonVaultDir(r);
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(normalizeVaultDir(r));
  }
  return out;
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
      out.push({ folder: root, files: [], error: `finalize-failed: ${errorMessage(e)}` });
    }
  }
  return out;
}
