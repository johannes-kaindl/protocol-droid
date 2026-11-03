import { describe, expect, it } from "vitest";
import { normalizeWords, wer } from "../../scripts/wer";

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
