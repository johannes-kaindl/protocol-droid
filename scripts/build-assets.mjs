#!/usr/bin/env node
// Baut die Release-Assets und schreibt das generierte Manifest (Größe + SHA-256 je Datei, Plan 2 Aufgabe 3).
// Die Prüfsummen landen so in main.js; der Host vergleicht vor jedem Start (Spec §9). Idempotent.
// Muster: audio-interface/scripts/build-assets.mjs. Modelle kommen von Hugging Face zu gepinnten Commits
// (nur hier, im Build des Entwicklers, nie zur Laufzeit) und liegen unter ~/.cache/protocol-droid-assets/models/<modelId>/<pfad>.
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const CACHE = join(homedir(), ".cache", "protocol-droid-assets", "models");
const HF = "https://huggingface.co";

/** Mengen mit Modellen. Reihenfolge der Dateien = Reihenfolge im Manifest. */
const WHISPER_COMMON = ["config.json", "generation_config.json", "preprocessor_config.json", "tokenizer.json", "tokenizer_config.json"];
const WHISPER_LICENSE = "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community";

/** Spracherkennungs-Mengen (Plan 2, Aufgabe 9). Kein `sha256`-Pin von Hand: Der Bezug wird gegen die Baumangabe von Hugging Face zum gepinnten Commit geprüft
 *  (LFS-Dateien: SHA-256, übrige: Git-Blob-SHA-1), danach schreibt das Manifest die SHA-256 jeder Datei. dtype je Datei steht in `engine-manifest.ts` (ASR_MODELS). */
const ASR_SETS = {
  "asr-base": { modelId: "onnx-community/whisper-base", revision: "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c", onnx: ["onnx/encoder_model_quantized.onnx", "onnx/decoder_model_merged_quantized.onnx"] },
  "asr-small": { modelId: "onnx-community/whisper-small", revision: "36050c46d777d46dc4b5f43f6d90574fc38f8732", onnx: ["onnx/encoder_model_quantized.onnx", "onnx/decoder_model_merged_quantized.onnx"] },
  "asr-small-webgpu": { modelId: "onnx-community/whisper-small", revision: "36050c46d777d46dc4b5f43f6d90574fc38f8732", onnx: ["onnx/encoder_model.onnx", "onnx/decoder_model_merged_q4.onnx"] },
  "asr-large-v3-turbo": { modelId: "onnx-community/whisper-large-v3-turbo", revision: "360ebcde2559d60bb474678be3c1de9ef347d01a", onnx: ["onnx/encoder_model_q4f16.onnx", "onnx/decoder_model_merged_q4f16.onnx"] },
};

/** Sprachaktivität (Plan 2, Aufgabe 10): Silero VAD v5, MIT. Nur das ONNX-Modell; transformers.js braucht keine `config.json`, wenn `config.model_type` gesetzt ist. */
const VAD_SET = { modelId: "onnx-community/silero-vad", revision: "e71cae966052b992a7eca6b17738916ce0eca4ec", license: "MIT (Silero VAD v5, ONNX-Konvertierung onnx-community)", files: ["onnx/model.onnx"], verify: "hf" };

const MODEL_SETS = {
  diarization: [
    {
      modelId: "onnx-community/pyannote-segmentation-3.0",
      revision: "733a93b6473d019a773298e08cefa686894b1854",
      license: "MIT (pyannote-segmentation-3.0)",
      files: ["config.json", "preprocessor_config.json", "onnx/model.onnx"],
      // Erwartete SHA-256 je Datei (Erstbezug von Hugging Face ist so nicht blind; Review P1 G5).
      sha256: { "config.json": "5a4c6bb4f49f1b47c9bd398aac78b8cd4a9f30a0ff91b5c2dc68d05e13e160cf", "preprocessor_config.json": "dfc7d35a3895f8997eb94521e28b1921c03480a34fa9bcbb6bef1f1934f81480", "onnx/model.onnx": "057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25" },
    },
    {
      modelId: "onnx-community/wespeaker-voxceleb-resnet34-LM",
      revision: "6a61a1833ff2583aabeba044f5c8221f00b67ceb",
      license: "CC-BY-4.0 (WeSpeaker ResNet34-LM, Namensnennung im README)",
      files: ["config.json", "preprocessor_config.json", "onnx/model.onnx"],
      // Erwartete SHA-256 je Datei (Erstbezug von Hugging Face ist so nicht blind; Review P1 G5).
      sha256: { "config.json": "4a65a1544d2085d7819632f130583d83f6815f49ef6c8ba6c8eb460bd4085041", "preprocessor_config.json": "a81bbded0530b1bf5c3d395d2c5c7c266686e348be5989171290ace960f24ec2", "onnx/model.onnx": "3955447b0499dc9e0a4541a895df08b03c69098eba4e56c02b5603e9f7f4fcbb" },
    },
  ],
};

MODEL_SETS.vad = [VAD_SET];
for (const [id, a] of Object.entries(ASR_SETS)) {
  MODEL_SETS[id] = [{ modelId: a.modelId, revision: a.revision, license: WHISPER_LICENSE, files: [...WHISPER_COMMON, ...a.onnx], verify: "hf" }];
}

