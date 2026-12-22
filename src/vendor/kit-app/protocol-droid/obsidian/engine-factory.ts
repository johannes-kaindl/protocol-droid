// vendored from obsidian-kit@0.160.0, src/apps/protocol-droid/obsidian/engine-factory.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Verdrahtet den Engine-Host mit den echten Browser-Bausteinen (Plan 2, Aufgabe 3). Nur Desktop: auf dem iPhone gibt es keinen Host.
import { EngineHost, type WorkerLike } from "./engine-host";
import { realAssetStoreDeps } from "../../../kit-obsidian/fetch-via-request-url";
import { ASSET_NAMESPACE, ENGINE_CACHE_NAME, defaultAssetBase } from "../core/engine-manifest";
import { AssetStore } from "../../../code-kit/asset-store";
import { isLoopbackHttpUrl } from "../../../code-kit/loopback";
import { makeBlobWorker } from "../../../code-kit/blob-worker";

/** Startet den Worker als Blob-Modul aus dem geprüften Quelltext (kein Pfad, kein Netz); Baustein code-kit `makeBlobWorker`,
 *  die Blob-URL wird gleich nach `new Worker` widerrufen (Vorgabe, gemessen in Chromium; nur Desktop, kein iPhone-Host). */
function startWorker(source: string): WorkerLike {
  return makeBlobWorker(source, { name: "pd-worker" }) as unknown as WorkerLike;
}

/** Frist je Datei: `requestUrl` kennt weder Streaming noch Abbruch, ein stockender Download hinge sonst ewig. */
const PER_FILE_TIMEOUT_MS = 15 * 60_000;

/** `assetBaseUrl` aus `data.json` liegt im (synchronisierten) Vault; im Produktivbetrieb gilt nur Loopback, sonst bestimmte wer `data.json` schreibt
 *  Ziel und Schema des Klicks (Review P1 G1). Alles andere wird ignoriert und der Release-Pfad genommen. */
export function createEngineHost(assetBaseUrl?: string): EngineHost {
  const base = assetBaseUrl !== undefined && isLoopbackHttpUrl(assetBaseUrl) ? assetBaseUrl : undefined;
  return new EngineHost({
    store: new AssetStore(realAssetStoreDeps({ cacheName: ENGINE_CACHE_NAME, namespace: ASSET_NAMESPACE, baseUrl: base ?? defaultAssetBase(), timeoutMs: PER_FILE_TIMEOUT_MS })),
    makeWorker: startWorker,
    clock: { setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (id) => window.clearTimeout(id) },
  });
}
