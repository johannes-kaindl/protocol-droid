// Transport und echte Abhängigkeiten des Asset-Stores (Plan 2, Aufgabe 3). Herkunft: audio-interface/src/obsidian/asset-store.ts
// (`fetchViaRequestUrl`, `realStoreDeps`, Stand Tag 0.7.4). Gemessen 2026-08-16 (audio-interface): `fetch` gegen Release-Assets scheitert im
// Renderer (Origin `app://obsidian.md`) an CORS, weil der erste Hop (302) keine CORS-Header trägt; Obsidians `requestUrl` geht daran vorbei,
// kennt aber weder Streaming noch Abbruch: der Körper kommt am Stück (WASM 27 MB im Speicher: tragbar), ein Abbruch wirkt zwischen den Dateien.
// Deshalb ein Zeitlimit je Datei (obsidian-kit `requestWithTimeout`), sonst hinge ein stockender Download ewig; der Abbruch per Signal wirkt vor und nach
// jeder Datei (`requestUrl` kennt keinen Abbruch, die Anfrage läuft nach der Frist im Hintergrund weiter und ihr Ergebnis wird verworfen).
import { ASSET_NAMESPACE, DEFAULT_ASSET_BASE, ENGINE_CACHE_NAME } from "../core/engine-manifest";
import { joinAssetUrl, subtleSha256Hex, type AssetStoreDeps } from "../vendor/code-kit/asset-store";
import type { FetchLike } from "../vendor/code-kit/cache-download";
import { abortError } from "../vendor/code-kit/race-abort";
import { requestWithTimeout, type RequestWithTimeoutOptions } from "../vendor/kit-obsidian/request";

const PER_FILE_TIMEOUT_MS = 15 * 60_000;

/** `FetchLike` über `requestUrl`: 2xx wird eine `Response` mit Körper, ein anderer Status eine ohne Körper (der Asset-Store meldet ihn), Frist und Netzfehler
 *  werfen mit ihrer Meldung. `port` nur für Tests (Frist, `requestUrl`-Ersatz). */
export function makeFetchViaRequestUrl(port: Pick<RequestWithTimeoutOptions, "request" | "timers"> & { timeoutMs?: number } = {}): FetchLike {
  return async (url, init) => {
    if (init.signal.aborted) throw abortError();
    const r = await requestWithTimeout({ url, method: "GET" }, { timeoutMs: port.timeoutMs ?? PER_FILE_TIMEOUT_MS, request: port.request, timers: port.timers });
    if (init.signal.aborted) throw abortError();
    if (r.ok) {
      const body = r.arrayBuffer;
      return new Response(body, { status: r.status, headers: { "content-length": String(body.byteLength) } });
    }
    if (r.kind === "http") return new Response(null, { status: r.status });
    throw new Error(r.kind === "timeout" ? `download timed out: ${url}` : `download failed: ${r.message}`);
  };
}

export const fetchViaRequestUrl: FetchLike = makeFetchViaRequestUrl();

/** Echte Abhängigkeiten. `assetBaseUrl` ersetzt nur in Entwicklung und Messung den Release-Pfad (`data.json`); die Prüfsummen stehen in `main.js`
 *  und binden die Bytes, egal woher sie kommen. */
export function realStoreDeps(assetBaseUrl?: string): AssetStoreDeps {
  return {
    openCache: () => caches.open(ENGINE_CACHE_NAME),
    fetchFn: fetchViaRequestUrl,
    digest: (buf) => subtleSha256Hex(buf, crypto.subtle),
    urlFor: (file) => joinAssetUrl(assetBaseUrl ?? DEFAULT_ASSET_BASE, file.fileName),
    namespace: ASSET_NAMESPACE,
  };
}
