// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/obsidian/stage1.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { OfflineContextLike } from "../../../code-kit/decode-audio";
import { attributeSpeakers, type SpeakerTurn, type TimedText } from "../../../code-kit/diarization";
import { filterBySpeech, speechRegions, type SpeechRegion } from "../../../code-kit/speech-regions";
import { collapseRepeatedRuns } from "../../../code-kit/repeat-collapse";
import { asrModel, DEFAULT_DIARIZE, type AssetSetId } from "../core/engine-manifest";
import { parseRecordingLog, RECORDING_LOG_FILE, type RecordingLogV1 } from "../core/recording-log";
import { qualityTimeline } from "../../../code-kit/audio-quality";
import { buildTranscript, MAX_STAGE1_MIN, nextTranscriptName, type TranscriptV1 } from "../core/transcript";
import { errorMessage } from "../../../code-kit/error-message";
import type { WorkerProgress } from "../core/worker-protocol";
import { AudioDecodeError, decodeToTimeline, type AudioTimeline } from "../../../code-kit/decode-audio";
import type { KeyedJob, KeyedJobState } from "../../../code-kit/keyed-job";
import type { EngineHost } from "./engine-host";
import { joinVaultPath, vaultDirname } from "../../../kit/vault-path";
import { parseLinkTarget } from "../../../kit/link-target";

/** Stufe 1 (Plan 2, Aufgabe 9): aus den Audiodateien einer Besprechung ein `transkript.json` mit Sprechern, Zeiten, Pausen, Unterbrechungen und Qualitätsbefunden.
 *  Importiert `obsidian` nicht; Vault, Engine und Uhr kommen über `Stage1Deps`. Überschreibt nie (`nextTranscriptName`). */
/** Der eine Lauf von Stufe 1 (code-kit `keyed-job`), Schlüssel ist der Notizpfad. */
export type TranscribeJobs = KeyedJob<Stage1Progress, Stage1Result>;
export type JobState = KeyedJobState<Stage1Progress>;

export type Stage1Error = "recording-active" | "engine-missing" | "audio-missing" | "undecodable" | "too-long" | "cancelled" | "worker-failed" | "write-failed";

export interface Stage1Progress { stage: "decode" | "vad" | "diarization" | "asr" | "write"; done: number; total: number }

export interface NoteHandle { path: string }

export interface Stage1Deps {
  engine: Pick<EngineHost, "status" | "ensure" | "vad" | "diarize" | "transcribe">;
  isRecording(): boolean;
  now(): Date;
  pluginVersion: string;
  readText(path: string): Promise<string | null>;
  readBinary(path: string): Promise<ArrayBuffer>;
  /** Dateinamen (ohne Pfad) im Ordner. */
  list(folder: string): Promise<string[]>;
  writeText(path: string, text: string): Promise<void>;
  frontmatter(note: NoteHandle): Record<string, unknown>;
  patchFrontmatter(note: NoteHandle, patch: Record<string, unknown>): Promise<void>;
  /** Pfad der verlinkten Datei, aufgelöst wie von Obsidian (`resolveLinkTarget`), oder `null`. */
  resolveLink(link: string, from: NoteHandle): string | null;
  createContext: (channels: number, length: number, sampleRate: number) => OfflineContextLike;
  settings(): { meetingLanguage: "de" | "en" | "auto"; asrModel: AssetSetId };
  /** Obergrenze des Audios in Minuten; Vorgabe `MAX_STAGE1_MIN` (nur Tests überschreiben sie). */
  maxStage1Min?: number;
}

export type Stage1Result = { transcriptPath: string } | { error: Stage1Error; detail: string };


/** Der Pfad eines `audio`-Eintrags (Wikilink, Markdown-Link oder bloßer Pfad), ohne Anzeige und Anker. */
function linkTarget(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  return parseLinkTarget(raw)?.path || null;
}

/** Die Audiodateien in Reihenfolge: zuerst über `aufnahme.json` im Ordner der Notiz (überlebt Umbenennen der Notiz), liegt die Datei dort nicht mehr (verschoben),
 *  je Segment über den gleichrangigen `audio`-Link der Notiz (Obsidian passt ihn beim Verschieben an); ohne Protokoll über die Links. */
async function findAudio(note: NoteHandle, deps: Stage1Deps, log: RecordingLogV1 | null): Promise<{ files: string[] } | { missing: string }> {
  const audio = deps.frontmatter(note)["audio"];
  const links = (Array.isArray(audio) ? audio : audio === undefined || audio === null ? [] : [audio]).map(linkTarget);
  const resolve = (link: string | null): string | null => (link === null ? null : deps.resolveLink(link, note));
  if (log !== null && log.segments.length > 0) {
    const folder = vaultDirname(note.path);
    const present = new Set(await deps.list(folder).catch(() => null) ?? log.segments.map((s) => s.file));
    const files: string[] = [];
    for (const [i, seg] of log.segments.entries()) {
      const own = joinVaultPath(folder, seg.file);
      if (present.has(seg.file)) { files.push(own); continue; }
      // Gleich viele Links wie Segmente: der Link gleichen Platzes; sonst der Link mit demselben Dateinamen.
      const link = links.length === log.segments.length ? links[i] ?? null : links.find((l) => l !== null && l.split("/").pop() === seg.file) ?? null;
      const moved = resolve(link);
      if (moved === null) return { missing: link === null ? own : `${own}, ${link}` };
      files.push(moved);
    }
    return { files };
  }
  if (links.length === 0) return { missing: `${note.path}: no audio` };
  const files: string[] = [];
  for (const link of links) {
    const path = resolve(link);
    if (path === null) return { missing: link ?? note.path };
    files.push(path);
  }
  return { files };
}

