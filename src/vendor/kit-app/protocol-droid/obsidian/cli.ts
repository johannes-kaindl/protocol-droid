// vendored from obsidian-kit@0.136.0, src/apps/protocol-droid/obsidian/cli.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// The plugin's actions at the Obsidian CLI (`protocol-droid:<name>`), under the contract of the kit (`cli-actions`).
// All of them only read. Each translates parameters into the call the surface makes and the result into an answer; the work itself is in
// `meetings-host.ts`, `main.ts` (search for unfinished recordings) and `core/`. The answers are English and do not go through the plugin's i18n.
// Starting a recording is not here: it is tied to a promise towards the people in the room, and a CLI call is not their notice.
import { Platform, type App, type TFile } from "obsidian";
import type { CliAction, CliCall } from "../../../kit-obsidian/cli-actions";
import { CliActionError, cliNumberParam, cliStateText, type CliOutcome } from "../../../code-kit/cli-contract";
import { requiredSets, type MeetingRow, type MeetingStage } from "../core/meetings-list";
import { parseTranscript } from "../core/transcript";
import { transcriptLines } from "../core/transcript-view";
import type { ProtocolDroidSettings } from "./app";
import { findTranscriptPath, listMeetings } from "./meetings-host";
import type { ModelsController } from "./models-controller";
import type { RecordingSession } from "./recording-session";
import type { TranscribeJobs } from "./transcribe-jobs";

/** What a search for unfinished recordings found, and the recordings folders it could not list. */
export interface UnfinishedSearch { folders: string[]; unreadable: string[] }

export interface CliEnv {
  app: App;
  settings(): ProtocolDroidSettings;
  session(): Pick<RecordingSession, "state" | "elapsedMs" | "activeFolder"> | null;
  jobs: Pick<TranscribeJobs, "current">;
  models: Pick<ModelsController, "state" | "missing">;
  /** How many unfinished recordings the last search found. */
  unfinishedKnown(): number;
  /** The search the plugin runs at start. */
  searchUnfinished(): Promise<UnfinishedSearch>;
}

export const MEETINGS_LIMIT = 20;
export const SEGMENTS_LIMIT = 50;
const MAX_LIMIT = 10000;
const STAGES: readonly MeetingStage[] = ["recorded", "transcribed"];

const shownFolder = (folder: string): string => cliStateText(folder === "" ? "/" : folder);
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What `protocol-droid:status` shows: what the plugin is doing and a named list of settings; no device id, no development address. */
export function cliState(env: CliEnv): Record<string, unknown> {
  const s = env.settings();
  const session = env.session();
  const job = env.jobs.current();
  const missing = env.models.missing(requiredSets(s.asrModel));
  return {
    platform: Platform.isMobile ? "mobile" : "desktop",
    recording: session?.state() ?? "idle",
    recording_elapsed_s: Math.floor((session?.elapsedMs() ?? 0) / 1000),
    recording_folder: cliStateText(session?.activeFolder() ?? "none"),
    transcription_running: job !== null,
    transcription_note: cliStateText(job?.path ?? "none"),
    transcription_stage: job?.progress?.stage ?? "none",
    models_ready: missing.length === 0,
    models_missing: cliStateText(missing.join(", ") || "none"),
    model_download: env.models.state().status,
    meetings: listMeetings(env.app, s.rootFolder).length,
    unfinished_at_last_search: env.unfinishedKnown(),
    root_folder: shownFolder(s.rootFolder),
    meeting_language: s.meetingLanguage,
    asr_model: cliStateText(s.asrModel),
    auto_transcribe: s.autoTranscribe,
    model_vad: s.modelVad,
    live_text: s.liveText,
    live_model: cliStateText(s.liveModel),
    keep_screen_on: s.keepScreenOn,
    mic_processing: cliStateText(s.micProcessing ?? "off"),
    show_status_bar: s.showStatusBar,
  };
}

function wantedStage(raw: string | undefined): MeetingStage | null {
  if (raw === undefined) return null;
  const found = STAGES.find((stage) => stage === raw);
  if (found !== undefined) return found;
  throw new CliActionError("usage", `parameter "stage" has to be ${STAGES.join(" or ")}`, "Leave it out to list every meeting.");
}

const limitOf = (call: CliCall, fallback: number): number => cliNumberParam(call.values, "limit", { fallback, min: 1, max: MAX_LIMIT, whole: true });

const meetingData = (row: MeetingRow): Record<string, unknown> => ({
  path: row.path, title: row.title, date: row.date, start: row.start, stage: row.stage, duration_min: row.durationMin, source: row.source,
});

