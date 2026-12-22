// vendored from code-kit@0.131.0, src/ts/pure/chunk-journal.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-02), shaped by its first consumer protocol-droid (a meeting recorder that must survive a crash).
// A recording is written as small parts plus a manifest while it runs; `finalize` (or, after a crash, `recoverJournal`)
// concatenates the parts into the audio file, reads the file back, and deletes parts and journal only when the length
// matches the sum of the parts (pattern of `qnalog`: never delete what you have not verified). A target that existed before the call is never
// deleted; it is not overwritten either, except a shorter file that is byte-for-byte the beginning of the joined parts (an aborted write, K2a); a target this call wrote and could not verify is removed again (the parts stay). Pure: no DOM, no Node, no `obsidian`; the caller supplies a `BinaryStore` (in Obsidian a thin
// wrapper over `app.vault.adapter`) and the clock.
//
// Layout inside the recording folder `<dir>`:
//   <dir>/.recording-parts/manifest.json      version, start, segments with their parts, events
//   <dir>/.recording-parts/<segment>-<seq>.part   one part, seq counts from 1 per segment
// A segment is one continuous encoder run (a pause that stops the encoder starts a new one, maybe with another mime type).

import { extensionForMime, sniffMime } from "./audio-mime";
import { bytesEqual } from "./bytes-equal";
import { baseName, isPathSegment } from "./rel-path";
import { isRecord } from "./is-record";

/** The storage the journal needs; the shape of Obsidian's `DataAdapter`. `list` returns FULL store paths (not bare names). `""` is the store root. */
export interface BinaryStore {
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
  writeBinary(path: string, data: ArrayBuffer): Promise<void>;
  readBinary(path: string): Promise<ArrayBuffer>;
  list(dir: string): Promise<{ files: string[]; folders: string[] }>;
  remove(path: string): Promise<void>;
  rmdir(path: string, recursive: boolean): Promise<void>;
}

export type JournalEventKind = "start" | "pause" | "resume" | "interrupted" | "segment" | "stop" | "recovered";
/** `segment` is the segment running when the event was booked (0 before the first). */
export interface JournalEvent {
  kind: JournalEventKind;
  at: string;
  offsetMs: number;
  segment: number;
}
export interface JournalManifest {
  version: 1;
  startedAt: string;
  segments: { index: number; mimeType: string; startOffsetMs: number; parts: { seq: number; bytes: number }[] }[];
  events: JournalEvent[];
}

/** Name of the journal folder, relative to the recording folder. */
export const JOURNAL_DIR = ".recording-parts";
const MANIFEST_FILE = "manifest.json";
const PART_NAME = /^(\d+)-(\d+)\.part$/;
const UNKNOWN_MIME = "application/octet-stream";

export interface FinalizedSegment {
  segment: number;
  /** Full store path of the written audio file. */
  path: string;
  bytes: number;
  parts: number;
  /** True only when recovery had no usable manifest: segments and mime types were guessed from the part file names. */
  reconstructed: boolean;
}

export interface Journal {
  /** The recording folder the journal currently writes into; changes after {@link Journal.rebase}. */
  readonly dir: string;
  readonly manifest: Readonly<JournalManifest>;
  /** Starts a segment and returns its index (from 1). `offsetMs` (recording time at the start) is kept in the manifest; the caller books a matching `segment` event itself if it wants one. */
  beginSegment(mimeType: string, offsetMs: number): Promise<number>;
  /** Writes the part, then the manifest: after a crash the manifest never lists a part that is not on disk. */
  appendPart(segment: number, data: ArrayBuffer): Promise<void>;
  event(kind: JournalEventKind, offsetMs: number): Promise<void>;
  /** The recording folder was renamed or moved to `newDir` (`""` = store root) while the journal is open: from the next write on, the
   *  journal writes there. Queued behind the writes that are already running, so no write lands half in the old and half in the new
   *  folder. Checks that `newDir` holds this journal's manifest (the folder moved WITH its `.recording-parts`) and throws otherwise,
   *  keeping the old `dir`. */
  rebase(newDir: string): Promise<void>;
  /** `fileFor` returns a file NAME relative to the recording folder. `[]` means the recording contained no audio data (no segment had
   *  a part; the journal is removed): callers must surface this as an error. */
  finalize(fileFor: (segment: number, mimeType: string) => string): Promise<FinalizedSegment[]>;
}

