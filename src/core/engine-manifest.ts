// Release-Fakten dieses Plugins: wo die Release-Assets liegen und an welchem Release. Das Release-Werkzeug des Dachs (`../../tools/release/lib/asset-manifest.mjs`)
// liest diese beiden Konstanten hier, `mountProtocolDroid` bekommt sie aus `main.ts`. Alles Übrige am Engine-Manifest (Modelle, Vorgaben, Mengen) liegt in der App
// (`src/vendor/kit-app/protocol-droid/core/engine-manifest.ts`); Größen und Prüfsummen schreibt `npm run assets` nach `engine-manifest.generated.ts`.

/** Release-Assets liegen am Forgejo-Release des Plugins (Spec §9). Nie GitHub, nie Hugging Face zur Laufzeit. */
export const RELEASE_BASE_URL = "https://git.jkaindl.de/jkaindl/protocol-droid/releases/download";
/** Release, an dem die Assets hängen; wandert nur, wenn sich Assets ändern (nicht mit jeder Plugin-Version). */
export const ASSET_RELEASE = "0.9.1";

/** Typ der Einträge im erzeugten Manifest. */
export type { ModelFile } from "../vendor/kit-app/protocol-droid/core/engine-manifest";
