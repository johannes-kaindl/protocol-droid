import { TFile, normalizePath, type App } from "obsidian";
import { patchFrontmatter, type FmLiteral } from "../vendor/kit/frontmatter-patch";
import { rawToFmValue, type FmValue } from "../vendor/kit/frontmatter";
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

/** Notiz anlegen und ändern über die Vault-API. Anlegen: erst der Körper, dann das Frontmatter über Obsidians eigenen Schreiber
 *  (`processFrontMatter` kennt auch leere Tabellen wie `speakers: {}`, die der Kit-Serializer nicht schreibt). Ändern: `Vault.process`
 *  mit dem Kit-`patchFrontmatter` (Listen als YAML-Blocklisten, der Rest der Notiz bleibt byte-gleich). */
export function vaultNotes(app: App): {
  createNote(path: string, frontmatter: Record<string, unknown>, body: string): Promise<NoteRef>;
  removeNote(note: NoteRef): Promise<void>;
  updateFrontmatter(path: string, patch: Record<string, unknown>): Promise<void>;
} {
  return {
    async createNote(path, frontmatter, body) {
      const file = await app.vault.create(normalizePath(path), body);
      if (!(file as TFile | null)) throw new Error(`note could not be created: ${path}`);
      await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        Object.assign(fm, frontmatter);
      });
      // Der Verweis hängt an der Datei: `file.path` folgt einer Umbenennung durch den Nutzer.
      return { path: () => file.path };
    },
    async removeNote(note) {
      const file = app.vault.getAbstractFileByPath(normalizePath(note.path()));
      if (file instanceof TFile) await app.fileManager.trashFile(file);
    },
    async updateFrontmatter(path, patch) {
      const file = app.vault.getAbstractFileByPath(normalizePath(path));
      if (!(file instanceof TFile)) throw new Error(`note not found: ${path}`);
      const set = toPatchSet(patch);
      await app.vault.process(file, (text) => {
        const r = patchFrontmatter(text, { set, listStyle: "block", create: true });
        if (!r.ok) throw new Error(`frontmatter: ${r.reason}${r.key !== undefined ? ` (${r.key})` : ""}`);
        return r.content;
      });
    },
  };
}
