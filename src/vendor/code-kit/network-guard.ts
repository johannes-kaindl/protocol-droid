// vendored from code-kit@0.105.0, src/ts/web/network-guard.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-03), lifted out of protocol-droid (`worker/network-guard.ts`, Plan 2 task 3; spec: network access is honest and happens once,
// never inside the worker). A web worker that runs a third-party model runtime (transformers.js, ONNX Runtime) must not be able to reach the network
// by itself: the runtime may fall back to `fetch`, and a compromised model file or dependency could send data out.
//
// The install function is pure over the scope it gets (testable with a plain object). The consumer calls it on `self` in a SIDE-EFFECT module that is the
// very FIRST import of the worker entry: the runtimes read their environment on import and could otherwise issue a request before the guard stands.
// It replaces fetch, XMLHttpRequest, WebSocket, EventSource, WebTransport, nested Worker/SharedWorker and importScripts with errors and makes the
// properties unchangeable. It is a safety belt, not a proof: a dynamic `import()` cannot be blocked, so a consumer additionally measures the Net-Log of
// a real load (protocol-droid: CDP network log of the second instance).

const DEFAULT_MESSAGE = "no network";

export interface NetworkGuardOptions {
  /** Start of every error message, followed by ` (what was tried)`. Default `"no network"`; a consumer names itself (`"pd-worker: kein Netz"`). */
  message?: string;
}

function blocker(message: string, what: string): () => never {
  return (): never => {
    throw new Error(`${message} (${what})`);
  };
}

function lock(scope: Record<string, unknown>, name: string, value: unknown): void {
  Object.defineProperty(scope, name, { configurable: false, enumerable: true, get: () => value, set: () => undefined });
}

/** Locks the network APIs of `scope` (in a worker: `self`). An API the scope does not have is not invented; only `fetch` is always locked, because
 *  transformers.js falls back to it. Locked means: calling or constructing it throws, assigning to it does nothing. */
export function installNetworkGuard(scope: Record<string, unknown>, options: NetworkGuardOptions = {}): void {
  const prefix = options.message ?? DEFAULT_MESSAGE;
  lock(scope, "fetch", (input: unknown): Promise<Response> => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.href : typeof (input as { url?: unknown })?.url === "string" ? (input as { url: string }).url : "?";
    return Promise.reject(new Error(`${prefix} (fetch ${target})`));
  });
  // Further ways out that a web worker in the Obsidian renderer has (protocol-droid review P1, G2): WebTransport and nested workers, whose fresh
  // `fetch` the guard would not cover.
  for (const name of ["XMLHttpRequest", "WebSocket", "EventSource", "WebTransport", "Worker", "SharedWorker"]) {
    if (name in scope) lock(scope, name, function guarded(this: unknown): never { throw new Error(`${prefix} (${name})`); });
  }
  if ("importScripts" in scope) lock(scope, "importScripts", blocker(prefix, "importScripts"));
  // A worker in the Obsidian renderer carries Node (`require`, `process`; measured 2026-11-03, review P1 W2, Obsidian 1.15.0): without this lock a
  // `require("https")` would bypass the guard, the CDP protocol and the Chromium net log. Locked: `require` throws, `process` and `module` are gone.
  if ("require" in scope) lock(scope, "require", blocker(prefix, "require"));
  for (const name of ["process", "module"]) if (name in scope) lock(scope, name, undefined);
}
