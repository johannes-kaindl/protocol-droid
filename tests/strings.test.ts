import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../src/vendor/code-kit/i18n";
import { STRINGS, t } from "../src/i18n/strings";

const placeholders = (s: string): string[] => (s.match(/\{\d+\}/g) ?? []).sort();

describe("strings", () => {
  afterEach(() => setLang("en"));

  it("EN und DE haben dieselben Schlüssel", () => {
    expect(Object.keys(STRINGS.de).sort()).toEqual(Object.keys(STRINGS.en).sort());
  });

  it("kein Wert ist leer", () => {
    for (const lang of ["en", "de"] as const) {
      for (const [key, value] of Object.entries(STRINGS[lang])) {
        expect(value.trim(), `${lang}: ${key}`).not.toBe("");
      }
    }
  });

  it("positionale Platzhalter stimmen zwischen EN und DE überein", () => {
    for (const [key, en] of Object.entries(STRINGS.en)) {
      expect(placeholders(STRINGS.de[key as keyof typeof STRINGS.de]), key).toEqual(placeholders(en));
    }
  });

  it("t folgt der gesetzten Sprache und fällt auf den Schlüssel zurück", () => {
    setLang("de");
    expect(t("plugin.description")).toBe(STRINGS.de["plugin.description"]);
    setLang("en");
    expect(t("plugin.description")).toBe(STRINGS.en["plugin.description"]);
    expect(t("gibt.es.nicht" as never)).toBe("gibt.es.nicht");
  });
});
