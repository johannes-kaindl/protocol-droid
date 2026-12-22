// vendored from obsidian-kit@0.160.0, src/obsidian/file-dialog.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** file-dialog — Datei des Geräts wählen und eine Datei zum Speichern anbieten (Welle 47).
 *
 *  Vertrag: `pickFile(doc, accept) → Promise<File | null>` öffnet den Dialog des Geräts (auch am iPhone) über ein verstecktes `<input type="file">` und liefert die erste gewählte Datei, sonst `null`
 *  (Abbruch oder leere Auswahl). `downloadFile(doc, filename, blob)` bietet `blob` unter `filename` zum Speichern an (Verweis mit `download`, Objekt-Adresse sofort wieder frei). Gelesen wird die Datei
 *  über das `File`, nie über einen Pfad: ohne `node:`-Module.
 *
 *  `doc` ist das Dokument der aufrufenden Ansicht (`containerEl.ownerDocument`), damit beides in einem Popout geht. Das Eingabefeld hängt am `body`, solange der Dialog offen ist. Meldet ein
 *  Gerät weder `change` noch `cancel`, bleibt das Versprechen offen (das Feld ist unsichtbar und stört nicht).
 *
 *  Herkunft: health-vitals `obsidian/file-picker.ts`, kuro-gamification `obsidian/utils/fileIo.ts`, protocol-droid `obsidian/import-ui.ts` (drei Abzüge desselben Vorgangs). */

export function pickFile(doc: Document, accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = doc.body.createEl("input", { attr: { type: "file", accept } });
    input.hidden = true;
    const done = (file: File | null): void => { input.remove(); resolve(file); };
    input.addEventListener("change", () => { done(input.files?.[0] ?? null); }, { once: true });
    input.addEventListener("cancel", () => { done(null); }, { once: true });
    input.click();
  });
}

export function downloadFile(doc: Document, filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = doc.body.createEl("a", { attr: { href: url, download: filename } });
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
