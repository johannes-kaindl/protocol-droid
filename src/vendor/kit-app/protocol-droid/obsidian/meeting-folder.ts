// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/obsidian/meeting-folder.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { BinaryStore } from "../../../code-kit/chunk-journal";
import { ensureDir } from "../../../code-kit/ensure-dir";
import { firstFreeNameAsync } from "../../../code-kit/filename-policy";
import { baseName as fileBaseName } from "../../../code-kit/rel-path";
import { joinVaultPath, normalizeVaultDir } from "../../../kit/vault-path";

/** Verweis auf die Notiz: `path()` liefert immer den aktuellen Pfad, auch nach einer Umbenennung (hinter der Datei, nicht hinter dem Pfad). */
export interface NoteRef { path(): string }

export interface MeetingFolderDeps {
  store: BinaryStore;
  createNote(path: string, frontmatter: Record<string, unknown>, body: string): Promise<NoteRef>;
  /** Ordnername nach der Dateinamen-Richtlinie (`vaultNotes().safeFolderName`); ohne: unverändert. */
  safeFolderName?(name: string): string;
}

/** Ordner und Notiz einer Besprechung anlegen: der eine Weg für Aufnahme und Import. Nie in einen bestehenden Ordner schreiben (bei gleichem Namen
 *  wird ` 2`, ` 3` … angehängt, code-kit `firstFreeNameAsync`). `frontmatter` bekommt den endgültigen Ordner, damit die Notiz auf Dateien darin verweisen kann.
 *  `onFolder` meldet den Ordner, sobald er existiert, damit ein Aufrufer, dessen nächster Schritt scheitert, aufräumen kann. */
export async function createMeetingFolder(
  deps: MeetingFolderDeps,
  rootFolder: string,
  baseName: string,
  frontmatter: (folder: string) => Record<string, unknown>,
  body: string,
  onFolder?: (folder: string) => void,
): Promise<{ folder: string; notePath: string; note: NoteRef; root: string }> {
  const root = normalizeVaultDir(rootFolder);
  await ensureDir(deps.store, root);
  const folder = await firstFreeNameAsync(joinVaultPath(root, deps.safeFolderName?.(baseName) ?? baseName), "folder", (p) => deps.store.exists(p));
  // Einstufig und bewusst kein ensureDir: der Ordner muss neu sein, sein Elternordner steht schon.
  await deps.store.mkdir(folder);
  onFolder?.(folder);
  const note = await deps.createNote(joinVaultPath(folder, `${fileBaseName(folder)}.md`), frontmatter(folder), body);
  return { folder, notePath: note.path(), note, root };
}
