/** Import fertiger Audiodateien: was aus einem Dateinamen und einer Änderungszeit wird. Rein, ohne `obsidian`-Import.
 *  Video bleibt Zusatz (Spec §11): `mov` und `mp4` sind ausdrücklich nicht dabei. */
export const IMPORT_EXTENSIONS = ["m4a", "mp3", "wav", "webm", "ogg"] as const;
export type ImportExtension = (typeof IMPORT_EXTENSIONS)[number];

export interface ImportPlan {
  /** Beginn der Besprechung: Änderungszeit der Datei. */
  start: Date;
  /** Dateiname ohne Endung. */
  title: string;
  /** `aufnahme.<ext>` im Besprechungsordner. */
  audioName: string;
}

export function isImportExtension(ext: string): ext is ImportExtension {
  return (IMPORT_EXTENSIONS as readonly string[]).includes(ext);
}

/** Dateiname ohne Pfad und Endung, die Endung in Kleinbuchstaben (`""`, wenn es keine gibt). */
export function splitFileName(fileName: string): { stem: string; ext: string } {
  const name = fileName.slice(Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\")) + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? { stem: name, ext: "" } : { stem: name.slice(0, dot), ext: name.slice(dot + 1).toLowerCase() };
}

export function planImport(fileName: string, modified: Date): ImportPlan | { error: "unsupported"; ext: string } {
  const { stem, ext } = splitFileName(fileName);
  if (!isImportExtension(ext)) return { error: "unsupported", ext };
  return { start: modified, title: stem.trim(), audioName: `aufnahme.${ext}` };
}
