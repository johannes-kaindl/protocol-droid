import { describe, expect, it } from "vitest";
import { normalizeWords, perzentil, wer } from "../../scripts/wer";

describe("wer", () => {
  it("gleicher Text nach Normalisierung hat Fehlerrate 0 (Groß-/Kleinschreibung, Satzzeichen, Umlaute)", () => {
    expect(wer("Guten Morgen, meine Damen und Herren!", "guten morgen meine damen und herren").wer).toBe(0);
    expect(normalizeWords("Größe: ÄÖÜ, ß.")).toEqual(["größe", "äöü", "ß"]);
  });

  it("zählt Ersetzen, Einfügen und Löschen je als einen Fehler", () => {
    expect(wer("a b c d", "a x c d").errors).toBe(1); // ersetzt
    expect(wer("a b c d", "a b c d e").errors).toBe(1); // eingefügt
    expect(wer("a b c d", "a b d").errors).toBe(1); // gelöscht
    expect(wer("a b c d", "a b c d").wer).toBe(0);
    expect(wer("a b c d", "x y z w").wer).toBe(1);
  });

  it("Randfälle: leere Referenz, leere Hypothese", () => {
    expect(wer("", "")).toMatchObject({ wer: 0, errors: 0 });
    expect(wer("", "etwas").wer).toBe(1);
    expect(wer("a b", "")).toMatchObject({ wer: 1, errors: 2 });
  });

  it("Kontrollprobe: die Rate kann über 1 hinausgehen, wenn die Hypothese länger ist", () => {
    expect(wer("a", "x y z").wer).toBe(3);
  });
});

describe("perzentil (Messvertrag Live-Text: 90. Perzentil)", () => {
  const eins2zehn = [10, 3, 7, 1, 9, 2, 8, 4, 6, 5];

  it("nächster Rang: bei zehn Werten ist das 90. Perzentil der neunte, nicht der größte", () => {
    expect(perzentil(eins2zehn, 90)).toBe(9);
    expect(perzentil(eins2zehn, 100)).toBe(10);
    expect(perzentil(eins2zehn, 50)).toBe(5);
  });

  it("bei 20 Phrasen fallen die zwei langsamsten aus der Wertung; die dritte entscheidet", () => {
    const eins = (n: number): number[] => Array.from({ length: n }, () => 1.0);
    expect(perzentil([...eins(19), 9.0], 90)).toBe(1.0);
    expect(perzentil([...eins(18), 9.0, 9.0], 90)).toBe(1.0);
    expect(perzentil([...eins(17), 9.0, 9.0, 9.0], 90)).toBe(9.0);
  });

  it("leere Liste und ein Wert", () => {
    expect(perzentil([], 90)).toBeNull();
    expect(perzentil([4.2], 90)).toBe(4.2);
  });
});
