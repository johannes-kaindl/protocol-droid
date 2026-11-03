// Transport und echte Abhängigkeiten des Asset-Stores (Plan 2, Aufgabe 3). Herkunft: audio-interface/src/obsidian/asset-store.ts
// (`fetchViaRequestUrl`, `realStoreDeps`, Stand Tag 0.7.4). Gemessen 2026-08-16 (audio-interface): `fetch` gegen Release-Assets scheitert im
// Renderer (Origin `app://obsidian.md`) an CORS, weil der erste Hop (302) keine CORS-Header trägt; Obsidians `requestUrl` geht daran vorbei,
// kennt aber weder Streaming noch Abbruch: der Körper kommt am Stück (WASM 27 MB im Speicher: tragbar), ein Abbruch wirkt zwischen den Dateien.
// Deshalb hier ein Zeitlimit je Datei, sonst hinge ein stockender Download ewig.
import { requestUrl } from "obsidian";
import { ASSET_NAMESPACE, DEFAULT_ASSET_BASE, ENGINE_CACHE_NAME } from "../core/engine-manifest";
import { joinAssetUrl, subtleSha256Hex, type AssetStoreDeps } from "../vendor/code-kit/asset-store";
import type { FetchLike } from "../vendor/code-kit/cache-download";

const PER_FILE_TIMEOUT_MS = 15 * 60_000;

function abortError(): Error {
  return new DOMException("aborted", "AbortError");
}

export const fetchViaRequestUrl: FetchLike = async (url, init) => {
  if (init.signal.aborted) throw abortError();
  let timer = 0;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => reject(new Error(`download timed out: ${url}`)), PER_FILE_TIMEOUT_MS);
  });
  try {
    const r = await Promise.race([requestUrl({ url, method: "GET", throw: false }), timeout]);
    if (init.signal.aborted) throw abortError();
    const body = r.status >= 200 && r.status < 300 ? r.arrayBuffer : null;
    return new Response(body, { status: r.status, headers: body ? { "content-length": String(body.byteLength) } : {} });
  } finally {
    window.clearTimeout(timer);
  }
};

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
