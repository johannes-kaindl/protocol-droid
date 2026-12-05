// vendored from code-kit@0.105.0, src/ts/web/blob-worker.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Start a module worker from source text: `makeBlobWorker(source, { name?, revokeAfterMs? })` → `Worker`.
 *
 *  ── The contract ────────────────────────────────────────────────────────────────────────
 *  - The source becomes a `Blob` of type `text/javascript`, its object URL the script of `new Worker(url, { type: "module", name })`. No path, no
 *    network, no `<script>` element: the worker runs exactly the text the caller checked (a bundled asset whose checksum it knows).
 *  - **The object URL is revoked right after `new Worker` by default** (`revokeAfterMs` absent or `0`): the URL is only needed to start the worker,
 *    and a URL that is never revoked keeps its blob alive for the life of the window. With `revokeAfterMs > 0` it is revoked by a timer after that
 *    many milliseconds, for a runtime where the immediate revoke turns out to stop the start (none measured so far, see below).
 *  - **If `new Worker` throws, the URL is revoked at once**, whatever `revokeAfterMs` says, and the error goes to the caller unchanged: no leak
 *    behind a failed start.
 *  - `revokeAfterMs` must be a finite number ≥ 0; anything else throws a `RangeError` BEFORE an object URL exists (`Infinity` would be the leak the
 *    module is there to prevent).
 *  - `name` goes to the worker options only when given (it names the worker in the devtools, nothing else).
 *  - Host access goes through `host` (`createObjectURL`, `revokeObjectURL`, the `Worker` class, `setTimeout`); default: the globals, the timer as
 *    `window.setTimeout` (Obsidian's popout rule). A host without `Worker` (Node, a test) throws a plain `Error` naming it, before a URL exists.
 *
 *  ── What is measured ────────────────────────────────────────────────────────────────────
 *  Revoking immediately after `new Worker` does not stop the start (the spec fetches the script URL when the constructor runs, before the revoke).
 *  Measured 2026-12-01 (ck39b) with Playwright 1.63 against a page on 127.0.0.1, 200 starts each of a module worker that posts one message:
 *  Chromium 153.0.8010.12 and WebKit 26.6 (Playwright build, macOS) each 200 of 200 with the immediate revoke, 0 of 200 in the counter-probe
 *  (revoked BEFORE `new Worker`, so the probe can see a failed start), 200 of 200 without any revoke. This module itself, bundled by esbuild, with the default host: 200 of 200 in both engines for the immediate
 *  revoke, for `revokeAfterMs: 50` and with a `name`. Before that ck37b measured Chromium 200 of 200.
 *  **Not measured:** Obsidian's Electron as such (its Chromium is the engine measured, not the build), iOS / iPadOS WKWebView (Obsidian mobile;
 *  the Playwright WebKit on macOS is the same engine, not the same embedding), Android WebView, Firefox. A carrier that runs there and wants
 *  margin passes `revokeAfterMs`, as protocol-droid did with 10 s.
 *
 *  Origin (Welle 39, ck39b, order K6): audio-interface `src/main.ts:37` `realMakeWorker` (immediate revoke, no name) and protocol-droid
 *  `src/obsidian/engine-factory.ts:8` `makeBlobWorker` (name `pd-worker`, revoke after 10 s by `window.setTimeout`). Both build the same blob and
 *  the same module worker; the difference in the revoke is a precaution, not a measured need, so the immediate revoke is the default and the
 *  delay an option. Neither revoked when `new Worker` threw; this module does. Not covered: protocol-droid `src/main.ts:72`
 *  `createWorkletModuleUrl` (a URL for an audio worklet, not a worker). */

/** The host functions `makeBlobWorker` uses; a test or a non-window host passes its own. */
export interface BlobWorkerHost {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
  Worker: new (url: string, options: WorkerOptions) => Worker;
  setTimeout(fn: () => void, ms: number): unknown;
}

export interface BlobWorkerOptions {
  /** The worker's name (devtools). Omitted from the worker options when absent. */
  name?: string | undefined;
  /** Milliseconds until the object URL is revoked; absent or `0`: right after `new Worker`. Finite and ≥ 0, else `RangeError`. */
  revokeAfterMs?: number | undefined;
  /** Host functions; default the globals and `window.setTimeout`. */
  host?: BlobWorkerHost | undefined;
}

function defaultHost(): BlobWorkerHost {
  if (typeof Worker !== "function") throw new Error("makeBlobWorker: this runtime has no Worker class; pass `host`.");
  return {
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    Worker,
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  };
}

export function makeBlobWorker(source: string, opts: BlobWorkerOptions = {}): Worker {
  const delay = opts.revokeAfterMs ?? 0;
  if (typeof delay !== "number" || !Number.isFinite(delay) || delay < 0) {
    throw new RangeError(`makeBlobWorker: revokeAfterMs must be a finite number >= 0, got ${String(delay)}`);
  }
  const host = opts.host ?? defaultHost();
  const url = host.createObjectURL(new Blob([source], { type: "text/javascript" }));
  const options: WorkerOptions = opts.name === undefined ? { type: "module" } : { type: "module", name: opts.name };
  let started = false;
  try {
    const worker = new host.Worker(url, options);
    started = true;
    return worker;
  } finally {
    if (!started || delay === 0) host.revokeObjectURL(url);
    else host.setTimeout(() => host.revokeObjectURL(url), delay);
  }
}