/** Ereignisse aus `aufnahme.json` auf die Achse: Unterbrechung am Ende des laufenden Segments, Fortsetzen am Anfang des nächsten. */
function recordingEventsOnAxis(log: RecordingLogV1 | null, axis: AudioTimeline["segments"]): { t: number; kind: "interrupted" | "resumed" }[] {
  if (log === null) return [];
  const out: { t: number; kind: "interrupted" | "resumed" }[] = [];
  for (const e of log.events) {
    if (e.kind === "interrupted" && e.segment !== undefined) {
      const seg = axis[e.segment - 1];
      if (seg) out.push({ t: seg.offsetSec + seg.durationSec, kind: "interrupted" });
    } else if (e.kind === "segment" && e.segment !== undefined && e.segment >= 2) {
      const seg = axis[e.segment - 1];
      if (seg) out.push({ t: seg.offsetSec, kind: "resumed" });
    }
  }
  return out;
}

function wallStartsOf(log: RecordingLogV1 | null, count: number): (string | null)[] {
  if (log === null) return Array.from({ length: count }, () => null);
  return Array.from({ length: count }, (_, i) => (i === 0 ? log.startedAt : log.events.find((e) => e.kind === "segment" && e.segment === i + 1)?.at ?? null));
}

/** Sprach-Urteil je Zeitpunkt aus sortierten Bereichen; die Zeitpunkte kommen aufsteigend (Rahmen der Qualitätsmessung), der Zeiger wandert mit. */
function speechLookup(regions: readonly SpeechRegion[]): (t: number) => boolean {
  let i = 0;
  return (t) => {
    while (i < regions.length && (regions[i]?.end ?? Infinity) < t) i++;
    const r = regions[i];
    return r !== undefined && t >= r.start && t <= r.end;
  };
}

