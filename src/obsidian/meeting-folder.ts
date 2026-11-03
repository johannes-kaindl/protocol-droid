import type { BinaryStore } from "../vendor/code-kit/chunk-journal";
import { joinVaultPath, normalizeVaultDir } from "../vendor/kit/vault-path";

/** Verweis auf die Notiz: `path()` liefert immer den aktuellen Pfad, auch nach einer Umbenennung (hinter der Datei, nicht hinter dem Pfad). */
export interface NoteRef { path(): string }

export interface MeetingFolderDeps {
  store: BinaryStore;
  createNote(path: string, frontmatter: Record<string, unknown>, body: string): Promise<NoteRef>;
}

async function ensureDir(store: BinaryStore, dir: string): Promise<void> {
  let acc = "";
  for (const part of normalizeVaultDir(dir).split("/").filter((p) => p !== "")) {
    acc = acc === "" ? part : `${acc}/${part}`;
    if (!(await store.exists(acc))) await store.mkdir(acc);
  }
}

/** Ordner und Notiz einer Besprechung anlegen: der eine Weg für Aufnahme und Import. Nie in einen bestehenden Ordner schreiben (bei gleichem Namen
 *  wird `-2`, `-3` … angehängt). `frontmatter` bekommt den endgültigen Ordner, damit die Notiz auf Dateien darin verweisen kann.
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
  let name = baseName;
  let n = 1;
  while (await deps.store.exists(joinVaultPath(root, name))) name = `${baseName}-${++n}`;
  const folder = joinVaultPath(root, name);
  await deps.store.mkdir(folder);
  onFolder?.(folder);
  const notePath = joinVaultPath(folder, `${name}.md`);
  const note = await deps.createNote(notePath, frontmatter(folder), body);
  return { folder, notePath, note, root };
}