function join(dir: string, name: string): string {
  const base = dir.replace(/\/+$/, "");
  return base === "" ? name : `${base}/${name}`;
}
const journalPath = (dir: string): string => join(dir, JOURNAL_DIR);
const partFile = (segment: number, seq: number): string => `${segment}-${seq}.part`;

function encodeManifest(manifest: JournalManifest): ArrayBuffer {
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
function isSegmentShape(v: unknown): boolean {
  return (
    isRecord(v) &&
    isCount(v.index) &&
    typeof v.mimeType === "string" &&
    Array.isArray(v.parts) &&
    v.parts.every((p: unknown) => isRecord(p) && isCount(p.seq) && isCount(p.bytes))
  );
}
function isEventShape(v: unknown): boolean {
  return isRecord(v) && typeof v.kind === "string" && typeof v.at === "string" && typeof v.offsetMs === "number" && isCount(v.segment);
}

/** The manifest of the unfinished recording in the recording folder `dir` (`""` = store root). A manifest that is missing, cannot
 *  be read or parsed, or does not have the expected shape is `null`. Read-only; callers use it to show what an interrupted recording holds. */
export function readManifest(store: BinaryStore, dir: string): Promise<JournalManifest | null> {
  return readManifestAt(store, journalPath(dir));
}

/** A manifest that cannot be read, parsed or does not have the expected shape is `null`, exactly like a missing one. */
async function readManifestAt(store: BinaryStore, journalDir: string): Promise<JournalManifest | null> {
  try {
    const path = join(journalDir, MANIFEST_FILE);
    if (!(await store.exists(path))) return null;
    const parsed: unknown = JSON.parse(new TextDecoder().decode(await store.readBinary(path)));
    if (typeof parsed !== "object" || parsed === null) return null;
    const m = parsed as Partial<JournalManifest>;
    if (m.version !== 1 || typeof m.startedAt !== "string" || !Array.isArray(m.segments) || !Array.isArray(m.events)) return null;
    return m.segments.every(isSegmentShape) && m.events.every(isEventShape) ? (m as JournalManifest) : null;
  } catch {
    return null;
  }
}

interface SegmentPlan {
  index: number;
  mimeType: string;
  /** Store paths of the parts, in seq order. */
  partPaths: string[];
}

async function readJoined(store: BinaryStore, plan: SegmentPlan): Promise<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (const partPath of plan.partPaths) {
    const chunk = new Uint8Array(await store.readBinary(partPath));
    chunks.push(chunk);
    total += chunk.byteLength;
  }
  const buffer = new ArrayBuffer(total);
  const joined = new Uint8Array(buffer);
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.byteLength;
  }
  return buffer;
}

/** True when `head` is a strictly shorter beginning of `whole`. */
function isPrefix(head: Uint8Array, whole: Uint8Array): boolean {
  if (head.byteLength >= whole.byteLength) return false;
  for (let i = 0; i < head.byteLength; i++) if (head[i] !== whole[i]) return false;
  return true;
}

interface Target {
  plan: SegmentPlan;
  path: string;
  /** What finalizing does with the target file: create it, replace an aborted write, or leave it because it already is complete. */
  action: "write" | "replace" | "keep";
}

/** The target file of every segment that has a part. Read-only; the one place that decides it, for finalizing and for
 *  {@link planRecovery}. Throws if a name is not a file name, two segments map to one file, or a target exists that is neither
 *  byte-for-byte the joined parts of its segment nor a shorter beginning of them. */
async function resolveTargets(
  store: BinaryStore,
  dir: string,
  plans: SegmentPlan[],
  fileFor: (segment: number, mimeType: string) => string,
): Promise<Target[]> {
  const targets: Target[] = [];
  for (const plan of plans) {
    if (plan.partPaths.length === 0) continue; // no empty file for a segment that never delivered a part
    const name = fileFor(plan.index, plan.mimeType);
    if (!isPathSegment(name)) throw new Error(`chunk-journal: "${name}" is not a file name (segment ${plan.index})`);
    const path = join(dir, name);
    const twin = targets.find((t) => t.path === path);
    if (twin !== undefined) throw new Error(`chunk-journal: segments ${twin.plan.index} and ${plan.index} map to the same file ${path}`);
    let action: Target["action"] = "write";
    if (await store.exists(path)) {
      const joined = new Uint8Array(await readJoined(store, plan));
      const existing = new Uint8Array(await store.readBinary(path));
      if (bytesEqual(joined, existing)) action = "keep";
      // a shorter file that is the beginning of the joined parts is an aborted write (the app was closed while "saving")
      else if (isPrefix(existing, joined)) action = "replace";
      else throw new Error(`chunk-journal: target file already exists: ${path}`);
    }
    targets.push({ plan, path, action });
  }
  return targets;
}

