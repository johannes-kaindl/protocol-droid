// vendored from code-kit@0.131.0, src/ts/web/asset-store.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Lifted into code-kit (2026-11-03) from audio-interface/src/obsidian/asset-store.ts (Stand Tag 0.7.4), which in turn
// took the pattern from local-image-generator/src/obsidian/model-store.ts. Second consumer: protocol-droid (Plan 2).
// Differences from the original, all deliberate:
//  - no `obsidian` import: transport (`fetchFn`), digest, URL building and cache are injected; the plugin wraps
//    `requestUrl` into a `Response` itself (see `FetchLike` in cache-download.ts);
//  - the cache key is content-addressed (`contentKey`: namespace + SHA-256 + file name), so a plugin update that
//    changes the release URL or version does not make unchanged models look missing; `keyFor` overrides it for a
//    consumer that must keep an older key scheme (audio-interface keeps its version-based keys);
//  - sets of files (`AssetSet`) replace the engine descriptors; the set id is the only identity.
// Welle 48 (E17): the four things local-image-generator's own `ModelStore` had on top of this class are options now: the digest
// running with the stream (`createHasher`, constant memory for a file of gigabytes), the status check (`accept`), the migration
// of older cache keys (`legacyKeysFor` + `migrateKeys`, beside `keyFor`) and the phase in the progress. Also its cleaner for a
// cache of an earlier version (`hasLegacyCache`, `deleteLegacyCache`).
// Asset storage over the Cache API: lives in the Electron profile OUTSIDE the vault (never synced), survives
// restarts, per-file granularity on retry. Integrity is checked against SHA-256 digests the caller embeds.
import { abortError } from "./race-abort";
import { sumBytes } from "./asset-bytes";
import { bytesToHex } from "./bytes-hex";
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

/** The download URL of a file below a base URL: `base` without trailing slashes, `/`, `relPath` (a file name, or a path inside the release/bucket).
 *  For `AssetStoreDeps.urlFor`. The same line stood in protocol-droid, audio-interface (with a version segment) and local-image-generator,
 *  two of them stripping trailing slashes and one not. */
export function joinAssetUrl(base: string, relPath: string): string {
  return `${base.replace(/\/+$/, "")}/${relPath}`;
}

/** The summed `bytes` of a set (for the download size shown before the download). {@link sumBytes} of `pure/asset-bytes`: an entry without a valid size
 *  (negative, `NaN`, a string from a hand-edited manifest) throws a `RangeError` naming the entry instead of turning the sum into `NaN`. */
export function totalBytes(set: AssetSet): number {
  return sumBytes(set.assets);
}

export type AssetStatus = "missing" | "partial" | "complete";

export interface AssetProgress {
  fileIndex: number;
  totalFiles: number;
  fileName: string;
  receivedBytes: number;
  overallReceived: number;
  overallTotal: number;
  /** `verifying` follows the last byte of a file, before its digest is compared. */
  phase: "downloading" | "verifying";
}

/** A digest fed chunk by chunk, e.g. `new Sha256()` of `pure/sha256`. */
export interface StreamingHasher {
  update(chunk: Uint8Array): void;
  digestHex(): string;
}

export type VerifyResult = { ok: true } | { ok: false; fileName: string; expected: string; actual: string };

export interface AssetStoreDeps {
  openCache(): Promise<CacheLike>;
  fetchFn: FetchLike;
  /** Hex SHA-256 of a whole buffer. Needed unless `createHasher` is given. */
  digest?(buf: ArrayBuffer): Promise<string>;
  /** A fresh SHA-256 per file. With it a download is hashed while it streams and `verify` reads the cache entry chunk by chunk, so
   *  no file is ever held whole in memory. What is checked then are the bytes received; the stored entry is not read back. */
  createHasher?(): StreamingHasher;
  /** Which response is a success. Default `res.ok`; `(r) => r.status === 200` refuses a partial `206` before anything is stored. */
  accept?(res: Response): boolean;
  /** Older cache keys of a file, newest first, for {@link AssetStore.migrateKeys}. Each key MUST bind the digest of the file (hold
   *  `file.sha256`, as {@link contentKey} does): the migration does not read the bytes, so a key by name or version alone would move
   *  the bytes of another model under the key of this one. */
  legacyKeysFor?(file: AssetFile): readonly string[];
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
  return bytesToHex(new Uint8Array(h));
}

/** A stored or fetched file does not match its digest. Carries the file name and both digests (shortened in the message). */
export class AssetIntegrityError extends Error {
  constructor(
    readonly fileName: string,
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`checksum mismatch: ${fileName} (expected ${expected.slice(0, 12)}…, got ${actual.slice(0, 12)}…)`);
    this.name = "AssetIntegrityError";
  }
}

