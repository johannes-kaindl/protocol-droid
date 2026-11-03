// Verdrahtet den Engine-Host mit den echten Browser-Bausteinen (Plan 2, Aufgabe 3). Nur Desktop: auf dem iPhone gibt es keinen Host.
import { EngineHost, type WorkerLike } from "./engine-host";
import { realStoreDeps } from "./asset-transport";
import { AssetStore } from "../vendor/code-kit/asset-store";

/** Startet den Worker als Blob-Modul aus dem geprüften Quelltext (kein Pfad, kein Netz). */
function makeBlobWorker(source: string): WorkerLike {
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  const worker = new Worker(url, { type: "module", name: "pd-worker" });
  // Die Blob-URL wird nach dem Start nicht mehr gebraucht.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return worker as unknown as WorkerLike;
}

/** `assetBaseUrl` aus `data.json` liegt im (synchronisierten) Vault; im Produktivbetrieb gilt nur Loopback, sonst bestimmte wer `data.json` schreibt
 *  Ziel und Schema des Klicks (Review P1 G1). Alles andere wird ignoriert und der Release-Pfad genommen. */
export function acceptedAssetBase(url: string | undefined): string | undefined {
  if (!url) return undefined;
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(url) ? url.replace(/\/$/, "") : undefined;
}

export function createEngineHost(assetBaseUrl?: string): EngineHost {
  return new EngineHost({
    store: new AssetStore(realStoreDeps(acceptedAssetBase(assetBaseUrl))),
    makeWorker: makeBlobWorker,
    clock: { setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (id) => window.clearTimeout(id) },
  });
}
