// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/core/import-plan.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { isAudioPath } from "../../../code-kit/audio-mime";
import { splitFileName } from "../../../code-kit/rel-path";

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
  return isAudioPath(`.${ext}`, IMPORT_EXTENSIONS);
}

export function planImport(fileName: string, modified: Date): ImportPlan | { error: "unsupported"; ext: string } {
  const { stem, ext } = splitFileName(fileName);
  if (!isImportExtension(ext)) return { error: "unsupported", ext };
  return { start: modified, title: stem.trim(), audioName: `aufnahme.${ext}` };
}
