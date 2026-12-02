// vendored from obsidian-kit@0.116.0, src/obsidian/fetch-via-request-url.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/**
 * `fetchViaRequestUrl` und `realAssetStoreDeps` (Welle 40, kw40a, Teil C): `FetchLike` über Obsidians `requestUrl` mit Frist, und die echten
 * Abhängigkeiten des Asset-Stores von code-kit (`web/asset-store`) mit den Konstanten des Plugins als Parameter.
 *
 * Warum `requestUrl` statt `fetch`: `fetch` gegen Release-Assets scheitert im Renderer (Origin `app://obsidian.md`) an CORS, weil der erste Hop (302)
 * keine CORS-Header trägt (gemessen 2026-08-16, audio-interface); `requestUrl` geht daran vorbei, kennt aber weder Streaming noch Abbruch: der Körper
 * kommt am Stück (27 MB WASM im Speicher: tragbar), ein Abbruch wirkt zwischen den Dateien.
 *
 * ## Vertrag von `fetchViaRequestUrl({ timeoutMs, request?, timers? })`
 *
 * - **2xx** wird eine `Response` mit dem Körper und `content-length`; **ein anderer Status** eine `Response` ohne Körper (der Asset-Store meldet ihn);
 *   **Frist** und **Netzfehler** werfen (`download timed out: <url>`, `download failed: <Meldung>`); die Meldung ist die von `requestWithTimeout`, also ohne Geheimnisse.
 * - **Abbruch per Signal** wirkt vor und nach der Datei (`AbortError` aus code-kit `race-abort`). `requestUrl` kennt keinen Abbruch: nach dem Signal läuft
 *   die Anfrage weiter, ihr Ergebnis wird verworfen.
 * - Die Frist ist Pflicht (`timeoutMs`), weil ein stockender Download sonst ewig hinge; protocol-droid nahm 15 Minuten je Datei, audio-interface ebenso.
 *
 * ## Woher
 *
 * protocol-droid `src/obsidian/asset-transport.ts:15-45` (`makeFetchViaRequestUrl`, `realStoreDeps`; Vorlage, baut auf `requestWithTimeout`, mit Test
 * `tests/obsidian/asset-transport.test.ts`, übernommen). audio-interface `src/obsidian/asset-store.ts:118-135` ist die ältere Fassung, aus der protocol-droid
 * abstammt: ohne Signal, `withTimeout` um das rohe `requestUrl`, ein Netzfehler wirft dort den rohen Fehler. Drift, das beste Exemplar gilt. Ihr eigener
 * Asset-Store (`StoreDeps` mit `assetVersion`/`baseUrl`, `sha256Hex`) ist eine Fork-Fassung von code-kit `web/asset-store` und kommt mit der Umstellung auf
 * diesen zurück (Aufgabe der Breite).
 *
 * `realAssetStoreDeps` blieb nicht im Plugin: Zwischen den beiden Trägern unterscheiden sich nur Cache-Name, Namespace und Basis-URL, das sind Parameter.
 * Kein `obsidian`-Import hier, nur `requestWithTimeout` (`./request`); `caches` und `crypto.subtle` sind Ports, damit der Test ohne Browser läuft.
 */
import { joinAssetUrl, subtleSha256Hex, type AssetFile, type AssetStoreDeps } from "../code-kit/asset-store";
import type { CacheLike, FetchLike } from "../code-kit/cache-download";
import { abortError } from "../code-kit/race-abort";
import { requestWithTimeout, type RequestWithTimeoutOptions } from "./request";

export interface FetchViaRequestUrlOptions extends Pick<RequestWithTimeoutOptions, "request" | "timers"> {
  /** Höchstens so lange je Datei warten (Millisekunden). */
  timeoutMs: number;
}

/** `FetchLike` über `requestUrl` mit Frist; siehe Kopf. `request` und `timers` nur für Tests. */
export function fetchViaRequestUrl(o: FetchViaRequestUrlOptions): FetchLike {
  return async (url, init) => {
    if (init.signal.aborted) throw abortError();
    const r = await requestWithTimeout({ url, method: "GET" }, { timeoutMs: o.timeoutMs, request: o.request, timers: o.timers });
    if (init.signal.aborted) throw abortError();
    if (r.ok) {
      const body = r.arrayBuffer;
      return new Response(body, { status: r.status, headers: { "content-length": String(body.byteLength) } });
    }
    if (r.kind === "http") return new Response(null, { status: r.status });
    throw new Error(r.kind === "timeout" ? `download timed out: ${url}` : `download failed: ${r.message}`);
  };
}

export interface RealAssetStoreOptions {
  /** Name des Cache-Speichers (`caches.open`), je Plugin eigen. */
  cacheName: string;
  /** Namespace der Cache-Schlüssel (`contentKey`), je Plugin eigen. */
  namespace: string;
  /** Wo die Dateien liegen; die Datei hängt `joinAssetUrl` an. */
  baseUrl: string;
  /** Frist je Datei (Millisekunden); gilt für den Standard-Transport. */
  timeoutMs: number;
  /** Ersetzt den Transport (Standard `fetchViaRequestUrl({ timeoutMs })`). */
  fetchFn?: FetchLike;
  /** Test-Ports: Cache-Speicher und `crypto.subtle` (Standard die globalen). */
  caches?: { open(name: string): Promise<CacheLike> };
  subtle?: Pick<SubtleCrypto, "digest">;
}

/** Echte Abhängigkeiten des Asset-Stores: Cache-Speicher des Browsers, `requestUrl`-Transport mit Frist, SHA-256 über `crypto.subtle`. */
export function realAssetStoreDeps(o: RealAssetStoreOptions): AssetStoreDeps {
  const fetchFn = o.fetchFn ?? fetchViaRequestUrl({ timeoutMs: o.timeoutMs });
  return {
    openCache: () => (o.caches ?? caches).open(o.cacheName),
    fetchFn,
    digest: (buf) => subtleSha256Hex(buf, o.subtle ?? crypto.subtle),
    urlFor: (file: AssetFile) => joinAssetUrl(o.baseUrl, file.fileName),
    namespace: o.namespace,
  };
}