/** The common end of `Journal.finalize` and `recoverJournal`. Throws before writing anything if a target exists that is not
 *  byte-for-byte the joined parts of its segment; such a target is an earlier, interrupted finalize and counts as written and
 *  verified, so a retry (recovery) can finish. A shorter target that is the beginning of the joined parts is an aborted write
 *  and is replaced; any other existing target stays an error and is never touched. Deletes parts and the journal folder only after every segment is written and
 *  read back with the right length. Returns `[]` (and removes the journal) when no segment has a part. */
async function finalizeSegments(
  store: BinaryStore,
  dir: string,
  plans: SegmentPlan[],
  fileFor: (segment: number, mimeType: string) => string,
  reconstructed: boolean,
): Promise<FinalizedSegment[]> {
  const targets = await resolveTargets(store, dir, plans, fileFor);

  const result: FinalizedSegment[] = [];
  for (const { plan, path, action } of targets) {
    let total: number;
    if (action === "keep") {
      total = (await store.readBinary(path)).byteLength;
    } else {
      const joined = await readJoined(store, plan);
      total = joined.byteLength;
      let problem: Error | null = null;
      try {
        await store.writeBinary(path, joined);
        const written = (await store.readBinary(path)).byteLength;
        if (written !== total) {
          problem = new Error(`chunk-journal: segment ${plan.index} written as ${written} bytes, the parts sum to ${total} (${path}); parts and journal are kept`);
        }
      } catch (error) {
        problem = error instanceof Error ? error : new Error(String(error));
      }
      if (problem !== null) {
        // The file was created by this call and is unverified (disk full, interrupted write): remove it, the parts stay the source,
        // so a later recovery is not blocked by it. Files that existed before this call never get here.
        try {
          if (await store.exists(path)) await store.remove(path);
        } catch {
          throw new Error(`${problem.message}; the incomplete file ${path} could not be removed, delete it by hand before recovering`);
        }
        throw problem;
      }
    }
    result.push({ segment: plan.index, path, bytes: total, parts: plan.partPaths.length, reconstructed });
  }

  for (const plan of plans) for (const partPath of plan.partPaths) await store.remove(partPath);
  await store.rmdir(journalPath(dir), true);
  return result;
}

/** Starts a journal in the recording folder `dir` (`""` = store root). Throws if a journal is already there: an unfinished
 *  recording is recovered with {@link recoverJournal}, never clobbered. */
export async function openJournal(store: BinaryStore, initialDir: string, now: () => Date): Promise<Journal> {
  let dir = initialDir;
  let jdir = journalPath(dir);
  if (await store.exists(jdir)) throw new Error(`chunk-journal: ${dir === "" ? "the store root" : dir} already holds an unfinished recording (${jdir}); recover it first`);
  if (dir !== "" && !(await store.exists(dir))) await store.mkdir(dir);
  await store.mkdir(jdir);
  const manifest: JournalManifest = { version: 1, startedAt: now().toISOString(), segments: [], events: [] };
  const saveManifest = (): Promise<void> => store.writeBinary(join(jdir, MANIFEST_FILE), encodeManifest(manifest));
  await saveManifest();

  // One write at a time: a caller that does not await `appendPart` must not interleave two manifest writes.
  let tail: Promise<void> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  const currentSegment = (): number => manifest.segments[manifest.segments.length - 1]?.index ?? 0;

  return {
    get dir(): string {
      return dir;
    },
    manifest,
    rebase: (newDir) =>
      serial(async () => {
        const next = journalPath(newDir);
        if (!(await store.exists(join(next, MANIFEST_FILE)))) throw new Error(`chunk-journal: ${newDir === "" ? "the store root" : newDir} does not hold this journal (${join(next, MANIFEST_FILE)} is missing)`);
        dir = newDir;
        jdir = next;
      }),
    beginSegment: (mimeType, offsetMs) =>
      serial(async () => {
        const index = manifest.segments.length + 1;
        manifest.segments.push({ index, mimeType, startOffsetMs: offsetMs, parts: [] });
        await saveManifest();
        return index;
      }),
    appendPart: (segment, data) =>
      serial(async () => {
        const entry = manifest.segments.find((s) => s.index === segment);
        if (entry === undefined) throw new Error(`chunk-journal: segment ${segment} was never begun`);
        const seq = entry.parts.length + 1;
        await store.writeBinary(join(jdir, partFile(segment, seq)), data);
        entry.parts.push({ seq, bytes: data.byteLength });
        await saveManifest();
      }),
    event: (kind, offsetMs) =>
      serial(async () => {
        manifest.events.push({ kind, at: now().toISOString(), offsetMs, segment: currentSegment() });
        await saveManifest();
      }),
    finalize: (fileFor) =>
      serial(() =>
        finalizeSegments(
          store,
          dir,
          manifest.segments.map((s) => ({
            index: s.index,
            mimeType: s.mimeType,
            partPaths: [...s.parts].sort((a, b) => a.seq - b.seq).map((p) => join(jdir, partFile(s.index, p.seq))),
          })),
          fileFor,
          false,
        ),
      ),
  };
}

