// Prüft ein veröffentlichtes Asset-Release so, wie das Plugin es sieht: jede Datei aus
// src/core/engine-manifest.generated.ts anonym über DEFAULT_ASSET_BASE laden, Größe und
// SHA-256 gegen das Manifest vergleichen.
//
// Warum neben upload-assets.mjs: dessen Gegenprobe lädt nur die ersten 100 Bytes
// (abrufbar ja/nein). Eine abgeschnittene oder vertauschte Datei fiele erst beim Nutzer
// auf, wenn das Plugin die Prüfsumme ablehnt. Erster Lauf 2026-11-03 nach 0.2.0:
// 32 von 32 gleich (damals als Wegwerfskript, hier dauerhaft).
//
//   node scripts/verify-assets.mjs          # Tag aus ASSET_RELEASE
//   node scripts/verify-assets.mjs 0.3.0    # anderer Tag
//
// Lädt alle Dateien vollständig (0.2.0: rund 1,6 GB), ohne Token.
import { createHash } from "node:crypto";
import { ladeManifest } from "./asset-manifest.mjs";

const manifest = await ladeManifest();
const tag = process.argv[2] ?? manifest.assetRelease;
const base = `${manifest.releaseBaseUrl}/${encodeURIComponent(tag)}`;
const files = manifest.dateien;

console.log(`Release ${tag}: ${files.size} Dateien aus ${base}`);
const bad = [];
for (const [name, f] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
  const res = await fetch(`${base}/${encodeURIComponent(name)}`, { redirect: "follow" });
  if (!res.ok || !res.body) {
    bad.push(`${name}: HTTP ${res.status}`);
    console.log(`  ❌ ${name} — HTTP ${res.status}`);
    continue;
  }
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of res.body) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  const digest = hash.digest("hex");
  const ok = bytes === f.bytes && digest === f.sha256;
  if (!ok) bad.push(`${name}: ${bytes} B statt ${f.bytes} B, SHA-256 ${digest === f.sha256 ? "gleich" : "abweichend"}`);
  console.log(`  ${ok ? "✅" : "❌"} ${name} (${bytes.toLocaleString("de-DE")} B)`);
}

if (bad.length > 0) {
  console.error(`\n${bad.length} Datei(en) weichen vom Manifest ab:\n  ${bad.join("\n  ")}`);
  process.exit(1);
}
console.log(`\n${files.size}/${files.size} Dateien anonym geladen, Größe und SHA-256 gleich dem Manifest.`);
