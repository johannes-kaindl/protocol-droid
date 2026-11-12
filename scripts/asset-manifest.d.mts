export interface ManifestDatei { fileName: string; bytes: number; sha256: string }
export function ladeManifest(wurzel?: string): Promise<{ assetRelease: string; releaseBaseUrl: string; dateien: Map<string, ManifestDatei> }>;
export function pruefeOrdner(ordner: string, dateien: Map<string, ManifestDatei>): Promise<string[]>;
