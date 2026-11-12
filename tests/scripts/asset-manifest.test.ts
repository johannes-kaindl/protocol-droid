import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ladeManifest, pruefeOrdner, type ManifestDatei } from "../../scripts/asset-manifest.mjs";

const dirs: string[] = [];
function ordner(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), "pd-assets-"));
  dirs.push(d);
  for (const [n, inhalt] of Object.entries(files)) writeFileSync(join(d, n), inhalt);
  return d;
}
const eintrag = (name: string, inhalt: string): [string, ManifestDatei] => [name, { fileName: name, bytes: Buffer.byteLength(inhalt), sha256: createHash("sha256").update(inhalt).digest("hex") }];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe("pruefeOrdner", () => {
  it("gleicher Inhalt: keine Abweichung", async () => {
    const d = ordner({ "a.js": "alpha", "b.onnx": "beta" });
    expect(await pruefeOrdner(d, new Map([eintrag("a.js", "alpha"), eintrag("b.onnx", "beta")]))).toEqual([]);
  });
  it("veralteter Worker (gleiche Größe, anderer Inhalt) fällt über die Prüfsumme auf", async () => {
    const d = ordner({ "a.js": "alpha" });
    expect(await pruefeOrdner(d, new Map([eintrag("a.js", "ALPHA")]))).toEqual(["a.js: SHA-256 weicht ab"]);
  });
  it("andere Größe, fehlende und überzählige Datei", async () => {
    const d = ordner({ "a.js": "alpha", "extra.bin": "x" });
    const r = await pruefeOrdner(d, new Map([eintrag("a.js", "alphaX"), eintrag("fehlt.js", "f")]));
    expect(r).toContain("extra.bin: nicht im Manifest");
    expect(r).toContain("a.js: 5 B statt 6 B");
    expect(r).toContain("fehlt.js: fehlt im Ordner");
  });
});

describe("ladeManifest", () => {
  it("liest das echte Manifest des Repos: ASSET_RELEASE und Dateien mit SHA-256", async () => {
    const m = await ladeManifest();
    expect(m.assetRelease).toMatch(/^\d+\.\d+\.\d+$/);
    expect(m.dateien.size).toBeGreaterThan(20);
    expect(m.dateien.get("pd-worker.js")?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