/** The direct subfolders of `root` (`""` = store root) that hold a journal, i.e. unfinished recordings. One level, no recursion. */
export async function findUnfinished(store: BinaryStore, root: string): Promise<string[]> {
  const { folders } = await store.list(root);
  const found: string[] = [];
  for (const folder of folders) if (await store.exists(journalPath(folder))) found.push(folder);
  return found.sort();
}

/** {@link findUnfinished} over several roots (e.g. the current recordings folder and the ones used before). A root that cannot be listed (gone, no
 *  access) is skipped and does not stop the search in the others. Roots are searched in the given order; a folder found twice is listed twice. */
export async function findUnfinishedIn(store: BinaryStore, roots: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const root of roots) {
    try {
      out.push(...(await findUnfinished(store, root)));
    } catch { /* root is gone */ }
  }
  return out;
}

/** {@link findUnfinished}, but `null` when the search itself fails — unlike `[]`, which means "nothing found". */
export async function findUnfinishedOrNull(store: BinaryStore, root: string): Promise<string[] | null> {
  try { return await findUnfinished(store, root); } catch { return null; }
}

/** What the journal folder in `dir` holds, as recovery reads it: the manifest and one plan per segment with parts on disk.
 *  Read-only. Throws if there is no journal or the manifest lists a part the folder lacks. */
async function scanJournal(store: BinaryStore, dir: string): Promise<{ manifest: JournalManifest | null; plans: SegmentPlan[] }> {
  const jdir = journalPath(dir);
  if (!(await store.exists(jdir))) throw new Error(`chunk-journal: no journal in ${dir === "" ? "the store root" : dir}`);
  const manifest = await readManifestAt(store, jdir);

  const onDisk = new Map<number, Map<number, string>>(); // segment -> seq -> store path
  for (const file of (await store.list(jdir)).files) {
    const m = PART_NAME.exec(baseName(file));
    if (m === null) continue;
    const segment = Number(m[1]);
    const seq = Number(m[2]);
    const seqs = onDisk.get(segment) ?? new Map<number, string>();
    seqs.set(seq, file);
    onDisk.set(segment, seqs);
  }

  if (manifest !== null) {
    const missing: string[] = [];
    for (const s of manifest.segments) for (const p of s.parts) if (onDisk.get(s.index)?.has(p.seq) !== true) missing.push(partFile(s.index, p.seq));
    if (missing.length > 0) throw new Error(`chunk-journal: the manifest lists parts that are not on disk: ${missing.join(", ")}; nothing was changed`);
  }

  const mimeOf = new Map((manifest?.segments ?? []).map((s) => [s.index, s.mimeType] as const));
  const plans: SegmentPlan[] = [];
  for (const index of [...onDisk.keys()].sort((a, b) => a - b)) {
    const partPaths = [...(onDisk.get(index) ?? new Map<number, string>())].sort((a, b) => a[0] - b[0]).map(([, path]) => path);
    let mimeType = mimeOf.get(index);
    if (mimeType === undefined || extensionForMime(mimeType) === null) {
      // No manifest entry, or one that names no known container (`application/octet-stream`, empty, a type `extensionForMime` does not
      // know): the first bytes tell what it is (webm, mp4, ogg, wav). If they do not, a manifest type is kept as written (it is the only
      // statement there is; dropping it would lose it silently) and a missing or blank one becomes `application/octet-stream`.
      const first = partPaths[0];
      const sniffed = first !== undefined ? sniffMime(new Uint8Array(await store.readBinary(first)).subarray(0, 16)) : null;
      mimeType = sniffed ?? (mimeType === undefined || mimeType.trim() === "" ? UNKNOWN_MIME : mimeType);
    }
    plans.push({ index, mimeType, partPaths });
  }
  return { manifest, plans };
}

