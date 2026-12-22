// vendored from code-kit@0.131.1, src/ts/pure/keyed-job.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Origin: obsidian-plugins protocol-droid `obsidian/transcribe-jobs.ts` (Welle 48, F38). Exactly one background run at a time
// (several views and commands share one worker), named by a key, with subscribers, abort and the last result per key.
// Built on `run-slot`: `Run.abort()` stops the work and keeps the slot until the run has settled, so a second run cannot start
// while the first one still holds the worker.
import { createRunSlot, type Run } from "./run-slot";

export interface KeyedJobState<P> { key: string; progress: P | null }

export interface KeyedJobOptions<P, R> {
  run: (key: string, onProgress: (progress: P) => void, signal: AbortSignal) => Promise<R>;
  /** The result for a run that threw or rejected (also after an abort). */
  toFailure: (error: unknown) => R;
  /** Called once per run, after the result is stored. */
  onFinished?: (key: string, result: R) => void;
  /** A subscriber or `onFinished` threw; default `console.error`. */
  onError?: (error: unknown) => void;
}

export interface KeyedJob<P, R> {
  subscribe(listener: () => void): () => void;
  current(): KeyedJobState<P> | null;
  /** Result of the last finished run for this key, until a new one starts. */
  lastResult(key: string): R | null;
  /** `false` while a run is in progress. */
  start(key: string): boolean;
  abort(): void;
}

export function createKeyedJob<P, R>(options: KeyedJobOptions<P, R>): KeyedJob<P, R> {
  const slot = createRunSlot();
  const results = new Map<string, R>();
  const listeners = new Set<() => void>();
  const report = options.onError ?? ((error: unknown) => console.error("keyed-job: a callback failed", error));
  let state: KeyedJobState<P> | null = null;
  let active: Run | null = null;

  const safely = (fn: () => void): void => {
    try { fn(); } catch (error) { report(error); }
  };
  const emit = (): void => {
    for (const listener of listeners) safely(listener);
  };
  const settle = (run: Run, key: string, result: R): void => {
    run.finish();
    state = null;
    active = null;
    results.set(key, result);
    emit();
    safely(() => options.onFinished?.(key, result));
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    current: () => state,
    lastResult: (key) => results.get(key) ?? null,
    start(key) {
      const run = slot.begin();
      if (run === null) return false;
      active = run;
      state = { key, progress: null };
      results.delete(key);
      emit();
      const onProgress = (progress: P): void => {
        run.guard(() => {
          state = { key, progress };
          emit();
        });
      };
      // The executor turns a synchronous throw of `run` into a rejection; the slot would stay busy for good otherwise.
      void new Promise<R>((resolve) => resolve(options.run(key, onProgress, run.signal))).then(
        (result) => settle(run, key, result),
        (error: unknown) => settle(run, key, options.toFailure(error)),
      );
      return true;
    },
    abort() {
      active?.abort();
    },
  };
}
