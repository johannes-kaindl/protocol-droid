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

mkdirSync("dist-assets", { recursive: true });
execSync("node esbuild.config.mjs --worker-only", { stdio: "inherit" });

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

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
      const pin = m.sha256[path];
      if (!pin) throw new Error(`${m.modelId}/${path}: keine erwartete SHA-256 in MODEL_SETS`);
      if (sha256(cached) !== pin) throw new Error(`${m.modelId}/${path}: SHA-256 weicht vom gepinnten Wert ab (Cache ${cached} löschen und neu laden, sonst Quelle prüfen)`);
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
