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
const MODEL_SETS = {
  diarization: [
    {
      modelId: "onnx-community/pyannote-segmentation-3.0",
      revision: "733a93b6473d019a773298e08cefa686894b1854",
      license: "MIT (pyannote-segmentation-3.0)",
      files: ["config.json", "preprocessor_config.json", "onnx/model.onnx"],
    },
    {
      modelId: "onnx-community/wespeaker-voxceleb-resnet34-LM",
      revision: "6a61a1833ff2583aabeba044f5c8221f00b67ceb",
      license: "CC-BY-4.0 (WeSpeaker ResNet34-LM, Namensnennung im README)",
      files: ["config.json", "preprocessor_config.json", "onnx/model.onnx"],
    },
  ],
};

mkdirSync("dist-assets", { recursive: true });
execSync("node esbuild.config.mjs --worker-only", { stdio: "inherit" });

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

// Name der ORT-WASM-Datei aus dem gebauten Worker lesen: die WASM-Variante MUSS zum Bundle-Glue passen
// (REGISTRY „asyncify statt jsep“), deshalb kein fest eingetragener Name.
const bundle = readFileSync("dist-assets/pd-worker.js", "utf8");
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
