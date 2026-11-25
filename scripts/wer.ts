/** Wortfehlerrate für die Messung der Spracherkennung (Plan 2, Aufgabe 9). Nur im Treiber; kein Teil des Plugins.
 *  Normalisierung: klein, Satzzeichen weg (Buchstaben, Ziffern und Umlaute bleiben), Wörter an Leerraum getrennt. Fehler = Levenshtein-Abstand der Wortfolgen
 *  (Ersetzen, Einfügen, Löschen je 1), geteilt durch die Zahl der Referenzwörter. */
export function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w !== "");
}

export function wordErrors(ref: readonly string[], hyp: readonly string[]): number {
  let prev = Array.from({ length: hyp.length + 1 }, (_, j) => j);
  for (let i = 1; i <= ref.length; i++) {
    const cur = [i];
    for (let j = 1; j <= hyp.length; j++) {
      const sub = (prev[j - 1] ?? 0) + (ref[i - 1] === hyp[j - 1] ? 0 : 1);
      cur.push(Math.min(sub, (prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1));
    }
    prev = cur;
  }
  return prev[hyp.length] ?? 0;
}

export function wer(reference: string, hypothesis: string): { wer: number; errors: number; refWords: number; hypWords: number } {
  const ref = normalizeWords(reference);
  const hyp = normalizeWords(hypothesis);
  const errors = wordErrors(ref, hyp);
  return { wer: ref.length === 0 ? (hyp.length === 0 ? 0 : 1) : errors / ref.length, errors, refWords: ref.length, hypWords: hyp.length };
}

/** Ein Schritt der Wortausrichtung: `ref`/`hyp` sind Indizes in die Wortfolgen; `eingefuegt` hat kein `ref`, `geloescht` kein `hyp`. */
export type AlignOp =
  | { op: "gleich" | "ersetzt"; ref: number; hyp: number }
  | { op: "eingefuegt"; hyp: number }
  | { op: "geloescht"; ref: number };

/** Obergrenze der Zellen der Ausrichtung (ein Byte je Zelle): rund 15.000 × 15.000 Wörter. Eine Stunde Gespräch hat rund 9.000. */
export const ALIGN_MAX_CELLS = 225_000_000;

/** Levenshtein-Ausrichtung zweier Wortfolgen mit Rückverfolgung, gleiche Kosten wie {@link wordErrors} (Ersetzen, Einfügen, Löschen je 1).
 *  Bei Gleichstand gewinnt die Diagonale (Treffer oder Ersetzen), dann Löschen, dann Einfügen. Die Zahl der Nicht-`gleich`-Schritte ist gleich `wordErrors(ref, hyp)`. */
export function alignWords(ref: readonly string[], hyp: readonly string[]): AlignOp[] {
  const n = ref.length;
  const m = hyp.length;
  const cells = (n + 1) * (m + 1);
  if (cells > ALIGN_MAX_CELLS) throw new Error(`alignWords: ${n} × ${m} Wörter überschreiten ${ALIGN_MAX_CELLS} Zellen; Text in Abschnitte teilen.`);
  // Richtung je Zelle: 0 Diagonale, 1 Löschen (aus der Zeile darüber), 2 Einfügen (aus der Zelle links).
  const dir = new Uint8Array(cells);
  let prev = new Uint32Array(m + 1);
  let cur = new Uint32Array(m + 1);
  for (let j = 0; j <= m; j++) { prev[j] = j; dir[j] = 2; }
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    dir[i * (m + 1)] = 1;
    for (let j = 1; j <= m; j++) {
      const diag = (prev[j - 1] ?? 0) + (ref[i - 1] === hyp[j - 1] ? 0 : 1);
      const del = (prev[j] ?? 0) + 1;
      const ins = (cur[j - 1] ?? 0) + 1;
      let best = diag; let d = 0;
      if (del < best) { best = del; d = 1; }
      if (ins < best) { best = ins; d = 2; }
      cur[j] = best;
      dir[i * (m + 1) + j] = d;
    }
    [prev, cur] = [cur, prev];
  }
  const ops: AlignOp[] = [];
  let i = n; let j = m;
  while (i > 0 || j > 0) {
    const d = i === 0 ? 2 : j === 0 ? 1 : dir[i * (m + 1) + j];
    if (d === 0) { i--; j--; ops.push({ op: ref[i] === hyp[j] ? "gleich" : "ersetzt", ref: i, hyp: j }); }
    else if (d === 1) { i--; ops.push({ op: "geloescht", ref: i }); }
    else { j--; ops.push({ op: "eingefuegt", hyp: j }); }
  }
  return ops.reverse();
}

/** Perzentil nach dem Verfahren des nächsten Rangs: der kleinste Wert, unter dem mindestens `p` Prozent der Werte liegen (Messvertrag Live-Text: 90. Perzentil). */
export function perzentil(werte: readonly number[], p: number): number | null {
  if (werte.length === 0) return null;
  const s = [...werte].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))] ?? null;
}
