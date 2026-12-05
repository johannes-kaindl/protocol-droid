// Zwei Bundles (PROF-TS-02): main.js (Plugin; obsidian/electron extern) und dist-assets/pd-worker.js
// (Release-Asset, bewusst NICHT in main.js: Store-Grenze 5 MB, Spec §9).
import esbuild from "esbuild";

const prod = process.argv.includes("--production");
const workerOnly = process.argv.includes("--worker-only");
const common = {
  bundle: true,
  target: "es2022",
  sourcemap: prod ? false : "inline",
  minify: prod,
  treeShaking: true,
};

const plugin = workerOnly
  ? null
  : await esbuild.context({
      ...common,
      entryPoints: ["src/main.ts"],
      external: ["obsidian", "electron", "node:*"],
      format: "cjs",
      outfile: "main.js",
    });

const worker = await esbuild.context({
  ...common,
  // Das Worker-Asset ist reproduzierbar gebaut: keine Inline-Sourcemap, damit die Prüfsumme nicht vom Dev-Modus abhängt.
  sourcemap: false,
  minify: true,
  entryPoints: ["src/vendor/kit-app/protocol-droid/worker/pd-worker.ts"],
  format: "esm",
  platform: "browser",
  external: ["node:*"],
  // Gemessen (Obsidian 1.13.7 / Electron 39): auch ein Web Worker im Renderer hat ein `process`-Objekt (nodeIntegrationInWorker);
  // Emscripten-Module halten sich dann für Node (REGISTRY „Web Worker im Renderer hat process“). Zur Build-Zeit wegdefinieren.
  // transformers.js prüft `typeof process !== "undefined" && process.release.name === "node"` (IS_NODE_ENV) und wählte im Electron-Worker sonst den
  // Node-Zweig (`env.backends.onnx` bliebe leer: „onnx wasm backend missing“, gemessen 2026-11-03); deshalb auch den freien Bezeichner wegdefinieren.
  define: { "globalThis.process": "undefined", process: "undefined" },
  outfile: "dist-assets/pd-worker.js",
});

if (prod || workerOnly) {
  await plugin?.rebuild();
  await worker.rebuild();
  await plugin?.dispose();
  await worker.dispose();
} else {
  await plugin?.watch();
  await worker.watch();
  console.log("esbuild: watching…");
}
