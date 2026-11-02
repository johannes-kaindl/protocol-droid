import { getLang } from "../vendor/code-kit/i18n";

/**
 * Alle Nutzertexte (UI-STANDARD §10). EN ist kanonisch, DE vollständig; die Schlüsselmengen
 * und Platzhalter prüft tests/strings.test.ts. Platzhalter sind benannt: {n}, {reason}, …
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

type Vars = Record<string, string | number>;

function fill(raw: string, vars: Vars): string {
  return raw.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

function lookup(key: string): string {
  const dict: Record<string, string> = STRINGS[getLang()];
  return dict[key] ?? (STRINGS.en as Record<string, string>)[key] ?? key;
}

/** Übersetzt `key` in der Sprache des Kits; benannte Platzhalter `{name}` kommen aus `vars`. */
export function t(key: StringKey, vars: Vars = {}): string {
  return fill(lookup(key), vars);
}
