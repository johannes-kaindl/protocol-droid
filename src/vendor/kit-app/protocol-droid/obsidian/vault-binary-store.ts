// vendored from obsidian-kit@0.152.0, src/apps/protocol-droid/obsidian/vault-binary-store.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { normalizePath, type DataAdapter } from "obsidian";
import type { BinaryStore } from "../../../code-kit/chunk-journal";

/** `BinaryStore` des Journals über Obsidians `DataAdapter`. Der Punkt-Ordner `.recording-parts` ist für die Vault-API unsichtbar und
 *  läuft deshalb nur über den Adapter (Smoke Task 11 belegt das am echten Obsidian). Pfade gehen durch `normalizePath`;
 *  `""` ist die Vault-Wurzel. */
export class VaultBinaryStore implements BinaryStore {
  constructor(private readonly adapter: DataAdapter) {}

  exists(path: string): Promise<boolean> {
    return this.adapter.exists(normalizePath(path));
  }

  mkdir(path: string): Promise<void> {
    return this.adapter.mkdir(normalizePath(path));
  }

  writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    return this.adapter.writeBinary(normalizePath(path), data);
  }

  readBinary(path: string): Promise<ArrayBuffer> {
    return this.adapter.readBinary(normalizePath(path));
  }

  /** Ein Ordner, der (noch) nicht existiert, ist leer: `findUnfinished` fragt vor der ersten Aufnahme nach dem Zielordner. */
  async list(dir: string): Promise<{ files: string[]; folders: string[] }> {
    const path = normalizePath(dir);
    if (!(await this.adapter.exists(path))) return { files: [], folders: [] };
    const { files, folders } = await this.adapter.list(path);
    return { files, folders };
  }

  remove(path: string): Promise<void> {
    return this.adapter.remove(normalizePath(path));
  }

  rmdir(path: string, recursive: boolean): Promise<void> {
    return this.adapter.rmdir(normalizePath(path), recursive);
  }
}
