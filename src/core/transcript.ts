import type { QualityKind } from "../vendor/code-kit/audio-quality";
import type { AttributedText, ClusterOptions, SpeakerTurn } from "../vendor/code-kit/diarization";
import type { SpeechRegion } from "../vendor/code-kit/speech-regions";
import type { Device } from "./worker-protocol";

/** `transkript.json`, Stufe 1 (Spec §3). Zeiten in Sekunden auf der Achse der Aufnahme (die Dateien eines Besprechungsordners der Reihe nach aneinandergehängt).
 *  Rein, ohne `obsidian`-Import. */
export const TRANSCRIPT_FILE = "transkript.json";
/** Längste Dauer, die Stufe 1 annimmt (Minuten): die längste gemessene Aufnahme ohne Absturz (K6, 90 min, Spitze netto 3,9 GB, M5; M1 offen, decisions.md). */
export const MAX_STAGE1_MIN = 90;
/** Eine VAD-Lücke ab dieser Länge ist eine Pause. */
export const PAUSE_MIN_SEC = 2;

/** Anteil der Dauer von [start, end], der in Sprachbereichen liegt (0 bis 1). Ein Segment ohne Dauer zählt als 1, wenn sein Punkt in einem Bereich liegt, sonst 0. */
function speechShare(start: number, end: number, regions: readonly SpeechRegion[]): number {
  const dur = end - start;
  if (!(dur > 0)) return regions.some((r) => start >= r.start && start <= r.end) ? 1 : 0;
  let inside = 0;
  for (const r of regions) inside += Math.max(0, Math.min(end, r.end) - Math.max(start, r.start));
  return Math.min(1, inside / dur);
}

/** Whisper erfindet bei Stille und Rauschen Sätze (Review Focus 2). ASR-Segmente, die zu weniger als `minShare` in VAD-Sprache liegen, werden verworfen. */
export function filterBySpeech<T extends { start: number; end: number }>(segments: readonly T[], regions: readonly SpeechRegion[], minShare = 0.3): T[] {
  return segments.filter((s) => speechShare(s.start, s.end, regions) >= minShare);
}

export interface AxisSegmentLike { file: string; offsetSec: number; durationSec: number }

export type TranscriptEventKind = "meeting-start" | "meeting-end" | "turn-start" | "turn-end" | "pause" | "interrupted" | "resumed";

export interface TranscriptV1 {
  schema: "protocol-droid/transcript";
  version: 1;
  meeting: string;
  createdAt: string;
  pluginVersion: string;
  source: "recording" | "import";
  language: string;
  audio: { file: string; offsetSec: number; durationSec: number; wallStart: string | null }[];
  engine: {
    kind: "renderer";
    asr: { model: string; revision: string; device: Device };
    diarization: { segmentation: string; embedding: string; stepSec: number; clustering: ClusterOptions };
    vad: { model: string } | null;
    timingsMs: Record<string, number>;
  };
  /** `person-1` … in der Reihenfolge des ersten Auftretens. */
  speakers: { id: string; firstStart: number; speechSec: number }[];
  /** `id` ist `s-0001`, `s-0002` …; `speaker` ist `null`, wenn kein Sprecher zugeordnet werden konnte. */
  segments: { id: string; start: number; end: number; speaker: string | null; text: string; words?: { text: string; start: number; end: number }[] }[];
  /** `end` nur bei `pause`: Ende der Lücke. */
  events: { t: number; kind: TranscriptEventKind; speaker?: string; end?: number }[];
  quality: { kind: QualityKind; start: number; end: number }[];
}

export interface TranscriptInput {
  meeting: string;
  createdAt: Date;
  pluginVersion: string;
  source: "recording" | "import";
  language: string;
  axis: readonly AxisSegmentLike[];
  /** Je Datei der Achse die Wanduhrzeit des Beginns (ISO) oder `null`. */
  wallStarts: readonly (string | null)[];
  turns: readonly SpeakerTurn[];
  segments: readonly AttributedText[];
  speech: readonly SpeechRegion[] | null;
  quality: readonly { kind: QualityKind; start: number; end: number }[];
  recordingEvents: readonly { t: number; kind: "interrupted" | "resumed" }[];
  engine: TranscriptV1["engine"];
}

const round3 = (x: number): number => Math.round(x * 1000) / 1000;
const personId = (n: number): string => `person-${n}`;

const ORDER: Record<TranscriptEventKind, number> = {
  // Bei gleicher Zeit: eine Unterbrechung am Ende eines Segments kommt vor dem Fortsetzen am Anfang des nächsten (beide liegen auf der Achse an derselben Stelle).
  "meeting-start": 0, "turn-end": 1, interrupted: 2, resumed: 3, "turn-start": 4, pause: 5, "meeting-end": 6,
};

