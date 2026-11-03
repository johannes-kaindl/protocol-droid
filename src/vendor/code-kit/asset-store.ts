// vendored from code-kit@0.47.0, src/ts/web/asset-store.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Lifted into code-kit (2026-11-03) from audio-interface/src/obsidian/asset-store.ts (Stand Tag 0.7.4), which in turn
// took the pattern from local-image-generator/src/obsidian/model-store.ts. Second consumer: protocol-droid (Plan 2).
// Differences from the original, all deliberate:
//  - no `obsidian` import: transport (`fetchFn`), digest, URL building and cache are injected; the plugin wraps
//    `requestUrl` into a `Response` itself (see `FetchLike` in cache-download.ts);
//  - the cache key is content-addressed (`contentKey`: namespace + SHA-256 + file name), so a plugin update that
//    changes the release URL or version does not make unchanged models look missing; `keyFor` overrides it for a
//    consumer that must keep an older key scheme (audio-interface keeps its version-based keys);
//  - sets of files (`AssetSet`) replace the engine descriptors; the set id is the only identity.
// Asset storage over the Cache API: lives in the Electron profile OUTSIDE the vault (never synced), survives
// restarts, per-file granularity on retry. Integrity is checked against SHA-256 digests the caller embeds.
import { streamIntoCache, type CacheLike, type CancellableTimer, type FetchLike } from "./cache-download";

export interface AssetFile {
  /** Stable key inside a set, e.g. "worker", "model". */
  key: string;
  fileName: string;
  bytes: number;
  /** Hex SHA-256 of the file. */
  sha256: string;
  license: string;
}

export interface AssetSet {
  id: string;
  assets: readonly AssetFile[];
}

export type AssetStatus = "missing" | "partial" | "complete";

export interface AssetProgress {
  fileIndex: number;
  totalFiles: number;
  fileName: string;
  receivedBytes: number;
  overallReceived: number;
  overallTotal: number;
}

export type VerifyResult = { ok: true } | { ok: false; fileName: string; expected: string; actual: string };

export interface AssetStoreDeps {
  openCache(): Promise<CacheLike>;
  fetchFn: FetchLike;
  /** Hex SHA-256. */
  digest(buf: ArrayBuffer): Promise<string>;
  /** Where the file is fetched from. */
  urlFor(file: AssetFile): string;
  /** Cache key; default `contentKey(namespace, file)`. */
  keyFor?(file: AssetFile): string;
  namespace: string;
  stallMs?: number;
  timer?: CancellableTimer;
}

/** Cache API needs an http(s) URL as key; `.invalid` can never be a real host. The SHA-256 binds the key to the bytes. */
export function contentKey(namespace: string, file: AssetFile): string {
  return `https://${namespace}.invalid/${file.sha256}/${file.fileName}`;
}

/** Hex SHA-256 through `crypto.subtle` (async, native; the sync JS variant in `sha256` blocks the main thread). */
export async function subtleSha256Hex(buf: ArrayBuffer, subtle: Pick<SubtleCrypto, "digest">): Promise<string> {
  const h = await subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}

function abortError(): Error {
  return new DOMException("aborted", "AbortError");
}

export class AssetStore {
  constructor(private readonly deps: AssetStoreDeps) {}

  private keyFor(file: AssetFile): string {
    return this.deps.keyFor ? this.deps.keyFor(file) : contentKey(this.deps.namespace, file);
  }

  private fileFor(set: AssetSet, key: string): AssetFile {
    const f = set.assets.find((a) => a.key === key);
    if (!f) throw new Error(`unknown asset key: ${key}`);
    return f;
  }

  private async cachedFiles(set: AssetSet): Promise<AssetFile[]> {
    const cache = await this.deps.openCache();
    const out: AssetFile[] = [];
    for (const f of set.assets) if (await cache.match(this.keyFor(f))) out.push(f);
    return out;
  }

