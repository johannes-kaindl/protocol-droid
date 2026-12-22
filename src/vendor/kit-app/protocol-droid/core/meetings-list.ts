// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/core/meetings-list.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { baseName } from "../../../code-kit/rel-path";
import { isInFolder } from "../../../code-kit/folder-scope";
import type { AssetSetId } from "./engine-manifest";

/** Liste der Besprechungen im Hub (Plan 2, Aufgabe 12). Rein, ohne `obsidian`-Import: Zeilenmodell, Sperrgründe und Fortschrittsansicht. */
export type MeetingStage = "recorded" | "transcribed";

export interface MeetingRow {
  path: string;
  /** Dateiname der Notiz ohne `.md` (Datum, Uhrzeit, Titel). */
  title: string;
  date: string;
  start: string;
  stage: MeetingStage;
  durationMin: number | null;
  source: "recording" | "import";
}

export interface MeetingEntry { path: string; frontmatter?: Record<string, unknown> | undefined }

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Ein leerer Wurzelordner ist die Vault-Wurzel und enthält alles (`root: true`), der Ordner selbst zählt nicht. */
function inFolder(path: string, root: string): boolean {
  return isInFolder(path, root, { root: true });
}

function rowOf(entry: MeetingEntry): MeetingRow | null {
  const fm = entry.frontmatter;
  if (fm === undefined || fm["type"] !== "meeting") return null;
  const name = baseName(entry.path);
  const duration = fm["duration_min"];
  const transcribed = fm["pd_stage"] === "transcribed" || (typeof fm["transcript"] === "string" && fm["transcript"] !== "");
  return {
    path: entry.path,
    title: name.endsWith(".md") ? name.slice(0, -3) : name,
    date: str(fm["date"]),
    start: str(fm["start"]),
    stage: transcribed ? "transcribed" : "recorded",
    durationMin: typeof duration === "number" && Number.isFinite(duration) ? duration : null,
    source: fm["source"] === "import" ? "import" : "recording",
  };
}

/** Die Besprechungen unter dem Zielordner (Notizen mit `type: meeting`), neueste zuerst; bei gleichem Beginn nach Pfad. */
export function meetingRows(entries: readonly MeetingEntry[], rootFolder: string): MeetingRow[] {
  const rows: MeetingRow[] = [];
  for (const e of entries) {
    if (!inFolder(e.path, rootFolder)) continue;
    const r = rowOf(e);
    if (r !== null) rows.push(r);
  }
  return rows.sort((a, b) => `${b.date} ${b.start}`.localeCompare(`${a.date} ${a.start}`) || a.path.localeCompare(b.path));
}

/** Was der Normalweg lädt: Laufzeit, Sprechertrennung, Sprachfindung und das gewählte Erkennungsmodell. Die Sprachfindung (`vad`, rund 2 MB) gehört dazu, obwohl Stufe 1 ohne sie laufen kann:
 *  ohne sie fehlen der Filter für Stille (Whisper erfindet dort Sätze, Review Focus 2) und die Modell-VAD der Aufnahme (P6 K1, gemessen am Code 2026-11-03). */
export function requiredSets(asrModel: AssetSetId): AssetSetId[] {
  return ["runtime", "diarization", "vad", asrModel];
}

export interface TranscribeContext {
  mobile: boolean;
  /** Eine Aufnahme läuft: Rechenlast würde sie stören. */
  recording: boolean;
  /** Mengen aus `requiredSets`, die nicht vollständig geladen sind. */
  missing: readonly AssetSetId[];
  /** Eine andere Transkription läuft schon. */
  busy: boolean;
}

export type TranscribeBlock = { reason: "mobile" | "recording" | "busy" } | { reason: "models-missing"; missing: readonly AssetSetId[] };

/** Warum „Transkribieren“ gesperrt ist; `null`, wenn nichts im Weg steht. Rangfolge: iPhone, Aufnahme, Modelle, laufender Lauf. */
export function transcribeBlock(ctx: TranscribeContext): TranscribeBlock | null {
  if (ctx.mobile) return { reason: "mobile" };
  if (ctx.recording) return { reason: "recording" };
  if (ctx.missing.length > 0) return { reason: "models-missing", missing: ctx.missing };
  if (ctx.busy) return { reason: "busy" };
  return null;
}

export interface JobProgressLike { stage: "decode" | "vad" | "diarization" | "asr" | "write"; done: number; total: number }

export interface JobProgressView { stage: JobProgressLike["stage"] | null; fraction: number | null }

/** Anteil für die Fortschrittsanzeige. Alle Stufen mit Zähler (`vad`, `diarization`, `asr`: ein Fenster von 30 s je Schritt) zeigen einen Anteil, sobald `total` bekannt ist; sonst unbestimmt. */
export function jobProgressView(p: JobProgressLike | null): JobProgressView {
  if (p === null) return { stage: null, fraction: null };
  const determinate = (p.stage === "diarization" || p.stage === "vad" || p.stage === "asr") && p.total > 0;
  return { stage: p.stage, fraction: determinate ? Math.min(1, Math.max(0, p.done / p.total)) : null };
}
