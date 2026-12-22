// vendored from obsidian-kit@0.160.0, src/apps/protocol-droid/core/import-limit.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { DecodeLimit } from "../../../code-kit/decode-limit";

/** Grenze für den Import, bevor irgendetwas dekodiert wird (Task „Import dekodiert ohne Längengrenze“, P6 W6). Die Prüfung selbst ist code-kit `pure/decode-limit`; hier stehen nur die Grenzen. Das Probedekodieren (`decodeToMono`, Web Audio) braucht rund 55 MB je Minute
 *  Stereo-Audio, unabhängig von der Dateigröße (Welle 34, Mac, Obsidian 1.15.1, RSS-Summe der Instanz minus Ruhewert: 30 min 1608 MB, 90 min 4896 MB, 180 min 10029 MB; AAC 128 kbit/s, 44,1 kHz).
 *  Die frühere Rechnung (16 kHz, 128 + 64 KB/s, rund 13 MB je Minute) lag um das Vierfache darunter: Web Audio dekodiert zuerst in der Rate der Datei, die Kopien der Datei und der Mono-Puffer kommen dazu.
 *  Rein, ohne `obsidian`-Import. */
export type ImportLimit = DecodeLimit;

/** Basis 1000 wie `formatBytes` (code-kit): die Grenze heißt in der Meldung so, wie sie gerechnet wird. */
const MB = 1_000_000;
/** Am Mac: 120 Minuten sind rund 6,7 GB Spitze (gemessen 55 MB je Minute); die 180 Minuten von früher kosteten 10 GB, mehr als ein Mac mit 16 GB trägt. 120 min sind zugleich die Grenze, bis zu der Stufe 1 mit 90 min gemessen
 *  und hochgerechnet ist (`MAX_STAGE1_MIN`). Die Speicherspitze ist am Mac gemessen (M5 mit 64 GB, einzelne Spitze je Länge, n=1), die Grenze selbst ist eine Wahl, keine gemessene Abbruchstelle. */
export const DESKTOP_IMPORT_LIMIT: ImportLimit = { maxMin: 120, maxBytes: 500 * MB, maxBytesNoDuration: 120 * MB };
/** Am iPhone: 30 Minuten wären nach den Mac-Werten rund 1,6 GB Spitze. VORLÄUFIG: am Gerät ungemessen (die Jetsam-Grenze der Web-View ist unbekannt); die früheren 90 Minuten hätten hochgerechnet 4,9 GB gebraucht
 *  und wären vermutlich vom System beendet worden. Messung am Gerät: Cockpit-Task. */
export const MOBILE_IMPORT_LIMIT: ImportLimit = { maxMin: 30, maxBytes: 250 * MB, maxBytesNoDuration: 30 * MB };