function meetings(env: CliEnv, call: CliCall): CliOutcome {
  const stage = wantedStage(call.values["stage"]);
  const limit = limitOf(call, MEETINGS_LIMIT);
  const root = env.settings().rootFolder;
  const all = listMeetings(call.app, root).filter((r) => stage === null || r.stage === stage);
  const shown = all.slice(0, limit);
  const where = root === "" ? "the vault" : root;
  return {
    summary: `${plural(all.length, stage === null ? "meeting" : `${stage} meeting`)} in ${where}${shown.length < all.length ? `, the newest ${shown.length} shown` : ""}.`,
    details: shown.map((r) => `${r.date} ${r.start} ${r.stage}${r.durationMin === null ? "" : ` ${r.durationMin} min`} ${r.path}`),
    effect: "none",
    data: { root_folder: root === "" ? "/" : root, stage: stage ?? "any", total: all.length, shown: shown.length, meetings: shown.map(meetingData) },
  };
}

async function unfinished(env: CliEnv): Promise<CliOutcome> {
  const { folders, unreadable } = await env.searchUnfinished();
  if (unreadable.length > 0) {
    throw new CliActionError("failed", `the search is incomplete: ${unreadable.map((r) => r || "/").join(", ")} could not be listed`, "Check that the folder can be read, then run it again.");
  }
  return {
    summary: folders.length === 0 ? "No unfinished recording was found." : `${plural(folders.length, "unfinished recording")} found.`,
    details: [...folders, ...(folders.length > 0 ? ['To recover them, run the command "Recover unfinished recordings" in the app.'] : [])],
    effect: "none",
    data: { count: folders.length, folders },
  };
}

function meetingNote(call: CliCall): TFile {
  if (call.target?.kind !== "file") throw new CliActionError("usage", "transcript needs one meeting note", "Give path= or file=.");
  const file = call.target.file;
  if (file.extension !== "md") throw new CliActionError("usage", `${file.path} is not a Markdown note`, "Give the note of a meeting (.md).");
  if (call.app.metadataCache.getFileCache(file)?.frontmatter?.["type"] !== "meeting") {
    throw new CliActionError("refused", `${file.path} is not a meeting note (type: meeting)`, "protocol-droid:meetings lists the meeting notes.");
  }
  return file;
}

async function transcript(call: CliCall): Promise<CliOutcome> {
  const limit = limitOf(call, SEGMENTS_LIMIT);
  const note = meetingNote(call).path;
  const path = await findTranscriptPath(call.app, note);
  if (path === null) throw new CliActionError("not-found", `${note} has no transcript`, 'Transcribe it in the app (command "Transcribe meeting", desktop only).');
  const parsed = parseTranscript(await call.app.vault.adapter.read(path));
  if (parsed === null) throw new CliActionError("failed", `${path} cannot be read as a transcript of this plugin`, "The file is damaged or of another version.");
  const spoken = parsed.segments.filter((s) => s.text.trim() !== "");
  const shown = spoken.slice(0, limit);
  const lines = transcriptLines({ segments: shown });
  return {
    summary: `Transcript of ${note} (${path}): ${plural(spoken.length, "segment")}${shown.length < spoken.length ? `, the first ${shown.length} shown` : ""}.`,
    details: lines.map((l) => `${l.time} ${l.speaker === null ? "unknown speaker" : `person-${l.speaker}`}: ${l.text}`),
    effect: "none",
    data: {
      note, transcript_path: path, language: parsed.language, source: parsed.source, created_at: parsed.createdAt,
      speakers: parsed.speakers.map((s) => ({ id: s.id, speech_s: s.speechSec })),
      segment_count: spoken.length, shown: shown.length,
      segments: shown.map((s) => ({ start: s.start, end: s.end, speaker: s.speaker, text: s.text.trim() })),
    },
  };
}

/** The actions of this plugin. */
export function protocolDroidCliActions(env: CliEnv): CliAction[] {
  return [
    {
      name: "meetings",
      description: `List the meetings in the recordings folder of the settings, newest first (${MEETINGS_LIMIT} unless limit= says otherwise).`,
      writes: false,
      params: [
        { name: "stage", value: "<recorded|transcribed>", description: "Only meetings at this stage." },
        { name: "limit", value: "<n>", description: `Largest number of meetings to show (1 to ${MAX_LIMIT}).` },
      ],
      run: (call) => meetings(env, call),
    },
    {
      name: "unfinished",
      description: "List recordings that were interrupted and not yet put together; recovering them stays a command in the app.",
      writes: false,
      run: () => unfinished(env),
    },
    {
      name: "transcript",
      description: `Read the transcript of a meeting note: time, speaker and text per segment (${SEGMENTS_LIMIT} segments unless limit= says otherwise).`,
      writes: false,
      scope: ["path", "file"],
      params: [{ name: "limit", value: "<n>", description: `Largest number of segments to show (1 to ${MAX_LIMIT}).` }],
      run: (call) => transcript(call),
    },
  ];
}
