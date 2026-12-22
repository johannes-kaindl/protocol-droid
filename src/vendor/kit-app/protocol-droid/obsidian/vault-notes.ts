// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/obsidian/vault-notes.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { vaultDirname } from "../../../kit/vault-path";
import { noteName } from "../../../code-kit/rel-path";
import { normalizePath, type App } from "obsidian";
import { createNote } from "../../../kit-obsidian/create-note";
import { safeFileName } from "../../../kit-obsidian/safe-file-name";
import { patchFrontmatter, type FmLiteral } from "../../../kit/frontmatter-patch";
import { rawToFmValue, type FmValue } from "../../../kit/frontmatter";
import type { NoteRef } from "./recording-session";

/** Ein Wert für `patchFrontmatter`: `null` als Literal (`FmValue` kennt kein `null`), der Rest über `rawToFmValue` des Kits
 *  (Text, Zahl, Wahrheitswert, Liste aus Text; ein Objekt oder eine Liste mit Objekt ist `null` und wird verweigert). */
function toPatchValue(key: string, v: unknown): FmValue | FmLiteral {
  if (v === null) return { literal: "null" };
  const value = rawToFmValue(v);
  if (value === null) throw new Error(`frontmatter: unsupported value for "${key}"`);
  return value;
}

export function toPatchSet(patch: Record<string, unknown>): Record<string, FmValue | FmLiteral> {
  const out: Record<string, FmValue | FmLiteral> = {};
  for (const [k, v] of Object.entries(patch)) out[k] = toPatchValue(k, v);
  return out;
}

/** Kennung für das Protokoll des filename-sanitizer. */
const CALLER = "protocol-droid";

/** Notiz anlegen und ändern über die Vault-API. Anlegen (Kit `createNote`): erst der Körper, dann das Frontmatter über Obsidians eigenen Schreiber
 *  (`processFrontMatter` kennt auch leere Tabellen wie `speakers: {}`, die der Kit-Serializer nicht schreibt). Ändern: `Vault.process`
 *  mit dem Kit-`patchFrontmatter` (Listen als YAML-Blocklisten, der Rest der Notiz bleibt byte-gleich). */
export function vaultNotes(app: App): {
  createNote(path: string, frontmatter: Record<string, unknown>, body: string): Promise<NoteRef>;
  /** Ordnername nach derselben Richtlinie wie der Notizname: Ordner und Notiz einer Besprechung heißen gleich (die Wiederherstellung sucht `<Ordner>/<Ordnername>.md`). */
  safeFolderName(name: string): string;
  removeNote(note: NoteRef): Promise<void>;
  updateFrontmatter(path: string, patch: Record<string, unknown>): Promise<void>;
} {
  return {
    async createNote(path, frontmatter, body) {
      // Kit-Baustein „Notiz anlegen“: Name nach der Dateinamen-Richtlinie (filename-sanitizer, sonst Kit), Elternordner, ein belegter Name wird ` 2`.
      const p = normalizePath(path);
      const r = await createNote(app, { folder: vaultDirname(p), name: noteName(p), content: body, caller: CALLER });
      if (!r.ok) throw new Error(`note could not be created: ${path} (${r.message})`);
      const file = r.file;
      await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        Object.assign(fm, frontmatter);
      });
      // Der Verweis hängt an der Datei: `file.path` folgt einer Umbenennung durch den Nutzer.
      return { path: () => file.path };
    },
    safeFolderName(name) {
      return safeFileName(app, name, { caller: CALLER, kind: "folder" }).name;
    },
    async removeNote(note) {
      const file = app.vault.getFileByPath(normalizePath(note.path()));
      if (file !== null) await app.fileManager.trashFile(file);
    },
    async updateFrontmatter(path, patch) {
      const file = app.vault.getFileByPath(normalizePath(path));
      if (file === null) throw new Error(`note not found: ${path}`);
      const set = toPatchSet(patch);
      await app.vault.process(file, (text) => {
        const r = patchFrontmatter(text, { set, listStyle: "block", create: true });
        if (!r.ok) throw new Error(`frontmatter: ${r.reason}${r.key !== undefined ? ` (${r.key})` : ""}`);
        return r.content;
      });
    },
  };
}
