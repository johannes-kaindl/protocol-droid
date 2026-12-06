// vendored from code-kit@0.115.0, src/ts/pure/elapsed.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-03), shaped by protocol-droid (the recording panel shows the elapsed time of a meeting).

/** Elapsed time for a display: "04:07", from one hour on "1:02:03". Whole seconds (fractions are cut off, not rounded);
 *  negative, NaN and infinite values give "00:00". */
export function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "00:00";
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const two = (n: number): string => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${two(m)}:${two(sec)}`;
}
