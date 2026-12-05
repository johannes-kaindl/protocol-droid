// src/core, der reine Kern der App und die vendorten reinen Kit-Ordner dürfen `obsidian` nicht importieren (PROF-OBS-03/04).
// Bewusst ein Script und kein grep-Einzeiler: grep in package.json erfasst nur eine
// Anfuehrungszeichen-Variante und laesst die andere still durch.
// Nicht geprueft: src/vendor/kit-obsidian (die Obsidian-Schicht des Kits) und src/main.ts.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src/core", "src/vendor/code-kit", "src/vendor/kit", "src/vendor/kit-app/protocol-droid/core"];
const FORBIDDEN = /(?:from|import)\s*\(?\s*["']obsidian(\/[^"']*)?["']/;

// Git trackt keine leeren Verzeichnisse — ein frischer Klon, dessen src/core noch nichts
// enthaelt (vor Task 8), hat den Ordner schlicht nicht. Ohne Guard crasht readdirSync mit ENOENT.
function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

// CORE-TEST-19: „nichts gemessen“ ist kein Erfolg. Jede Wurzel, die vendort ist, muss Dateien tragen;
// nur src/core darf vor Task 8 leer sein. Ein leerer Lauf insgesamt (falsches CWD) ist ein Fehler.
const files = ROOTS.flatMap(walk).filter((f) => f.endsWith(".ts"));
if (files.length === 0) {
  console.error(`check:pure: keine .ts-Datei unter ${ROOTS.join(", ")} gefunden — nichts geprüft (falsches Verzeichnis?)`);
  process.exit(1);
}
for (const root of ROOTS.filter((r) => r !== "src/core")) {
  if (!walk(root).some((f) => f.endsWith(".ts"))) {
    console.error(`check:pure: ${root} enthält keine .ts-Datei — Vendoring fehlt (tools/sync-kit.sh)?`);
    process.exit(1);
  }
}
const offenders = files.filter((f) => FORBIDDEN.test(readFileSync(f, "utf8")));

if (offenders.length > 0) {
  console.error("Diese Dateien dürfen obsidian nicht importieren:");
  for (const f of offenders) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`check:pure: ${ROOTS.join(", ")} sind frei von obsidian (${files.length} Dateien geprüft)`);
