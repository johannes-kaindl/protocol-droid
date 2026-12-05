// vendored from code-kit@0.106.0, src/ts/pure/asset-bytes.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Download sizes of a list of model assets: what all of them weigh, and what the files not yet present still cost.
 *
 *  New in code-kit (Welle 38, divergence run 2026-11-25), shaped by three carriers that each summed their own manifest:
 *  audio-interface `src/core/engine-manifest.ts:139` and `:145` (`totalBytes(engine)`, `missingBytes(engine, have)`, present
 *  by FILE NAME: the runtime two voices share counts once), local-image-generator `src/core/model-manifest.ts:233` and `:242`
 *  (`totalBytes(files)`, `missingBytes(files, cachedKeys)`, present by KEY: since the VAE encoder became mandatory an old
 *  install lacks one file of 68 MB, not 2.6 GB), and `web/asset-store.ts:37` in this kit (`totalBytes(set)`, used by
 *  protocol-droid `src/core/model-sets.ts:12`).
 *
 *  The two carriers decide "present" differently and both have a reason (a shared file across sets versus a key inside one
 *  set), so presence is a predicate the caller passes, not an assumption about a manifest: any list of `{ bytes }` works.
 *  `missingBytes` sums over the REQUESTED list, never over what the cache holds (the cache may carry files of other sets;
 *  local-image-generator's rule).
 *
 *  Validity (CORE-DATA-01): a `bytes` that is not a finite number at or above zero throws a `RangeError` naming the index,
 *  instead of turning the size shown before a download into `NaN` or a too small number. A file listed twice counts twice
 *  (the list is the caller's; `web/asset-store` downloads it twice as well).
 *  Not here: formatting (`pure/format-bytes`), what is in the cache (`web/asset-store` `cachedFiles`), progress during a
 *  download (`AssetProgress`). Pure: no I/O. */

/** The one field the sums read. */
export interface SizedAsset {
  bytes: number;
}

function checkedBytes(f: SizedAsset, i: number): number {
  const n = f.bytes;
  // Number.isFinite is false for a non-number too (a "5" from a hand-edited manifest).
  if (!Number.isFinite(n) || n < 0) {
    throw new RangeError(`asset-bytes: entry ${i} has no valid byte size (${String(n)})`);
  }
  return n;
}

/** The summed `bytes` of `files` (the size shown before a download). */
export function sumBytes(files: readonly SizedAsset[]): number {
  let n = 0;
  files.forEach((f, i) => {
    n += checkedBytes(f, i);
  });
  return n;
}

/** The summed `bytes` of the files in `files` for which `isPresent` is false: what a download still costs. Every entry is
 *  checked, also the present ones, so a broken manifest is found before the first download. */
export function missingBytes<F extends SizedAsset>(files: readonly F[], isPresent: (file: F) => boolean): number {
  let n = 0;
  files.forEach((f, i) => {
    const bytes = checkedBytes(f, i);
    if (!isPresent(f)) n += bytes;
  });
  return n;
}
