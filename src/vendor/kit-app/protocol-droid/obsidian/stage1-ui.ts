// vendored from obsidian-kit@0.160.0, src/apps/protocol-droid/obsidian/stage1-ui.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { baseName } from "../../../code-kit/rel-path";
import { Notice, type App } from "obsidian";
import { t, type StringKey } from "../strings";
import { resolveLinkTarget } from "../../../kit-obsidian/resolve-link";
import type { EngineHost } from "./engine-host";
import { runStage1, type Stage1Deps, type Stage1Progress, type Stage1Result } from "./stage1";
import type { JobState } from "./stage1";
import type { ProtocolDroidSettings } from "./app";
import type { SessionModel } from "../core/session-machine";
import type { vaultNotes } from "./vault-notes";
import { replaceTextSafely } from "../../../kit-obsidian/replace-file-safely";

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
    list: async (folder) => (await adapter.list(folder)).files.map(baseName),
    // Nur NEUE Dateien: ein Ziel, das schon da ist, wird nie ersetzt (P6 k9).
    writeText: async (p, text) => { const r = await replaceTextSafely(adapter, p, text, { ifExists: "reject" }); if (!r.ok) throw new Error(r.message); },
    frontmatter: (n) => ({ ...(app.metadataCache.getCache(n.path)?.frontmatter ?? {}) }),
    patchFrontmatter: (n, patch) => env.notes.updateFrontmatter(n.path, patch),
    resolveLink: (link, from) => {
      const found = resolveLinkTarget(app, link, from.path);
      return found.ok ? found.file.path : null;
    },
    createContext: (c, n, r) => new OfflineAudioContext(c, n, r),
    settings: () => {
      const s = env.settings();
      return { meetingLanguage: s.meetingLanguage, asrModel: s.asrModel };
    },
  };
}

/** Fortschrittstext der Stufe. Die Stufe `asr` zählt Fenster von 30 s (code-kit `trackGenerateWindows`); vor der ersten Meldung (`total` 0) steht nur das Wort der Stufe. */
export function stage1ProgressText(p: Stage1Progress | null): string {
  if (p === null) return t("stage1.working.decode");
  if (p.stage === "asr" && p.total === 0) return t("stage1.working.asrOpen");
  return t(`stage1.working.${p.stage}` as StringKey, p.done, p.total);
}

/** Nutzertext zum Ergebnis; bei Erfolg der Pfad des Transkripts. */
export function stage1ResultText(r: Stage1Result): string {
  if ("error" in r) return t(`stage1.error.${r.error}` as StringKey, r.detail);
  return t("stage1.done", r.transcriptPath);
}

/** Hinweis an den Nutzer, wenn ein Lauf endet (Panel, Befehl und Automatik teilen ihn). */
export function noticeForResult(r: Stage1Result): void {
  new Notice(stage1ResultText(r), "error" in r ? 10000 : 6000);
}

/** Läuft Stufe 1 für die Notiz `path` (die Fäden der Obsidian-Schicht verdrahtet `depsFor`). */
export function runTranscription(env: Stage1Env, path: string, onProgress: (p: Stage1Progress) => void, signal: AbortSignal): Promise<Stage1Result> {
  const engine = env.engine();
  if (engine === null) return Promise.resolve({ error: "engine-missing", detail: "desktop only" });
  return runStage1({ path }, depsFor(env, engine), onProgress, signal);
}

/** Solange ein Lauf läuft, steht ein Hinweis mit dem Stand da: auch wer den Befehl benutzt oder die Automatik, sieht ihn, ohne das Panel zu öffnen. Gibt die Abmeldung zurück. */
export function bindJobNotice(jobs: { subscribe(fn: () => void): () => void; current(): JobState | null }): () => void {
  let shown: Notice | null = null;
  const off = jobs.subscribe(() => {
    const job = jobs.current();
    if (job === null) {
      shown?.hide();
      shown = null;
      return;
    }
    const text = stage1ProgressText(job.progress);
    if (shown === null) shown = new Notice(text, 0);
    else shown.setMessage(text);
  });
  return () => { off(); shown?.hide(); shown = null; };
}
