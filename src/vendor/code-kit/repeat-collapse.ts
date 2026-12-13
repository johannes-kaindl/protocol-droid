// vendored from code-kit@0.124.0, src/ts/pure/repeat-collapse.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-12), shaped by its first consumer protocol-droid (live text): Whisper can fall into a loop and print the same few
// words dozens of times ("Die Welt ist nicht so kreativ." x20 in one 24 s phrase, 218 words). Searched first: `repeat-guard` counts events per key in
// a time window, `diff` aligns two texts; nothing looks at repetition inside one text.

export interface CollapseOptions {
  /** Longest repeating unit in words. Default 12. */
  maxUnitWords?: number;
  /** Repetitions needed to count as a loop for units of at most two words (natural speech says "ja ja ja"). Default 5. */
  minRepeatsShort?: number;
  /** Repetitions needed for units of three or more words. Default 3. */
  minRepeatsLong?: number;
}

export interface CollapseResult {
  text: string;
  /** `true` when at least one run was folded. */
  collapsed: boolean;
}

const norm = (w: string): string => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Folds every run of the same word sequence that repeats back to back (compared case- and punctuation-insensitively) into one occurrence, keeping the
 *  first occurrence's spelling. Units of one or two words need `minRepeatsShort` repetitions, longer units `minRepeatsLong`; the shortest unit that
 *  qualifies at a position wins. Words are joined by single spaces (a text with other whitespace changes only when something was folded). */
export function collapseRepeatedRuns(text: string, opts: CollapseOptions = {}): CollapseResult {
  const maxN = Math.max(1, opts.maxUnitWords ?? 12);
  const minShort = Math.max(2, opts.minRepeatsShort ?? 5);
  const minLong = Math.max(2, opts.minRepeatsLong ?? 3);
  const words = text.split(/\s+/).filter((w) => w !== "");
  const keys = words.map(norm);
  const out: string[] = [];
  let collapsed = false;
  let i = 0;
  while (i < words.length) {
    let folded = false;
    for (let n = 1; n <= maxN && i + n <= words.length; n++) {
      if (keys.slice(i, i + n).every((k) => k === "")) break; // pure punctuation: nothing to compare
      let reps = 1;
      while (i + (reps + 1) * n <= words.length && keys.slice(i + reps * n, i + (reps + 1) * n).every((k, j) => k === keys[i + j])) reps++;
      if (reps >= (n <= 2 ? minShort : minLong)) {
        out.push(...words.slice(i, i + n));
        i += reps * n;
        collapsed = true;
        folded = true;
        break;
      }
    }
    if (!folded) out.push(words[i] ?? "");
    if (!folded) i++;
  }
  return collapsed ? { text: out.join(" "), collapsed } : { text, collapsed };
}