export function buildTranscript(input: TranscriptInput): TranscriptV1 {
  // Sprecher-Nummern aus der Sprechertrennung sind schon nach erstem Auftreten vergeben; hier werden sie nach der frühesten Redezeit neu durchgezählt, damit
  // `person-1` immer der ist, der als Erster spricht, auch wenn die Eingabe anders sortiert war.
  const firstTurnStart = new Map<number, number>();
  const speechSecOf = new Map<number, number>();
  for (const t of input.turns) {
    firstTurnStart.set(t.speaker, Math.min(firstTurnStart.get(t.speaker) ?? Infinity, t.start));
    speechSecOf.set(t.speaker, (speechSecOf.get(t.speaker) ?? 0) + Math.max(0, t.end - t.start));
  }
  const ordered = [...firstTurnStart.entries()].sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(([k]) => k);
  const idOf = new Map(ordered.map((k, i) => [k, personId(i + 1)]));
  const speakerId = (k: number | null): string | null => (k === null ? null : idOf.get(k) ?? null);

  const total = input.axis.reduce((end, a) => Math.max(end, a.offsetSec + a.durationSec), 0);
  const events: TranscriptV1["events"] = [{ t: 0, kind: "meeting-start" }];
  for (const t of input.turns) {
    const id = speakerId(t.speaker);
    if (id === null) continue;
    events.push({ t: round3(t.start), kind: "turn-start", speaker: id }, { t: round3(t.end), kind: "turn-end", speaker: id });
  }
  if (input.speech !== null) {
    for (let i = 1; i < input.speech.length; i++) {
      const prev = input.speech[i - 1];
      const cur = input.speech[i];
      if (prev && cur && cur.start - prev.end >= PAUSE_MIN_SEC) events.push({ t: round3(prev.end), kind: "pause", end: round3(cur.start) });
    }
  }
  for (const e of input.recordingEvents) events.push({ t: round3(e.t), kind: e.kind });
  events.push({ t: round3(total), kind: "meeting-end" });
  events.sort((a, b) => a.t - b.t || ORDER[a.kind] - ORDER[b.kind]);

  return {
    schema: "protocol-droid/transcript",
    version: 1,
    meeting: input.meeting,
    createdAt: input.createdAt.toISOString(),
    pluginVersion: input.pluginVersion,
    source: input.source,
    language: input.language,
    audio: input.axis.map((a, i) => ({ file: a.file, offsetSec: round3(a.offsetSec), durationSec: round3(a.durationSec), wallStart: input.wallStarts[i] ?? null })),
    engine: input.engine,
    speakers: ordered.map((k, i) => ({ id: personId(i + 1), firstStart: round3(firstTurnStart.get(k) ?? 0), speechSec: round3(speechSecOf.get(k) ?? 0) })),
    segments: input.segments.map((s, i) => ({
      id: `s-${String(i + 1).padStart(4, "0")}`,
      start: round3(s.start),
      end: round3(s.end),
      speaker: speakerId(s.speaker),
      text: s.text.trim(),
      ...(s.words !== undefined ? { words: s.words.map((w) => ({ text: w.text, start: round3(w.start), end: round3(w.end) })) } : {}),
    })),
    events,
    quality: input.quality.map((q) => ({ kind: q.kind, start: round3(q.start), end: round3(q.end) })),
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isArr = (v: unknown, each: (x: unknown) => boolean): boolean => Array.isArray(v) && v.every(each);
const EVENT_KINDS: readonly string[] = ["meeting-start", "meeting-end", "turn-start", "turn-end", "pause", "interrupted", "resumed"];
const QUALITY_KINDS: readonly string[] = ["silent", "too-quiet", "noisy", "clipping", "no-speech"];

/** Liest und prüft `transkript.json`. Fremdes Schema, falsche Version, kaputtes JSON oder falsche Form heißt `null`. */
export function parseTranscript(text: string): TranscriptV1 | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!isObj(raw) || raw["schema"] !== "protocol-droid/transcript" || raw["version"] !== 1) return null;
  const ok =
    isStr(raw["meeting"]) && isStr(raw["createdAt"]) && isStr(raw["pluginVersion"]) && isStr(raw["language"]) &&
    (raw["source"] === "recording" || raw["source"] === "import") &&
    isArr(raw["audio"], (a) => isObj(a) && isStr(a["file"]) && isNum(a["offsetSec"]) && isNum(a["durationSec"]) && (a["wallStart"] === null || isStr(a["wallStart"]))) &&
    isObj(raw["engine"]) &&
    isArr(raw["speakers"], (s) => isObj(s) && isStr(s["id"]) && isNum(s["firstStart"]) && isNum(s["speechSec"])) &&
    isArr(raw["segments"], (s) => isObj(s) && isStr(s["id"]) && isNum(s["start"]) && isNum(s["end"]) && (s["speaker"] === null || isStr(s["speaker"])) && isStr(s["text"]) &&
      (s["words"] === undefined || isArr(s["words"], (w) => isObj(w) && isStr(w["text"]) && isNum(w["start"]) && isNum(w["end"])))) &&
    isArr(raw["events"], (e) => isObj(e) && isNum(e["t"]) && isStr(e["kind"]) && EVENT_KINDS.includes(e["kind"])) &&
    isArr(raw["quality"], (q) => isObj(q) && isStr(q["kind"]) && QUALITY_KINDS.includes(q["kind"]) && isNum(q["start"]) && isNum(q["end"]));
  return ok ? (raw as unknown as TranscriptV1) : null;
}

const NAME = /^transkript(?:-(\d+))?\.json$/;

/** Der nächste freie Name: `transkript.json`, dann `transkript-2.json` … Überschreibt nie; nach dem höchsten vorhandenen Zähler, damit die neueste Fassung auch die höchste Nummer trägt. */
export function nextTranscriptName(existing: readonly string[]): string {
  let max = 0;
  for (const name of existing) {
    const m = NAME.exec(name);
    if (m === null) continue;
    max = Math.max(max, m[1] === undefined ? 1 : Number(m[1]));
  }
  return max === 0 ? TRANSCRIPT_FILE : `transkript-${max + 1}.json`;
}
