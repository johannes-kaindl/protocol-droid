// vendored from obsidian-kit@0.160.0, src/apps/protocol-droid/core/recording-log.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { isPlainObject } from "../../../code-kit/settings_schema";
import type { JournalEventKind } from "../../../code-kit/chunk-journal";

/** `aufnahme.json` im Besprechungsordner: was die Aufnahme enthält (Segmente in Reihenfolge) und was während der Aufnahme geschah.
 *  Stufe 1 findet die Audiodateien darüber, auch wenn die Notiz umbenannt wurde (Plan 2, Review Focus 5). Rein, ohne `obsidian`-Import. */
export const RECORDING_LOG_FILE = "aufnahme.json";

const EVENT_KINDS: readonly JournalEventKind[] = ["start", "pause", "resume", "interrupted", "segment", "stop", "recovered"];

export interface RecordingLogV1 {
  schema: "protocol-droid/recording";
  version: 1;
  /** ISO-Zeitstempel des Aufnahmebeginns. */
  startedAt: string;
  source: "recording" | "import";
  /** Dateinamen relativ zum Ordner, in Reihenfolge. */
  segments: { file: string; mime: string; bytes: number }[];
  events: { at: string; kind: JournalEventKind; segment?: number }[];
}

export function buildRecordingLog(input: Omit<RecordingLogV1, "schema" | "version">): RecordingLogV1 {
  return { schema: "protocol-droid/recording", version: 1, ...input };
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isIso = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(new Date(v).getTime());

/** Liest und prüft `aufnahme.json`. Kaputt, falsches Schema oder falsche Form heißt `null`, nie ein halbes Ergebnis. */
export function parseRecordingLog(text: string): RecordingLogV1 | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!isPlainObject(raw) || raw["schema"] !== "protocol-droid/recording" || raw["version"] !== 1) return null;
  const { startedAt, source, segments, events } = raw;
  if (!isIso(startedAt) || (source !== "recording" && source !== "import") || !Array.isArray(segments) || !Array.isArray(events)) return null;
  const outSegments: RecordingLogV1["segments"] = [];
  for (const s of segments) {
    if (!isPlainObject(s) || typeof s["file"] !== "string" || s["file"] === "" || typeof s["mime"] !== "string" || !isCount(s["bytes"])) return null;
    // Nur ein Dateiname im Ordner: kein Pfad, der aus ihm herausführt.
    if (s["file"].includes("/") || s["file"].includes("\\") || s["file"] === "..") return null;
    outSegments.push({ file: s["file"], mime: s["mime"], bytes: s["bytes"] });
  }
  const outEvents: RecordingLogV1["events"] = [];
  for (const e of events) {
    if (!isPlainObject(e) || !isIso(e["at"]) || typeof e["kind"] !== "string" || !(EVENT_KINDS as readonly string[]).includes(e["kind"])) return null;
    const segment = e["segment"];
    if (segment !== undefined && !isCount(segment)) return null;
    outEvents.push(segment === undefined ? { at: e["at"], kind: e["kind"] as JournalEventKind } : { at: e["at"], kind: e["kind"] as JournalEventKind, segment });
  }
  return { schema: "protocol-droid/recording", version: 1, startedAt, source, segments: outSegments, events: outEvents };
}
