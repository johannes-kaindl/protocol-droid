// Verdrahtet den Engine-Host mit den echten Browser-Bausteinen (Plan 2, Aufgabe 3). Nur Desktop: auf dem iPhone gibt es keinen Host.
import { EngineHost, type WorkerLike } from "./engine-host";
import { realStoreDeps } from "./asset-transport";
import { AssetStore } from "../vendor/code-kit/asset-store";
import { isLoopbackHttpUrl } from "../vendor/code-kit/loopback";
import { makeBlobWorker } from "../vendor/code-kit/blob-worker";

/** Startet den Worker als Blob-Modul aus dem geprüften Quelltext (kein Pfad, kein Netz); Baustein code-kit `makeBlobWorker`,
 *  die Blob-URL wird gleich nach `new Worker` widerrufen (Vorgabe, gemessen in Chromium; nur Desktop, kein iPhone-Host). */
function startWorker(source: string): WorkerLike {
  return makeBlobWorker(source, { name: "pd-worker" }) as unknown as WorkerLike;
}

/** `assetBaseUrl` aus `data.json` liegt im (synchronisierten) Vault; im Produktivbetrieb gilt nur Loopback, sonst bestimmte wer `data.json` schreibt
 *  Ziel und Schema des Klicks (Review P1 G1). Alles andere wird ignoriert und der Release-Pfad genommen. */
export function createEngineHost(assetBaseUrl?: string): EngineHost {
  const base = assetBaseUrl !== undefined && isLoopbackHttpUrl(assetBaseUrl) ? assetBaseUrl : undefined;
  return new EngineHost({
    store: new AssetStore(realStoreDeps(base)),
    makeWorker: startWorker,
    clock: { setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (id) => window.clearTimeout(id) },
  });
}