mkdirSync("dist-assets", { recursive: true });
execSync("node esbuild.config.mjs --worker-only", { stdio: "inherit" });

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const gitBlobSha1 = (path) => { const b = readFileSync(path); return createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex"); };

/** Baumangabe von Hugging Face zu (Modell, Commit): Pfad → Eintrag. Einmal je Paar abgerufen. */
const trees = new Map();
async function hfTree(modelId, revision) {
  const key = `${modelId}@${revision}`;
  if (!trees.has(key)) {
    const r = await fetch(`${HF}/api/models/${modelId}/tree/${revision}?recursive=true`);
    if (!r.ok) throw new Error(`${key}: Baumangabe HTTP ${r.status}`);
    trees.set(key, new Map((await r.json()).map((e) => [e.path, e])));
  }
  return trees.get(key);
}
async function verifyHf(m, path, file) {
  const entry = (await hfTree(m.modelId, m.revision)).get(path);
  if (!entry) throw new Error(`${m.modelId}@${m.revision}: ${path} fehlt in der Baumangabe`);
  const ok = entry.lfs ? entry.lfs.oid === sha256(file) : entry.oid === gitBlobSha1(file);
  if (!ok) throw new Error(`${m.modelId}/${path}: weicht von der Baumangabe von Hugging Face ab (Cache ${file} löschen und neu laden)`);
}

// Name der ORT-WASM-Datei aus dem gebauten Worker lesen: die WASM-Variante MUSS zum Bundle-Glue passen
// (REGISTRY „asyncify statt jsep“), deshalb kein fest eingetragener Name.
const bundle = readFileSync("dist-assets/pd-worker.js", "utf8");
// Der Netz-Wächter muss im Bundle vor jedem Zugriff auf `globalThis.fetch` stehen (transformers.js fängt die Referenz beim Laden ein; Review P1 G3).
const guardAt = bundle.indexOf("pd-worker: kein Netz");
const fetchAt = bundle.indexOf("globalThis.fetch");
if (guardAt < 0 || (fetchAt >= 0 && fetchAt < guardAt)) {
  throw new Error(`Netz-Wächter steht nicht vor globalThis.fetch im Worker-Bundle (Wächter ${guardAt}, fetch ${fetchAt}): Importreihenfolge in pd-worker.ts prüfen`);
}
const wasmNames = [...new Set([...bundle.matchAll(/ort-wasm-simd-threaded[A-Za-z0-9.-]*\.wasm/g)].map((m) => m[0]))];
if (wasmNames.length !== 1) {
  throw new Error(`Worker-Bundle nennt ${wasmNames.length} ORT-WASM-Dateien (${wasmNames.join(", ")}); erwartet genau eine. Paarungsregel prüfen.`);
}
const wasmName = wasmNames[0];
const wasmSrc = join("node_modules", "onnxruntime-web", "dist", wasmName);
if (!existsSync(wasmSrc)) throw new Error(`${wasmSrc} fehlt`);
copyFileSync(wasmSrc, join("dist-assets", wasmName));

const row = (f) => f;
const sets = {
  runtime: [
    { key: "worker", fileName: "pd-worker.js", bytes: statSync("dist-assets/pd-worker.js").size, sha256: sha256("dist-assets/pd-worker.js"),
      license: "AGPL-3.0-or-later (enthält @huggingface/transformers Apache-2.0, onnxruntime-web MIT)" },
    { key: "wasm", fileName: wasmName, bytes: statSync(join("dist-assets", wasmName)).size, sha256: sha256(join("dist-assets", wasmName)),
      license: "MIT (onnxruntime-web)" },
  ],
};

for (const [setId, models] of Object.entries(MODEL_SETS)) {
  sets[setId] = [];
  for (const m of models) {
    for (const path of m.files) {
      const cached = join(CACHE, m.modelId, path);
      if (!existsSync(cached)) {
        const url = `${HF}/${m.modelId}/resolve/${m.revision}/${path}`;
        console.log(`lade ${url}`);
        const r = await fetch(url);
        if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
        mkdirSync(dirname(cached), { recursive: true });
        writeFileSync(cached, Buffer.from(await r.arrayBuffer()));
      }
      if (m.verify === "hf") {
        await verifyHf(m, path, cached);
      } else {
        const pin = m.sha256[path];
        if (!pin) throw new Error(`${m.modelId}/${path}: keine erwartete SHA-256 in MODEL_SETS`);
        if (sha256(cached) !== pin) throw new Error(`${m.modelId}/${path}: SHA-256 weicht vom gepinnten Wert ab (Cache ${cached} löschen und neu laden, sonst Quelle prüfen)`);
      }
      const fileName = `${m.modelId.split("/")[1]}--${path.replaceAll("/", "--")}`;
      copyFileSync(cached, join("dist-assets", fileName));
      sets[setId].push({
        key: fileName, fileName, bytes: statSync(cached).size, sha256: sha256(cached), license: m.license,
        modelId: m.modelId, path,
      });
    }
  }
}

// Alles in dist-assets/, was nicht im Manifest steht, ist Altlast und würde mit hochgeladen.
const known = new Set(Object.values(sets).flat().map((f) => f.fileName));
for (const name of readdirSync("dist-assets")) {
  if (!known.has(name)) throw new Error(`dist-assets/${name} steht nicht im Manifest — Ordner leeren (rm -rf dist-assets) und neu bauen`);
}

const ts = [
  "// GENERIERT von scripts/build-assets.mjs — nicht von Hand editieren. Größe/SHA-256 der Release-Assets.",
  "// Bewusst OHNE Version: die Version des Asset-Releases steht in engine-manifest.ts (ASSET_RELEASE).",
  'import type { ModelFile } from "./engine-manifest";',
  "",
  `export const ASSET_SETS: Record<string, ModelFile[]> = ${JSON.stringify(Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, v.map(row)])), null, 2)};`,
  "",
].join("\n");
writeFileSync("src/core/engine-manifest.generated.ts", ts);
console.log("assets:", Object.values(sets).flat().map((r) => `${r.fileName} ${r.bytes}`).join(" · "));
