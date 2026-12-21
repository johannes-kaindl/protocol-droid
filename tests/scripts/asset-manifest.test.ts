import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// Lesen und Prüfen des Manifests liegt im Dach (`../../tools/release/lib/asset-manifest.mjs`, getestet in `tools/release/tests/release-assets.test.ts`:
// Ordner gegen Manifest in beiden Richtungen, veralteter Worker über die Prüfsumme). Hier bleibt die Probe am ECHTEN Manifest dieses Repos.
// Die GitHub-CI klont ohne Dach: dort ist der Test übersprungen (sichtbar als skipped), nicht rot.
const DACH_LIB = resolve("../../tools/release/lib/asset-manifest.mjs");

describe.skipIf(!existsSync(DACH_LIB))("ladeManifest (Dach) am echten Manifest", () => {
  it("liest ASSET_RELEASE und Dateien mit SHA-256", async () => {
    const { ladeManifest } = await import(/* @vite-ignore */ pathToFileURL(DACH_LIB).href);
    const m = await ladeManifest();
    expect(m.assetRelease).toMatch(/^\d+\.\d+\.\d+$/);
    expect(m.dateien.size).toBeGreaterThan(20);
    expect(m.dateien.get("pd-worker.js")?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
