import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { realAssetStoreDeps } from "../../src/vendor/kit-obsidian/fetch-via-request-url";
import { totalBytes } from "../../src/vendor/code-kit/asset-store";
import { ASR_MODELS, ASSET_NAMESPACE, ASSET_RELEASE, DEFAULT_DIARIZE, defaultAsrModel, RELEASE_BASE_URL, assetSet, DEFAULT_ASSET_BASE, MODEL_REMOTE_HOST, modelRequestUrl } from "../../src/core/engine-manifest";
import { ASSET_SETS } from "../../src/core/engine-manifest.generated";
import { PYANNOTE_31_CLUSTERING } from "../../src/vendor/code-kit/diarization";

describe("engine-manifest", () => {
  it("RELEASE_BASE_URL enthält weder github.com noch huggingface.co", () => {
    expect(RELEASE_BASE_URL).not.toMatch(/github\.com/);
    expect(RELEASE_BASE_URL).not.toMatch(/huggingface\.co/);
    expect(RELEASE_BASE_URL.startsWith("https://git.jkaindl.de/jkaindl/protocol-droid/releases/download")).toBe(true);
  });

  it("jede datei aller mengen hat eine 64-stellige hex-prüfsumme, eine lizenz und eine größe", () => {
    const ids = Object.keys(ASSET_SETS);
    expect(ids).toContain("runtime");
    expect(ids).toContain("diarization");
    for (const id of ids) {
      for (const f of ASSET_SETS[id] ?? []) {
        expect(f.sha256, `${id}/${f.fileName}`).toMatch(/^[0-9a-f]{64}$/);
        expect(f.license.length, `${id}/${f.fileName}`).toBeGreaterThan(0);
        expect(f.bytes, `${id}/${f.fileName}`).toBeGreaterThan(0);
      }
    }
  });

  it("dateinamen sind über alle mengen eindeutig oder byte-gleich", () => {
    const seen = new Map<string, string>();
    for (const files of Object.values(ASSET_SETS)) {
      for (const f of files) {
        const prev = seen.get(f.fileName);
        if (prev !== undefined) expect(prev).toBe(f.sha256);
        seen.set(f.fileName, f.sha256);
      }
    }
  });

  it("gleicher modelId/pfad heißt gleiche prüfsumme über alle mengen (der Speicher-Cache im Worker schlüsselt danach)", () => {
    const seen = new Map<string, string>();
    for (const files of Object.values(ASSET_SETS)) {
      for (const f of files) {
        if (!f.modelId || !f.path) continue;
        const k = `${f.modelId}/${f.path}`;
        const prev = seen.get(k);
        if (prev !== undefined) expect(prev, k).toBe(f.sha256);
        seen.set(k, f.sha256);
      }
    }
  });

  it("die Download-URL nutzt ASSET_RELEASE, nicht die plugin-version", () => {
    const f = assetSet("runtime")?.assets[0];
    if (!f) throw new Error("runtime ohne datei");
    expect(DEFAULT_ASSET_BASE).toBe(`${RELEASE_BASE_URL}/${ASSET_RELEASE}`);
    const deps = (baseUrl: string) => realAssetStoreDeps({ cacheName: "c", namespace: ASSET_NAMESPACE, baseUrl, timeoutMs: 1 });
    expect(deps(DEFAULT_ASSET_BASE).urlFor(f)).toBe(`${RELEASE_BASE_URL}/${ASSET_RELEASE}/${f.fileName}`);
    expect(deps("http://127.0.0.1:1/assets/").urlFor(f)).toBe(`http://127.0.0.1:1/assets/${f.fileName}`);
  });

  it("assetSet kennt die mengen, totalBytes summiert", () => {
    expect(assetSet("gibtsnicht")).toBeUndefined();
    const s = assetSet("diarization");
    expect(s?.id).toBe("diarization");
    expect(totalBytes(s ?? { id: "x", assets: [] })).toBe((s?.assets ?? []).reduce((n, f) => n + f.bytes, 0));
    expect(ASSET_NAMESPACE).toBe("protocol-droid");
  });

  it("modelle tragen modelId und pfad für den speicher-cache im worker", () => {
    const models = (assetSet("diarization")?.assets ?? []).filter((f) => "modelId" in f);
    expect(models.length).toBeGreaterThanOrEqual(6);
    const m = models.find((f) => "path" in f && f.path === "onnx/model.onnx");
    expect(m).toBeDefined();
    if (m && "modelId" in m && m.modelId && "path" in m && m.path) {
      expect(modelRequestUrl(m.modelId, m.path)).toBe(`${MODEL_REMOTE_HOST}${m.modelId}/resolve/main/${m.path}`);
    }
  });

  it("DEFAULT_DIARIZE ist die gemessene Vorgabe: Schritt 2,5 s, Embeddings auf webgpu, pyannote-Clustering", () => {
    expect(DEFAULT_DIARIZE).toEqual({ stepSec: 2.5, embeddingDevice: "webgpu", clustering: { ...PYANNOTE_31_CLUSTERING, shortBelow: 300, shortMinClusterSize: 6 } });
    expect(DEFAULT_DIARIZE.clustering.minClusterSize).toBe(12); // lange Aufnahmen (K5/K6) sind mit 12 gemessen
  });

  it("die Vorgabe-Modelle gehören zu ihrem Gerät: webgpu mit large-v3-turbo, sonst wasm mit base", () => {
    expect(defaultAsrModel(true)).toBe("asr-large-v3-turbo");
    expect(defaultAsrModel(false)).toBe("asr-base");
    expect(ASR_MODELS.find((m) => m.id === defaultAsrModel(true))?.devices).toContain("webgpu");
    expect(ASR_MODELS.find((m) => m.id === defaultAsrModel(false))?.devices).toContain("wasm");
  });

  describe("Spracherkennungsmodelle", () => {
    const suffix = { fp32: "", fp16: "_fp16", q8: "_quantized", q4: "_q4", q4f16: "_q4f16" } as const;

    it("jedes Modell hat eine Menge, deren ONNX-Dateien zu den dtype passen, und der Bau pinnt dieselbe Revision", () => {
      const build = readFileSync("scripts/build-assets.mjs", "utf8");
      for (const m of ASR_MODELS) {
        const paths = (ASSET_SETS[m.id] ?? []).filter((f) => f.modelId === m.modelId).map((f) => f.path);
        expect(paths, m.id).toContain(`onnx/encoder_model${suffix[m.dtype.encoder_model]}.onnx`);
        expect(paths, m.id).toContain(`onnx/decoder_model_merged${suffix[m.dtype.decoder_model_merged]}.onnx`);
        expect(paths, m.id).toContain("tokenizer.json");
        expect(build, m.id).toContain(`revision: "${m.revision}"`);
      }
    });

    it("Lizenzangabe nennt Whisper", () => {
      for (const m of ASR_MODELS) for (const f of ASSET_SETS[m.id] ?? []) expect(f.license).toMatch(/Whisper/);
    });
  });
});
