// Proben am Manifest, das der Build dieses Repos erzeugt, und an den Release-Fakten. Die Regeln der App (Mengen, Vorgaben, Download-URL) testet obsidian-kit.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ASSET_RELEASE, RELEASE_BASE_URL } from "../src/core/engine-manifest";
import { ASSET_SETS } from "../src/core/engine-manifest.generated";
import { ASR_MODELS } from "../src/vendor/kit-app/protocol-droid/core/engine-manifest";

describe("Release-Fakten", () => {
  it("RELEASE_BASE_URL ist das Forgejo-Release, weder GitHub noch Hugging Face", () => {
    expect(RELEASE_BASE_URL).not.toMatch(/github\.com|huggingface\.co/);
    expect(RELEASE_BASE_URL.startsWith("https://git.jkaindl.de/jkaindl/protocol-droid/releases/download")).toBe(true);
    expect(ASSET_RELEASE).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe("erzeugtes Manifest", () => {
  it("jede Datei aller Mengen hat eine 64-stellige Hex-Prüfsumme, eine Lizenz und eine Größe", () => {
    const ids = Object.keys(ASSET_SETS);
    expect(ids).toEqual(expect.arrayContaining(["runtime", "diarization", "vad", ...ASR_MODELS.map((m) => m.id)]));
    for (const id of ids) {
      for (const f of ASSET_SETS[id] ?? []) {
        expect(f.sha256, `${id}/${f.fileName}`).toMatch(/^[0-9a-f]{64}$/);
        expect(f.license.length, `${id}/${f.fileName}`).toBeGreaterThan(0);
        expect(f.bytes, `${id}/${f.fileName}`).toBeGreaterThan(0);
      }
    }
  });

  it("gleicher Dateiname und gleicher modelId/Pfad heißen gleiche Prüfsumme (Release-Ordner und Speicher-Cache im Worker schlüsseln danach)", () => {
    const seen = new Map<string, string>();
    for (const files of Object.values(ASSET_SETS)) {
      for (const f of files) {
        for (const k of [f.fileName, ...(f.modelId && f.path ? [`${f.modelId}/${f.path}`] : [])]) {
          const prev = seen.get(k);
          if (prev !== undefined) expect(prev, k).toBe(f.sha256);
          seen.set(k, f.sha256);
        }
      }
    }
  });

  it("jedes Spracherkennungsmodell der App hat die ONNX-Dateien zu seinen dtype, und der Bau pinnt dieselbe Revision", () => {
    const suffix = { fp32: "", fp16: "_fp16", q8: "_quantized", q4: "_q4", q4f16: "_q4f16" } as const;
    const build = readFileSync("scripts/build-assets.mjs", "utf8");
    for (const m of ASR_MODELS) {
      const files = (ASSET_SETS[m.id] ?? []).filter((f) => f.modelId === m.modelId);
      const paths = files.map((f) => f.path);
      expect(paths, m.id).toContain(`onnx/encoder_model${suffix[m.dtype.encoder_model]}.onnx`);
      expect(paths, m.id).toContain(`onnx/decoder_model_merged${suffix[m.dtype.decoder_model_merged]}.onnx`);
      expect(paths, m.id).toContain("tokenizer.json");
      expect(build, m.id).toContain(`revision: "${m.revision}"`);
      for (const f of files) expect(f.license).toMatch(/Whisper/);
    }
  });
});
