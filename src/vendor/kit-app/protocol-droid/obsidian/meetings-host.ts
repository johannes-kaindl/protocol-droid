// vendored from obsidian-kit@0.160.0, src/apps/protocol-droid/obsidian/meetings-host.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { vaultDirname } from "../../../kit/vault-path";
import { Notice, Platform, type App } from "obsidian";
import { meetingRows, requiredSets, type MeetingRow, type TranscribeContext } from "../core/meetings-list";
import { parseTranscript } from "../core/transcript";
import { parseLinkTarget } from "../../../kit/link-target";
import { resolveLinkTarget } from "../../../kit-obsidian/resolve-link";
import { t } from "../strings";
import { isRecordingState, stage1ResultText } from "./stage1-ui";
import type { MeetingsHost } from "./meetings-panel";
import type { ModelsController } from "./models-controller";
import type { TranscribeJobs } from "./stage1";
import type { ProtocolDroidSettings } from "./app";
import type { SessionModel } from "../core/session-machine";

/** Die Fäden des Panels „Besprechungen“, die `main.ts` besitzt. */
export interface MeetingsHostEnv {
  app: App;
  settings(): ProtocolDroidSettings;
  models: ModelsController;
  jobs: TranscribeJobs;
  sessionState(): SessionModel["state"];
  openNote(path: string): void;
  importVault(): void;
  importFile(): void;
  /** Meldet jede Änderung, die die Liste betrifft; der Wirt hängt sich dort ein. */
  subscribe(fn: () => void): () => void;
}

/** Was „Transkribieren“ jetzt im Weg steht; auch die Automatik fragt hier. */
export function transcribeContext(env: Pick<MeetingsHostEnv, "settings" | "models" | "jobs" | "sessionState">): TranscribeContext {
  return {
    mobile: Platform.isMobile,
    recording: isRecordingState(env.sessionState()),
    missing: env.models.missing(requiredSets(env.settings().asrModel)),
    busy: env.jobs.current() !== null,
  };
}

/** Pfad des Transkripts einer Besprechung: der Link `transcript` der Notiz (Stufe 1 setzt ihn auf die neueste Fassung), sonst `transkript.json` im Ordner der Notiz. `null`, wenn keine der beiden Dateien da ist. */
export async function findTranscriptPath(app: App, notePath: string): Promise<string | null> {
  const fm = app.metadataCache.getCache(notePath)?.frontmatter;
  const raw: unknown = fm?.["transcript"];
  // Nur ein Wikilink zählt, wie Stufe 1 ihn schreibt.
  const link = typeof raw === "string" && parseLinkTarget(raw)?.syntax === "wikilink" ? resolveLinkTarget(app, raw, notePath) : null;
  const linked = link === null ? null : link.ok ? link.file.path : link.target?.path;
  const folder = vaultDirname(notePath);
  const candidates = [
    // `[[#Abschnitt]]` löst auf die Notiz selbst auf; die ist kein Transkript.
    ...(linked && linked !== notePath ? [linked] : []),
    folder === "" ? "transkript.json" : `${folder}/transkript.json`,
  ];
  for (const path of candidates) {
    if (await app.vault.adapter.exists(path)) return path;
  }
  return null;
}

async function readTranscriptOf(app: App, notePath: string) {
  const path = await findTranscriptPath(app, notePath);
  return path === null ? null : parseTranscript(await app.vault.adapter.read(path));
}

/** Die Besprechungen unter dem Zielordner: die Liste des Panels „Besprechungen“ und der CLI-Aktion `meetings`. */
export function listMeetings(app: App, rootFolder: string): MeetingRow[] {
  // Die Frontmatter-Spalte liest erst, wer im Zielordner liegt (`meetingRows` prüft den Ordner zuerst): kein Cache-Zugriff für den Rest des Vaults.
  const entries = app.vault.getMarkdownFiles().map((f) => ({ path: f.path, get frontmatter() { return app.metadataCache.getFileCache(f)?.frontmatter; } }));
  return meetingRows(entries, rootFolder);
}

export function createMeetingsHost(env: MeetingsHostEnv): MeetingsHost {
  const { app } = env;
  return {
    rows: () => listMeetings(app, env.settings().rootFolder),
    context: () => transcribeContext(env),
    job: () => env.jobs.current(),
    lastError: (path) => {
      const r = env.jobs.lastResult(path);
      return r !== null && "error" in r && r.error !== "cancelled" ? stage1ResultText(r) : null;
    },
    transcribe: (path) => {
      if (!env.jobs.start(path)) new Notice(t("meetings.blocked.busy"));
    },
    abort: () => { env.jobs.abort(); },
    readTranscript: (notePath) => readTranscriptOf(app, notePath),
    openNote: (path) => { env.openNote(path); },
    importVault: () => { env.importVault(); },
    importFile: () => { env.importFile(); },
    subscribe: (fn) => env.subscribe(fn),
  };
}
