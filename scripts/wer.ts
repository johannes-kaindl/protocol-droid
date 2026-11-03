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

/** Perzentil nach dem Verfahren des nächsten Rangs: der kleinste Wert, unter dem mindestens `p` Prozent der Werte liegen (Messvertrag Live-Text: 90. Perzentil). */
export function perzentil(werte: readonly number[], p: number): number | null {
  if (werte.length === 0) return null;
  const s = [...werte].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))] ?? null;
}