export interface PlannedSegment extends FinalizedSegment {
  /** The type `fileFor` was asked with: from the manifest, or sniffed from the first bytes. */
  mimeType: string;
  /** `write`: the file does not exist yet; `replace`: a shorter file from an aborted write is overwritten; `keep`: the complete file is
   *  already there, recovery only removes the parts. */
  action: "write" | "replace" | "keep";
}

/** What {@link recoverJournal} would do with the journal in `dir`, without writing, removing or creating anything: one entry per
 *  audio file, in segment order, for a dry run. It reads the journal with the same code as recovery, so it throws what recovery
 *  throws before it assembles (no journal, a listed part missing, a foreign target file, a bad or doubled name). It cannot
 *  foresee a write that fails or comes back short. `[]` means recovery would only remove the journal (no audio data). Reads every
 *  part, to count the bytes. Recovery also books a `recovered` event in the manifest before it assembles. */
export async function planRecovery(
  store: BinaryStore,
  dir: string,
  fileFor: (segment: number, mimeType: string) => string,
): Promise<PlannedSegment[]> {
  const { manifest, plans } = await scanJournal(store, dir);
  const result: PlannedSegment[] = [];
  for (const { plan, path, action } of await resolveTargets(store, dir, plans, fileFor)) {
    let bytes = 0;
    for (const partPath of plan.partPaths) bytes += (await store.readBinary(partPath)).byteLength;
    result.push({ segment: plan.index, path, bytes, parts: plan.partPaths.length, reconstructed: manifest === null, mimeType: plan.mimeType, action });
  }
  return result;
}

/** Assembles an unfinished recording after a crash. The parts come from the folder LISTING (a part written before the crash but
 *  not yet in the manifest still counts); the manifest supplies mime types and events. A manifest that is missing, unreadable or
 *  unparseable means: segments are rebuilt from the part file names, the mime type is sniffed from the first bytes of the first part
 *  (`application/octet-stream` if unknown), `reconstructed: true`.
 *  The first bytes also decide when the manifest HAS the segment but its mime type names no container `extensionForMime` knows
 *  (`application/octet-stream`, empty, an unknown type; since Welle 39, order K7, carrier protocol-droid `recovery.ts` `sniffExtensions`).
 *  Recognised: WebM/Matroska (`1A 45 DF A3`), MP4 (`ftyp` at offset 4, reported as `audio/mp4`), Ogg (`OggS`), WAV (`RIFF`…`WAVE`); not
 *  MP3 or anything else. A KNOWN manifest type wins over the bytes (`audio/webm` over an mp4 head): the manifest is what the recorder
 *  negotiated, and the carrier did the same. Bytes that tell nothing keep an unknown manifest type as written.
 *  A part the manifest lists but the folder lacks throws and deletes nothing. A target file left by an interrupted earlier finalize
 *  counts as written if it equals the joined parts; any other existing target throws. `[]` means the recording contained no audio
 *  data (the journal is removed): callers must surface this as an error. */
export async function recoverJournal(
  store: BinaryStore,
  dir: string,
  fileFor: (segment: number, mimeType: string) => string,
  now: () => Date,
): Promise<FinalizedSegment[]> {
  const { manifest, plans } = await scanJournal(store, dir);
  if (manifest !== null) {
    const last = manifest.events[manifest.events.length - 1];
    manifest.events.push({
      kind: "recovered",
      at: now().toISOString(),
      offsetMs: last?.offsetMs ?? 0,
      segment: manifest.segments[manifest.segments.length - 1]?.index ?? 0,
    });
    await store.writeBinary(join(journalPath(dir), MANIFEST_FILE), encodeManifest(manifest));
  }
  return finalizeSegments(store, dir, plans, fileFor, manifest === null);
}
