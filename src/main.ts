import { Plugin, getLanguage } from "obsidian";
import { pickLang, setLang } from "./vendor/code-kit/i18n";

function rawLanguage(): string | null {
  try { return getLanguage(); } catch { return null; }
}

/** Gerüst: lädt und entlädt, sonst nichts. Aufnahme-Sitzung und Ansicht folgen mit Task 9 und 11. */
export default class ProtocolDroidPlugin extends Plugin {
  onload(): void {
    setLang(pickLang(rawLanguage()));
  }

  onunload(): void {
    // Noch nichts zu räumen; ab der Aufnahme stoppt hier der Rekorder und schreibt das Manifest.
  }
}
