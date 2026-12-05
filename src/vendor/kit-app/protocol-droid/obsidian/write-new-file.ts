// vendored from obsidian-kit@0.126.0, src/apps/protocol-droid/obsidian/write-new-file.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Das Stück des Obsidian-Adapters, das das Schreiben braucht (`app.vault.adapter`). */
export interface NewFileAdapter {
  write(path: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}

/** Schreibt eine NEUE Datei, ohne dass ein Abbruch eine abgeschnittene Datei unter dem Zielnamen hinterlässt (P6 k9): erst `<pfad>.tmp`, dann `rename`.
 *  `adapter.write` kürzt das Ziel vor dem Schreiben auf 0 Bytes, ein Ende mitten darin ließe `transkript.json` halb zurück und der nächste Lauf schriebe `transkript-2.json`
 *  daneben. `rename` ersetzt in Obsidian kein vorhandenes Ziel (REGISTRY, gemessen 2026-08-18), deshalb nur für Dateien, die es noch nicht gibt: existiert das Ziel, wirft die Funktion,
 *  ohne etwas anzufassen. Bei einem Fehler wird die `.tmp` weggeräumt (best effort). */
export async function writeNewFile(adapter: NewFileAdapter, path: string, text: string): Promise<void> {
  if (await adapter.exists(path)) throw new Error(`${path} exists already`);
  const tmp = `${path}.tmp`;
  try {
    await adapter.write(tmp, text);
    await adapter.rename(tmp, path);
  } catch (e) {
    await adapter.remove(tmp).catch(() => undefined);
    throw e;
  }
}
