import { defineStrings, t as kitT } from "../vendor/code-kit/i18n";

/**
 * Alle Nutzertexte (UI-STANDARD §10). EN ist kanonisch, DE vollständig; die Schlüsselmengen
 * und Platzhalter prüft tests/strings.test.ts. Die Übersetzung macht das vendorte Kit-`i18n`:
 * Platzhalter sind positional ({0}, {1}, …) und kommen als weitere Argumente von `t`.
 */
export const STRINGS = {
  en: {
    "plugin.name": "Protocol Droid",
    "plugin.description": "Records meetings crash-safe and turns them into notes",
  },
  de: {
    "plugin.name": "Protocol Droid",
    "plugin.description": "Nimmt Besprechungen absturzsicher auf und macht Notizen daraus",
  },
} as const;

export type StringKey = keyof typeof STRINGS.en;

// Läuft beim ersten Import dieses Moduls und damit vor jedem `t`.
defineStrings(STRINGS);

/** Typisierter Zugang zum Kit-`t`: der Schlüssel muss in `STRINGS` stehen. */
export function t(key: StringKey, ...args: (string | number)[]): string {
  return kitT(key, ...args);
}
