// vendored from obsidian-kit@0.126.0, src/apps/protocol-droid/obsidian/transcribe-jobs.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { Stage1Progress, Stage1Result } from "./stage1";
import { errorMessage } from "../../../code-kit/error-message";

/** Der eine Lauf von Stufe 1 (Plan 2, Aufgabe 12): Panel, Befehl und „automatisch transkribieren“ teilen ihn, damit nie zwei Läufe zugleich den Worker beanspruchen.
 *  Importiert `obsidian` nicht; der Lauf selbst kommt injiziert. */
export interface JobState { path: string; progress: Stage1Progress | null }

export type JobRunner = (path: string, onProgress: (p: Stage1Progress) => void, signal: AbortSignal) => Promise<Stage1Result>;

export class TranscribeJobs {
  private job: JobState | null = null;
  private controller: AbortController | null = null;
  private readonly results = new Map<string, Stage1Result>();
  private readonly listeners = new Set<() => void>();

  /** `onFinished` meldet das Ergebnis eines Laufs (Hinweis an den Nutzer). */
  constructor(private readonly run: JobRunner, private readonly onFinished?: (path: string, result: Stage1Result) => void) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private emit(): void {
    for (const fn of this.listeners) {
      try { fn(); } catch (err) { console.error("protocol-droid: a job subscriber failed", err); }
    }
  }

  current(): JobState | null { return this.job; }

  /** Ergebnis des letzten Laufs für diese Notiz (Fehler bleiben sichtbar, bis ein neuer Lauf beginnt). */
  lastResult(path: string): Stage1Result | null { return this.results.get(path) ?? null; }

  /** Startet den Lauf; `false`, wenn schon einer läuft. */
  start(path: string): boolean {
    if (this.job !== null) return false;
    const controller = new AbortController();
    this.controller = controller;
    this.job = { path, progress: null };
    this.results.delete(path);
    this.emit();
    void this.run(path, (progress) => {
      if (this.job?.path === path) { this.job = { path, progress }; this.emit(); }
    }, controller.signal).then(
      (result) => result,
      (e: unknown): Stage1Result => ({ error: "worker-failed", detail: errorMessage(e) }),
    ).then((result) => {
      this.job = null;
      this.controller = null;
      this.results.set(path, result);
      this.emit();
      this.onFinished?.(path, result);
    });
    return true;
  }

  abort(): void {
    this.controller?.abort();
  }
}