export async function runStage1(note: NoteHandle, deps: Stage1Deps, onProgress: (p: Stage1Progress) => void, signal: AbortSignal): Promise<Stage1Result> {
  const fail = (error: Stage1Error, detail: string): Stage1Result => ({ error, detail });
  const cancelled = (): boolean => signal.aborted;
  // Rechenlast während einer laufenden Aufnahme würde die Aufnahme stören (Review Focus 1).
  if (deps.isRecording()) return fail("recording-active", "");

  const settings = deps.settings();
  const model = asrModel(settings.asrModel);
  if (model === undefined) return fail("engine-missing", settings.asrModel);
  const sets: AssetSetId[] = ["runtime", "diarization", model.id];
  for (const id of sets) {
    if ((await deps.engine.status(id)) !== "complete") return fail("engine-missing", id);
  }

  const folder = vaultDirname(note.path);
  const logText = await deps.readText(joinVaultPath(folder, RECORDING_LOG_FILE)).catch(() => null);
  const log = logText === null ? null : parseRecordingLog(logText);
  const found = await findAudio(note, deps, log);
  if ("missing" in found) return fail("audio-missing", found.missing);

  // Grobes Sieb vor dem Dekodieren: `duration_min` ist die Wanduhr samt Pausen und Unterbrechungen, nie kürzer als das Audio, aber oft deutlich länger. Abgelehnt wird erst
  // beim Doppelten der Grenze (ein 3-Stunden-Mitschnitt soll nicht erst den Speicher füllen); darunter entscheidet die Prüfung nach dem Dekodieren am echten Audio.
  const maxMin = deps.maxStage1Min ?? MAX_STAGE1_MIN;
  const noteMin = deps.frontmatter(note)["duration_min"];
  if (typeof noteMin === "number" && noteMin > 2 * maxMin) return fail("too-long", `${noteMin} min > ${maxMin} min`);

  if (cancelled()) return fail("cancelled", "");
  onProgress({ stage: "decode", done: 0, total: 1 });
  let audio: AudioTimeline;
  try {
    audio = await decodeToTimeline(found.files, 16000, { readBinary: (p) => deps.readBinary(p), createContext: deps.createContext });
  } catch (e) {
    if (e instanceof AudioDecodeError) return fail(e.stage === "read" ? "audio-missing" : "undecodable", e.stage === "read" ? e.file : e.message);
    return fail("undecodable", errorMessage(e));
  }
  onProgress({ stage: "decode", done: 1, total: 1 });
  const totalSec = audio.pcm.length / audio.sampleRate;
  if (totalSec > maxMin * 60) return fail("too-long", `${Math.round(totalSec / 60)} min > ${maxMin} min`);
  if (cancelled()) return fail("cancelled", "");

  const timingsMs: Record<string, number> = {};
  const speakerCount = deps.frontmatter(note)["speaker_count"];
  const diarize = {
    ...DEFAULT_DIARIZE,
    clustering: {
      ...DEFAULT_DIARIZE.clustering,
      ...(typeof speakerCount === "number" && Number.isInteger(speakerCount) && speakerCount >= 1 ? { numSpeakers: speakerCount } : {}),
    },
  };
  const device = model.devices[0] ?? "wasm";
  let turns: SpeakerTurn[];
  let segments: TimedText[];
  let speech: SpeechRegion[] | null = null;
  try {
    // Ohne geladenes `vad`-Set bleibt `vad: null`, Pausen fehlen und die ASR-Segmente bleiben ungefiltert; der Normalweg (`requiredSets`) lädt es mit, Stufe 1 bleibt tolerant, falls es entfernt wurde.
    const useVad = (await deps.engine.status("vad")) === "complete";
    if (useVad) sets.push("vad");
    await deps.engine.ensure(sets);
    const onWorker = (stage: Stage1Progress["stage"]) => (p: WorkerProgress): void => onProgress({ stage, done: p.done, total: p.total });
    if (useVad) {
      const v = await deps.engine.vad(audio.pcm, onWorker("vad"), signal);
      speech = speechRegions(v.probs, v.frameSec);
      if (cancelled()) return fail("cancelled", "");
    }
    const d = await deps.engine.diarize(audio.pcm, diarize, onWorker("diarization"), signal);
    turns = d.turns;
    Object.assign(timingsMs, Object.fromEntries(Object.entries(d.timingsMs).map(([k, v]) => [`diarization.${k}`, v])));
    if (cancelled()) return fail("cancelled", "");
    if (speech !== null && speech.length === 0) {
      // Keine Sprache gefunden: die Spracherkennung würde nur Erfundenes liefern (Review Focus 2). Das Transkript hat keine Segmente und einen Befund.
      segments = [];
    } else {
      const lang = settings.meetingLanguage;
      const a = await deps.engine.transcribe(audio.pcm, { language: lang, device, modelId: model.modelId, dtype: model.dtype }, onWorker("asr"), signal);
      segments = speech !== null ? filterBySpeech(a.segments, speech) : a.segments;
      // Whisper kann in eine Wortschleife fallen (K6, asr-base: 3 von 1207 Segmenten, eines mit 230 statt 46 Wörtern): eine hintereinander wiederholte Wortfolge wird zu einem Vorkommen, sonst bleibt der Text byte-gleich.
      segments = segments.map((seg) => { const c = collapseRepeatedRuns(seg.text); return c.collapsed ? { ...seg, text: c.text } : seg; });
      Object.assign(timingsMs, Object.fromEntries(Object.entries(a.timingsMs).map(([k, v]) => [`asr.${k}`, v])));
    }
  } catch (e) {
    if (cancelled()) return fail("cancelled", "");
    return fail("worker-failed", errorMessage(e));
  }
  if (cancelled()) return fail("cancelled", "");

  const inSpeech = speech === null ? undefined : speechLookup(speech);
  const quality = qualityTimeline(audio.pcm, audio.sampleRate, inSpeech);
  if (speech !== null && speech.length === 0) quality.push({ kind: "no-speech", start: 0, end: totalSec });
  const transcript: TranscriptV1 = buildTranscript({
    meeting: note.path,
    createdAt: deps.now(),
    pluginVersion: deps.pluginVersion,
    source: log?.source ?? (deps.frontmatter(note)["source"] === "import" ? "import" : "recording"),
    language: settings.meetingLanguage,
    axis: audio.segments,
    wallStarts: wallStartsOf(log, audio.segments.length),
    turns,
    segments: attributeSpeakers(segments, turns),
    speech,
    quality,
    recordingEvents: recordingEventsOnAxis(log, audio.segments),
    engine: {
      kind: "renderer",
      asr: { model: model.modelId, revision: model.revision, device },
      diarization: { segmentation: "onnx-community/pyannote-segmentation-3.0", embedding: "onnx-community/wespeaker-voxceleb-resnet34-LM", stepSec: diarize.stepSec, clustering: diarize.clustering },
      vad: speech === null ? null : { model: "onnx-community/silero-vad" },
      timingsMs,
    },
  });

  onProgress({ stage: "write", done: 0, total: 1 });
  try {
    const name = nextTranscriptName(await deps.list(folder));
    const path = joinVaultPath(folder, name);
    await deps.writeText(path, `${JSON.stringify(transcript, null, 2)}\n`);
    try {
      await deps.patchFrontmatter(note, { transcript: `[[${path}]]`, language: settings.meetingLanguage, pd_stage: "transcribed" });
    } catch (e) {
      // Das Transkript liegt im Ordner; nur die Notiz ließ sich nicht ergänzen.
      return fail("write-failed", `${path}: note not updated (${errorMessage(e)})`);
    }
    onProgress({ stage: "write", done: 1, total: 1 });
    return { transcriptPath: path };
  } catch (e) {
    return fail("write-failed", errorMessage(e));
  }
}
