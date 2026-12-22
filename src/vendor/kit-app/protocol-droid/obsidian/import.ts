// vendored from obsidian-kit@0.160.0, src/apps/protocol-droid/obsidian/import.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { baseName } from "../../../code-kit/rel-path";
import type { PcmBuffer } from "../../../code-kit/pcm";
import { meetingBaseName, meetingFrontmatter } from "../core/meeting";
import { planImport } from "../core/import-plan";
import { buildRecordingLog, RECORDING_LOG_FILE } from "../core/recording-log";
import { errorMessage } from "../../../code-kit/error-message";
import { mimeForFileName } from "../../../code-kit/audio-mime";
import { decodeVerdict, sizeVerdict } from "../../../code-kit/decode-limit";
import type { ImportLimit } from "../core/import-limit";
import { decimalSeparator } from "../strings";

/** Import fertiger Audiodateien (Plan 2, Aufgabe 8): aus dem Vault oder vom Gerät. Importiert `obsidian` nicht; alles Äußere kommt über `ImportDeps`.
 *  Die Quelle wird nur gelesen, nie verschoben oder gelöscht. Vor dem Anlegen wird die Datei probedekodiert: was sich nicht dekodieren lässt, legt nichts an
 *  (Review Focus 3). */
export type ImportSource =
  | { kind: "vault"; path: string }
  | { kind: "file"; name: string; modified: Date; bytes: ArrayBuffer };

export interface ImportDeps {
  readBinary(path: string): Promise<ArrayBuffer>;
  stat(path: string): Promise<{ mtime: number; size?: number } | null>;
  /** Längen- und Größengrenze je Plattform; die Datei wird vor dem Lesen und vor dem Dekodieren gegen sie geprüft (Werte in `core/import-limit.ts`). */
  limit: ImportLimit;
  /** `decodeToMono(…, 16000, …)`. Darf den übergebenen Puffer verbrauchen. */
  decode(bytes: ArrayBuffer): Promise<PcmBuffer>;
  /** Derselbe Weg wie die Aufnahme (`createMeetingFolder`): Ordner und Notiz, nie in einen bestehenden Ordner; `frontmatter` bekommt den endgültigen Ordner. */
  createMeeting(base: string, frontmatter: (folder: string) => Record<string, unknown>): Promise<{ folder: string; notePath: string }>;
  /** Räumt den soeben angelegten Ordner samt Notiz weg (Schreiben der Audiodatei scheiterte). Best effort. */
  discardMeeting(created: { folder: string; notePath: string }): Promise<void>;
  writeBinary(path: string, data: ArrayBuffer): Promise<void>;
  writeText(path: string, text: string): Promise<void>;
}

export type ImportError = "unsupported" | "undecodable" | "write-failed" | "too-large" | "too-long";
export type ImportResult = { notePath: string } | { error: ImportError; detail: string; durationUnknown?: true };

export async function importAudio(src: ImportSource, deps: ImportDeps): Promise<ImportResult> {
  let name: string;
  let modified: Date;
  let bytes: ArrayBuffer;
  if (src.kind === "file") {
    ({ name, modified, bytes } = src);
  } else {
    name = baseName(src.path);
    try {
      const st = await deps.stat(src.path);
      if (st === null) return { error: "undecodable", detail: `${src.path}: file not found` };
      modified = new Date(st.mtime);
      const tooBig = st.size === undefined ? null : sizeVerdict(st.size, deps.limit, { decimalSeparator: decimalSeparator() });
      if (tooBig !== null) return { ...tooBig, detail: `${name}: ${tooBig.detail}` };
      bytes = await deps.readBinary(src.path);
    } catch (e) {
      return { error: "undecodable", detail: `${src.path}: ${errorMessage(e)}` };
    }
  }

  const plan = planImport(name, modified);
  if ("error" in plan) return { error: "unsupported", detail: plan.ext === "" ? name : `.${plan.ext}` };

  const verdict = decodeVerdict(bytes, deps.limit, { decimalSeparator: decimalSeparator() });
  if (verdict !== null) return { ...verdict, detail: `${name}: ${verdict.detail}` };

  // Probedekodieren auf einer Kopie: das Dekodieren darf den Puffer verbrauchen, geschrieben wird das Original.
  let pcm: PcmBuffer;
  try {
    pcm = await deps.decode(bytes.slice(0));
  } catch (e) {
    return { error: "undecodable", detail: `${name}: ${errorMessage(e)}` };
  }
  if (!(pcm.samples.length > 0) || !(pcm.sampleRate > 0)) return { error: "undecodable", detail: `${name}: no audio` };
  const durationMs = Math.round((pcm.samples.length / pcm.sampleRate) * 1000);
  const end = new Date(plan.start.getTime() + durationMs);

  let created: { folder: string; notePath: string };
  try {
    created = await deps.createMeeting(meetingBaseName(plan.start, plan.title), (folder) =>
      meetingFrontmatter({ start: plan.start, title: plan.title, announced: false, audio: [`${folder}/${plan.audioName}`], end, source: "import" }),
    );
  } catch (e) {
    return { error: "write-failed", detail: errorMessage(e) };
  }
  try {
    await deps.writeBinary(`${created.folder}/${plan.audioName}`, bytes);
    const log = buildRecordingLog({
      startedAt: plan.start.toISOString(),
      source: "import",
      segments: [{ file: plan.audioName, mime: mimeForFileName(plan.audioName) ?? "application/octet-stream", bytes: bytes.byteLength }],
      events: [],
    });
    await deps.writeText(`${created.folder}/${RECORDING_LOG_FILE}`, `${JSON.stringify(log, null, 2)}\n`);
  } catch (e) {
    await deps.discardMeeting(created).catch(() => undefined);
    return { error: "write-failed", detail: errorMessage(e) };
  }
  return { notePath: created.notePath };
}
