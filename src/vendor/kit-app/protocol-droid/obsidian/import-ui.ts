// vendored from obsidian-kit@0.126.0, src/apps/protocol-droid/obsidian/import-ui.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { Notice, Platform, type App } from "obsidian";
import { pickNote } from "../../../kit-obsidian/pick-note";
import { decodeToMono } from "../../../code-kit/decode-audio";
import { meetingBody } from "../core/meeting";
import { IMPORT_EXTENSIONS, isImportExtension } from "../core/import-plan";
import { DESKTOP_IMPORT_LIMIT, MOBILE_IMPORT_LIMIT, sizeVerdict, type ImportLimit } from "../core/import-limit";
import { decimalSeparator, t } from "../strings";
import { importAudio, type ImportDeps, type ImportResult, type ImportSource } from "./import";
import { createMeetingFolder } from "./meeting-folder";
import type { VaultBinaryStore } from "./vault-binary-store";
import type { vaultNotes } from "./vault-notes";

/** Die Audiodateien des Vaults, die sich importieren lassen (Endung aus `IMPORT_EXTENSIONS`), nach Pfad sortiert. */
export function importableFiles<F extends { extension: string; path: string }>(files: readonly F[]): F[] {
  return files.filter((f) => isImportExtension(f.extension.toLowerCase())).sort((a, b) => a.path.localeCompare(b.path));
}

/** Nutzertext zu einem Importfehler. */
export function importErrorText(r: Extract<ImportResult, { error: string }>): string {
  const key = `import.error.${r.error}` as const;
  return t(key, r.durationUnknown === true ? `${r.detail} ${t("import.durationUnknown")}` : r.detail);
}

/** Öffnet den Dateidialog des Geräts (auch am iPhone). `null`, wenn der Nutzer abbricht. */
export function pickDeviceFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = activeDocument.createEl("input", { attr: { type: "file", accept: IMPORT_EXTENSIONS.map((e) => `.${e}`).join(",") } });
    input.addEventListener("change", () => { resolve(input.files?.[0] ?? null); input.remove(); });
    input.addEventListener("cancel", () => { resolve(null); input.remove(); });
    input.click();
  });
}

/** Die Fäden, die der Import braucht; `main.ts` reicht sie durch. */
export interface ImportEnv {
  app: App;
  store: VaultBinaryStore;
  notes: ReturnType<typeof vaultNotes>;
  rootFolder(): string;
}

/** Die Grenze der Plattform (am iPhone enger). */
function platformLimit(): ImportLimit {
  return Platform.isMobile ? MOBILE_IMPORT_LIMIT : DESKTOP_IMPORT_LIMIT;
}

function importDeps(env: ImportEnv): ImportDeps {
  const { app, store, notes } = env;
  return {
    readBinary: (path) => app.vault.adapter.readBinary(path),
    stat: async (path) => {
      const st = await app.vault.adapter.stat(path);
      return st === null ? null : { mtime: st.mtime, size: st.size };
    },
    limit: platformLimit(),
    decode: (bytes) => decodeToMono(bytes, 16000, (c, n, r) => new OfflineAudioContext(c, n, r)),
    async createMeeting(base, frontmatter) {
      const made = await createMeetingFolder({ store, createNote: (p, fm, body) => notes.createNote(p, fm, body), safeFolderName: (n) => notes.safeFolderName(n) }, env.rootFolder(), base, frontmatter, meetingBody());
      return { folder: made.folder, notePath: made.notePath };
    },
    async discardMeeting(created) {
      await notes.removeNote({ path: () => created.notePath });
      await store.rmdir(created.folder, true);
    },
    writeBinary: (path, data) => store.writeBinary(path, data),
    writeText: (path, text) => {
      const bytes = new TextEncoder().encode(text);
      return store.writeBinary(path, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    },
  };
}

/** Importiert und meldet das Ergebnis; bei Erfolg wird die Notiz geöffnet. */
export async function runImport(env: ImportEnv, src: ImportSource, label: string, open: (notePath: string) => void): Promise<void> {
  const working = new Notice(t("import.working", label), 0);
  let result: ImportResult;
  try {
    result = await importAudio(src, importDeps(env));
  } finally {
    working.hide();
  }
  if ("error" in result) {
    new Notice(importErrorText(result), 10000);
    return;
  }
  new Notice(t("import.done", result.notePath));
  open(result.notePath);
}

/** Audiodatei aus dem Vault wählen (Kit `pickNote`, Abbruch ist `null`) und importieren. */
export async function importFromVault(env: ImportEnv, open: (notePath: string) => void): Promise<void> {
  const file = await pickNote(env.app, { files: () => importableFiles(env.app.vault.getFiles()), strings: { placeholder: t("import.placeholder") } });
  if (file === null) return;
  await runImport(env, { kind: "vault", path: file.path }, file.name, open);
}

export async function importFromDevice(env: ImportEnv, open: (notePath: string) => void): Promise<void> {
  const file = await pickDeviceFile();
  if (file === null) return;
  // Die Größe kennt das Auswahlobjekt, bevor die Datei in den Speicher gelesen wird.
  const tooBig = sizeVerdict(file.size, platformLimit(), { decimalSeparator: decimalSeparator() });
  if (tooBig !== null) {
    new Notice(importErrorText({ ...tooBig, detail: `${file.name}: ${tooBig.detail}` }), 10000);
    return;
  }
  const bytes = await file.arrayBuffer();
  await runImport(env, { kind: "file", name: file.name, modified: new Date(file.lastModified), bytes }, file.name, open);
}