/** The message for a failed {@link AssetStore.verify}, to show or store. `verify` reports a file that is not there as `actual: ""`;
 *  that is no checksum mismatch (the message would end in "got …" with nothing in front of the ellipsis) but "asset not downloaded".
 *  A file that is there and wrong gets the message of {@link AssetIntegrityError}. Lifted from audio-interface
 *  `src/obsidian/asset-store.ts:30` (Welle 41). */
export function verifyFailureMessage(verdict: Extract<VerifyResult, { ok: false }>): string {
  if (verdict.actual === "") return notDownloaded(verdict.fileName);
  return new AssetIntegrityError(verdict.fileName, verdict.expected, verdict.actual).message;
}

const notDownloaded = (what: string): string => `asset not downloaded: ${what}`;

export class AssetStore {
  /** One running download per cache key: two callers fetching the same file share one transfer (P1 review W1). */
  private readonly inflight = new Map<string, Promise<void>>();

  constructor(private readonly deps: AssetStoreDeps) {
    if (typeof deps.digest !== "function" && typeof deps.createHasher !== "function") throw new Error("AssetStore: needs digest or createHasher");
  }

  private async digestOf(buf: ArrayBuffer): Promise<string> {
    if (typeof this.deps.digest === "function") return this.deps.digest(buf);
    const hasher = this.deps.createHasher?.();
    hasher?.update(new Uint8Array(buf));
    return hasher?.digestHex() ?? "";
  }

  /** The digest of a cache entry: chunk by chunk with `createHasher`, else over the whole buffer. */
  private async digestEntry(res: Response): Promise<string> {
    const hasher = this.deps.createHasher?.();
    if (!hasher || !res.body) return this.digestOf(await res.arrayBuffer());
    const reader = res.body.getReader();
    for (;;) {
      const next = await reader.read();
      if (next.done) return hasher.digestHex();
      hasher.update(next.value);
    }
  }

  /** Keys of the files of this set that are in the cache. */
  async cachedKeys(set: AssetSet): Promise<string[]> {
    return (await this.cachedFiles(set)).map((f) => f.key);
  }

  /** Moves entries stored under an older key to the current one, cache to cache, without any request. Call it once at start-up,
   *  before `status`. An entry already under the current key is left alone; an old entry goes only after the new one is written,
   *  and never when its key is the current key of a file of this set. Returns how many files were moved. Nothing is hashed here: the
   *  legacy keys have to bind the digest (see `legacyKeysFor`); where they do not, call `verify` afterwards. */
  async migrateKeys(set: AssetSet): Promise<number> {
    if (typeof this.deps.legacyKeysFor !== "function") return 0;
    const cache = await this.deps.openCache();
    const current = new Set(set.assets.map((f) => this.keyFor(f)));
    let moved = 0;
    for (const file of set.assets) {
      const key = this.keyFor(file);
      if (await cache.match(key)) continue;
      for (const old of this.deps.legacyKeysFor(file)) {
        if (current.has(old)) continue;
        const res = await cache.match(old);
        if (!res) continue;
        await cache.put(key, res);
        await cache.delete(old);
        moved++;
        break;
      }
    }
    return moved;
  }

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

