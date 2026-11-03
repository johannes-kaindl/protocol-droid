// Netz-Wächter des Workers (Plan 2, Aufgabe 3; Spec §9: Netzwerkzugriff ist ehrlich und einmalig, und er liegt nie im Worker).
// Die Funktion hier ist rein (testbar); `network-guard-install.ts` ruft sie auf `globalThis` und MUSS der allererste Import von pd-worker.ts sein: transformers.js und ONNX Runtime laden beim Import
// ihre Umgebung und könnten sonst schon vor dem Wächter eine Anfrage absetzen. Der Wächter ersetzt fetch, XMLHttpRequest,
// WebSocket, EventSource und importScripts durch Fehler „pd-worker: kein Netz“ und macht die Eigenschaften unveränderlich.
// Er ist ein Sicherheitsgurt, kein Beweis: dynamisches import() lässt sich nicht sperren, deshalb misst die Ladeprobe
// zusätzlich das CDP-Network-Log der Zweitinstanz (Aufgabe 3 Schritt 7).

const NO_NET = "pd-worker: kein Netz";

function blocker(what: string): () => never {
  return (): never => {
    throw new Error(`${NO_NET} (${what})`);
  };
}

function lock(scope: Record<string, unknown>, name: string, value: unknown): void {
  Object.defineProperty(scope, name, { configurable: false, enumerable: true, get: () => value, set: () => undefined });
}

/** Sperrt die Netz-APIs im übergebenen Scope (im Worker: `self`). Gibt es eine API nicht, wird sie nicht erfunden;
 *  nur `fetch` wird immer gesperrt, weil transformers.js darauf zurückfällt. */
export function installNetworkGuard(scope: Record<string, unknown>): void {
  lock(scope, "fetch", (input: unknown): Promise<Response> => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.href : typeof (input as { url?: unknown })?.url === "string" ? (input as { url: string }).url : "?";
    return Promise.reject(new Error(`${NO_NET} (fetch ${target})`));
  });
  // Weitere Wege nach draußen, die ein Web-Worker im Obsidian-Renderer hat (Review P1, G2): WebTransport und verschachtelte Worker, deren
  // frisches `fetch` der Wächter nicht trüge.
  for (const name of ["XMLHttpRequest", "WebSocket", "EventSource", "WebTransport", "Worker", "SharedWorker"]) {
    if (name in scope) lock(scope, name, function guarded(this: unknown): never { throw new Error(`${NO_NET} (${name})`); });
  }
  if ("importScripts" in scope) lock(scope, "importScripts", blocker("importScripts"));
  // Der Worker im Obsidian-Renderer trägt Node (`require`, `process`, gemessen 2026-11-03, Review P1 W2, Obsidian 1.15.0): ohne diese Sperre käme
  // ein `require("https")` an Wächter, CDP-Protokoll und Chromium-Net-Log vorbei. Sperren heißt: `require` wirft, `process` und `module` sind weg.
  if ("require" in scope) lock(scope, "require", blocker("require"));
  for (const name of ["process", "module"]) if (name in scope) lock(scope, name, undefined);
}
