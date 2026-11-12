// Gemeinsame Teile von upload-assets.mjs und verify-assets.mjs: das Manifest lesen und einen Ordner dagegen prüfen.
import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

/** Liest `ASSET_RELEASE`, `RELEASE_BASE_URL` und die Dateien des generierten Manifests (Name → { fileName, bytes, sha256 }). */
export async function ladeManifest(wurzel = ".") {
  const manifestSrc = await readFile(join(wurzel, "src/core/engine-manifest.ts"), "utf8");
  const generatedSrc = await readFile(join(wurzel, "src/core/engine-manifest.generated.ts"), "utf8");
  const konstante = (name) => {
    const m = manifestSrc.match(new RegExp(`export const ${name} = "([^"]+)"`));
    if (!m) throw new Error(`${name} nicht in src/core/engine-manifest.ts gefunden`);
    return m[1];
  };
  // Das generierte Manifest ist ein JSON-Objekt hinter `= ` und vor dem schließenden `;`.
  const start = generatedSrc.indexOf("= {");
  if (start < 0) throw new Error("ASSET_SETS nicht in src/core/engine-manifest.generated.ts gefunden");
  const sets = JSON.parse(generatedSrc.slice(start + 2).trim().replace(/;$/, ""));
  const dateien = new Map();
  for (const liste of Object.values(sets)) for (const f of liste) dateien.set(f.fileName, f);
  if (dateien.size === 0) throw new Error("Manifest ohne Dateien");
  return { assetRelease: konstante("ASSET_RELEASE"), releaseBaseUrl: konstante("RELEASE_BASE_URL"), dateien };
}

/** Prüft den Ordner gegen das Manifest: jede Manifest-Datei vorhanden mit gleicher Größe und gleichem SHA-256, keine Datei darüber hinaus.
 *  Gibt die Abweichungen als Texte zurück (leer = in Ordnung). Ein veralteter Worker im Ordner gäbe jedem Nutzer „checksum mismatch“. */
export async function pruefeOrdner(ordner, dateien) {
  const abweichungen = [];
  const vorhanden = new Set(await readdir(ordner));
  for (const name of vorhanden) if (!dateien.has(name)) abweichungen.push(`${name}: nicht im Manifest`);
  for (const [name, f] of dateien) {
    if (!vorhanden.has(name)) { abweichungen.push(`${name}: fehlt im Ordner`); continue; }
    const pfad = join(ordner, name);
    const bytes = (await stat(pfad)).size;
    if (bytes !== f.bytes) { abweichungen.push(`${name}: ${bytes} B statt ${f.bytes} B`); continue; }
    const digest = createHash("sha256").update(await readFile(pfad)).digest("hex");
    if (digest !== f.sha256) abweichungen.push(`${name}: SHA-256 weicht ab`);
  }
  return abweichungen;
}