  /** Fetches only missing files. On abort the finished files stay, the unfinished one is discarded. Every fetched file is hashed
   *  after it was stored; a file that does not match its digest is removed again (no entry survives that `verify` would reject). */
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
      const k = this.keyFor(file);
      for (;;) {
        const running = this.inflight.get(k);
        if (running) {
          // Someone else is already fetching this file: wait for that transfer instead of starting a second one.
          try {
            await running;
          } catch (e) {
            // The other caller was aborted (not us): take over; any other failure is ours as well.
            if (e instanceof DOMException && e.name === "AbortError" && !signal.aborted) continue;
            throw e;
          }
          if (signal.aborted) throw abortError();
          overallReceived = overallBefore + file.bytes;
          onProgress({ fileIndex: i + 1, totalFiles: todo.length, fileName: file.fileName, receivedBytes: file.bytes, overallReceived, overallTotal, phase: "downloading" });
          break;
        }
        // The claim on this key is registered synchronously (no await before `inflight.set`), so two callers cannot both start.
        // A download that finished this file while we were busy with an earlier one leaves nothing to fetch.
        const transfer = (async (): Promise<void> => {
          if (await cache.match(k)) return;
          await this.fetchOne(cache, file, signal, (received, phase) => {
            overallReceived = overallBefore + received;
            onProgress({ fileIndex: i + 1, totalFiles: todo.length, fileName: file.fileName, receivedBytes: received, overallReceived, overallTotal, phase });
          });
        })();
        this.inflight.set(k, transfer);
        try {
          await transfer;
        } finally {
          this.inflight.delete(k);
        }
        overallReceived = overallBefore + file.bytes;
        break;
      }
    }
  }

  private async fetchOne(cache: CacheLike, file: AssetFile, signal: AbortSignal, report: (received: number, phase: AssetProgress["phase"]) => void): Promise<void> {
    const k = this.keyFor(file);
    const hasher = this.deps.createHasher?.();
    const { received } = await streamIntoCache({
      cache,
      fetchFn: (u, init) => this.deps.fetchFn(u, init),
      url: this.deps.urlFor(file),
      key: k,
      signal,
      label: file.fileName,
      expectedBytes: file.bytes,
      ...(this.deps.stallMs !== undefined ? { stallMs: this.deps.stallMs } : {}),
      ...(this.deps.timer ? { timer: this.deps.timer } : {}),
      abortError,
      onProgress: (n) => report(n, "downloading"),
      ...(typeof this.deps.accept === "function" ? { accept: (r: Response) => this.deps.accept?.(r) ?? r.ok } : {}),
      ...(hasher ? { onChunk: (c: Uint8Array) => hasher.update(c) } : {}),
    }).catch((e: unknown) => {
      // A transport that fails with its own error after an abort is still an abort (a waiting caller takes over on that).
      throw signal.aborted ? abortError() : e;
    });
    let actual = "";
    try {
      report(received, "verifying");
      if (hasher) actual = hasher.digestHex();
      else {
        const stored = await cache.match(k);
        actual = stored ? await this.digestOf(await stored.arrayBuffer()) : "";
      }
    } catch (e) {
      // Nothing that was not checked stays in the cache.
      await cache.delete(k).catch(() => false);
      throw e;
    }
    if (actual !== file.sha256) {
      await cache.delete(k).catch(() => false);
      throw new AssetIntegrityError(file.fileName, file.sha256, actual);
    }
  }

  /** Re-hashes every file. A missing file is reported like a wrong one (`actual: ""`), it does not throw. */
  async verify(set: AssetSet): Promise<VerifyResult> {
    const cache = await this.deps.openCache();
    for (const f of set.assets) {
      const res = await cache.match(this.keyFor(f));
      if (!res) return { ok: false, fileName: f.fileName, expected: f.sha256, actual: "" };
      const actual = await this.digestEntry(res);
      if (actual !== f.sha256) return { ok: false, fileName: f.fileName, expected: f.sha256, actual };
    }
    return { ok: true };
  }

  private async matchOrThrow(set: AssetSet, key: string): Promise<Response> {
    const cache = await this.deps.openCache();
    const res = await cache.match(this.keyFor(this.fileFor(set, key)));
    if (!res) throw new Error(notDownloaded(key));
    return res;
  }

  async getBuffer(set: AssetSet, key: string): Promise<ArrayBuffer> {
    return (await this.matchOrThrow(set, key)).arrayBuffer();
  }

  async getText(set: AssetSet, key: string): Promise<string> {
    return (await this.matchOrThrow(set, key)).text();
  }

  /** Reads one file, hashes exactly the bytes it returns and compares them with the manifest digest. The caller uses THESE
   *  bytes (not a second read of the cache), so what was checked is what is used. Throws `AssetIntegrityError` on mismatch. */
  async getVerified(set: AssetSet, key: string): Promise<ArrayBuffer> {
    const file = this.fileFor(set, key);
    const buf = await (await this.matchOrThrow(set, key)).arrayBuffer();
    const actual = await this.digestOf(buf);
    if (actual !== file.sha256) throw new AssetIntegrityError(file.fileName, file.sha256, actual);
    return buf;
  }

  /** Removes one file of a set (a file that failed its check, so the next download fetches it again). */
  async discard(set: AssetSet, key: string): Promise<void> {
    const cache = await this.deps.openCache();
    await cache.delete(this.keyFor(this.fileFor(set, key)));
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

/** The part of `caches` that the cleaner of an earlier version's cache uses. */
export interface CacheStorageLike {
  has(name: string): Promise<boolean>;
  open(name: string): Promise<{ keys(): Promise<readonly unknown[]> }>;
  delete(name: string): Promise<boolean>;
}

/** Are there still entries in the cache `name` that an earlier version filled? An empty cache (the name exists, no byte in it, as
 *  after an aborted delete) is removed quietly and counts as none. Never throws. */
export async function hasLegacyCache(storage: CacheStorageLike, name: string): Promise<boolean> {
  try {
    if (!(await storage.has(name))) return false;
    if ((await (await storage.open(name)).keys()).length > 0) return true;
    await storage.delete(name);
    return false;
  } catch {
    return false;
  }
}

/** Removes that cache. Best effort: never throws. */
export async function deleteLegacyCache(storage: CacheStorageLike, name: string): Promise<void> {
  try {
    await storage.delete(name);
  } catch {
    // the Cache API may be missing
  }
}
