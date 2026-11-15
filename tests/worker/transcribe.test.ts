import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { tolerateEmptyDecode } from "../../src/vendor/code-kit/asr-chunks";

const modelDir = path.join(os.homedir(), ".cache", "protocol-droid-assets", "models", "onnx-community", "whisper-base");
const hasModel = fs.existsSync(path.join(modelDir, "tokenizer.json"));

describe("Whisper-Tokenizer und leere Token-Arrays", () => {
  // Gegenprobe mit dem echten Tokenizer (K5-Abbruch 2026-11-14): ohne den Schutz wirft `_decode_asr` an einem Fenster mit Zeitstempel-Paar und ohne Text.
  // Läuft nur, wo die Modelle im Cache liegen (`~/.cache/protocol-droid-assets`); sonst ist der Punkt sichtbar übersprungen.
  it.skipIf(!hasModel)("echter Whisper-Tokenizer: ein Fenster mit Zeitstempel-Paar ohne Text bricht `_decode_asr` nicht mehr ab", async () => {
    const { AutoTokenizer, env } = await import("@huggingface/transformers");
    env.localModelPath = path.join(modelDir, "..", "..");
    env.allowRemoteModels = false;
    const tk = await AutoTokenizer.from_pretrained("onnx-community/whisper-base");
    const tb = 50364;
    const chunks = [{ tokens: [tb, tb + 10], stride: [30, 0, 0] }];
    const opts = { time_precision: 0.02, return_timestamps: true, force_full_sequences: false };
    const t = tk as unknown as { _decode_asr: (c: unknown, o: unknown) => [string, { chunks?: { text: string }[] }]; decode: (ids: unknown, a?: unknown) => string };
    expect(() => t._decode_asr(chunks, opts)).toThrow(/non-empty array/);
    tolerateEmptyDecode(t);
    const [text, extra] = t._decode_asr(chunks, opts);
    expect(text).toBe("");
    expect(extra.chunks?.map((c) => c.text)).toEqual([""]);
  });
});
