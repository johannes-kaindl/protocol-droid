import { Notice, type App, type TFile } from "obsidian";
import { t, type StringKey } from "../i18n/strings";
import type { EngineHost } from "./engine-host";
import { runStage1, type Stage1Deps, type Stage1Progress, type Stage1Result } from "./stage1";
import type { ProtocolDroidSettings } from "../main";
import type { SessionModel } from "../core/session-machine";
import type { vaultNotes } from "./vault-notes";

/** Alles, was der Befehl „Besprechung transkribieren“ vom Plugin braucht. */
export interface Stage1Env {
  app: App;
  notes: ReturnType<typeof vaultNotes>;
  engine(): EngineHost | null;
  settings(): ProtocolDroidSettings;
  sessionState(): SessionModel["state"];
  pluginVersion: string;
}

export function isRecordingState(s: SessionModel["state"]): boolean {
  return s === "starting" || s === "recording" || s === "paused" || s === "interrupted" || s === "finalizing";
}

function depsFor(env: Stage1Env, engine: EngineHost): Stage1Deps {
  const { app } = env;
  const adapter = app.vault.adapter;
  return {
    engine,
    isRecording: () => isRecordingState(env.sessionState()),
    now: () => new Date(),
    pluginVersion: env.pluginVersion,
    readText: async (p) => ((await adapter.exists(p)) ? adapter.read(p) : null),
    readBinary: (p) => adapter.readBinary(p),
    list: async (folder) => (await adapter.list(folder)).files.map((f) => f.slice(f.lastIndexOf("/") + 1)),
    writeText: (p, text) => adapter.write(p, text),
    frontmatter: (n) => ({ ...(app.metadataCache.getCache(n.path)?.frontmatter ?? {}) }),
    patchFrontmatter: (n, patch) => env.notes.updateFrontmatter(n.path, patch),
    resolveLink: (link, from) => app.metadataCache.getFirstLinkpathDest(link, from.path)?.path ?? null,
    createContext: (c, n, r) => new OfflineAudioContext(c, n, r),
    settings: () => {
      const s = env.settings();
      return { meetingLanguage: s.meetingLanguage, asrModel: s.asrModel };
    },
  };
}

export function stage1ProgressText(p: Stage1Progress): string {
  return t(`stage1.working.${p.stage}` as StringKey, p.done, p.total);
}

/** Nutzertext zum Ergebnis; bei Erfolg der Pfad des Transkripts. */
export function stage1ResultText(r: Stage1Result): string {
  if ("error" in r) return t(`stage1.error.${r.error}` as StringKey, r.detail);
  return t("stage1.done", r.transcriptPath);
}

/** Läuft Stufe 1 für `file` und meldet Fortschritt und Ergebnis als Notice. */
export async function transcribeNote(env: Stage1Env, file: TFile, signal: AbortSignal = new AbortController().signal): Promise<Stage1Result> {
  const engine = env.engine();
  if (engine === null) return { error: "engine-missing", detail: "desktop only" };
  const working = new Notice(t("stage1.working.decode"), 0);
  let result: Stage1Result;
  try {
    result = await runStage1(file, depsFor(env, engine), (p) => working.setMessage(stage1ProgressText(p)), signal);
  } finally {
    working.hide();
  }
  new Notice(stage1ResultText(result), "error" in result ? 10000 : 6000);
  return result;
}
