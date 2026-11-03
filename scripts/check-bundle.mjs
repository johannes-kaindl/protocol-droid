// main.js muss klein bleiben: Worker, ORT-WASM und Modelle sind Release-Assets, kein Bundle-Inhalt
// (Store-Warnung ab 5 MB, local-image-generator 0.4). Quelle: audio-interface/scripts/check-bundle.mjs, Grenze hier 5 MB (Plan 2).
import { statSync } from "node:fs";
const max = 5 * 1024 * 1024;
const size = statSync("main.js").size;
if (size > max) {
  console.error(`check:bundle: main.js ist ${size} Bytes (> ${max}) — Assets gehören ins Release, nicht ins Bundle`);
  process.exit(1);
}
console.log(`check:bundle: main.js ${size} Bytes`);