  /** File names of these sets that are in the cache; a file shared by several sets appears once. */
  async cachedFileNames(sets: readonly AssetSet[]): Promise<Set<string>> {
    const cache = await this.deps.openCache();
    const out = new Set<string>();
    for (const s of sets) {
      for (const f of s.assets) {
        if (out.has(f.fileName)) continue;
        if (await cache.match(this.keyFor(f))) out.add(f.fileName);
      }
    }
    return out;
  }

  async status(set: AssetSet): Promise<AssetStatus> {
    const n = (await this.cachedFiles(set)).length;
    if (n === 0) return "missing";
    return n === set.assets.length ? "complete" : "partial";
  }

  /** Fetches only missing files. On abort the finished files stay, the unfinished one is discarded. */
  async download(set: AssetSet, onProgress: (p: AssetProgress) => void, signal: AbortSignal): Promise<void> {
    const cache = await this.deps.openCache();
    const have = new Set((await this.cachedFiles(set)).map((f) => f.key));
    const todo = set.assets.filter((f) => !have.has(f.key));
    const overallTotal = todo.reduce((n, f) => n + f.bytes, 0);
    let overallReceived = 0;
    for (let i = 0; i < todo.length; i++) {
      const file = todo[i];
      if (!file) continue;
      const overallBefore = overallReceived;
      const r = await streamIntoCache({
        cache,
        fetchFn: (u, init) => this.deps.fetchFn(u, init),
        url: this.deps.urlFor(file),
        key: this.keyFor(file),
        signal,
        label: file.fileName,
        expectedBytes: file.bytes,
        ...(this.deps.stallMs !== undefined ? { stallMs: this.deps.stallMs } : {}),
        ...(this.deps.timer ? { timer: this.deps.timer } : {}),
        abortError,
        onProgress: (received) => {
          overallReceived = overallBefore + received;
          onProgress({ fileIndex: i + 1, totalFiles: todo.length, fileName: file.fileName, receivedBytes: received, overallReceived, overallTotal });
        },
      });
      overallReceived = overallBefore + r.received;
    }
  }

  /** Re-hashes every file. A missing file is reported like a wrong one (`actual: ""`), it does not throw. */
  async verify(set: AssetSet): Promise<VerifyResult> {
    const cache = await this.deps.openCache();
    for (const f of set.assets) {
      const res = await cache.match(this.keyFor(f));
      if (!res) return { ok: false, fileName: f.fileName, expected: f.sha256, actual: "" };
      const actual = await this.deps.digest(await res.arrayBuffer());
      if (actual !== f.sha256) return { ok: false, fileName: f.fileName, expected: f.sha256, actual };
    }
    return { ok: true };
  }

  private async matchOrThrow(set: AssetSet, key: string): Promise<Response> {
    const cache = await this.deps.openCache();
    const res = await cache.match(this.keyFor(this.fileFor(set, key)));
    if (!res) throw new Error(`asset not downloaded: ${key}`);
    return res;
  }

  async getBuffer(set: AssetSet, key: string): Promise<ArrayBuffer> {
    return (await this.matchOrThrow(set, key)).arrayBuffer();
  }

  async getText(set: AssetSet, key: string): Promise<string> {
    return (await this.matchOrThrow(set, key)).text();
  }

  /** Removes the files of this set. `keepAlive` names the other sets: a file that a still complete set needs stays,
   *  otherwise removing one set would pull the runtime from under the other. */
  async remove(set: AssetSet, keepAlive: readonly AssetSet[] = []): Promise<void> {
    const cache = await this.deps.openCache();
    const keep = new Set<string>();
    for (const other of keepAlive) {
      if (other.id === set.id) continue;
      if ((await this.status(other)) === "complete") for (const a of other.assets) keep.add(this.keyFor(a));
    }
    for (const f of set.assets) {
      const k = this.keyFor(f);
      if (!keep.has(k)) await cache.delete(k);
    }
  }
}
