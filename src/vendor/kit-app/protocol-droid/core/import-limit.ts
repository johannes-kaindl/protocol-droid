// vendored from obsidian-kit@0.127.0, src/apps/protocol-droid/core/import-limit.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { audioDurationHint } from "../../../code-kit/audio-duration";
import { formatBytes, type FormatBytesOptions } from "../../../code-kit/format-bytes";

/** Grenze für den Import, bevor irgendetwas dekodiert wird (Task „Import dekodiert ohne Längengrenze“, P6 W6). Das Probedekodieren (`decodeToMono`, Web Audio) braucht rund 55 MB je Minute
 *  Stereo-Audio, unabhängig von der Dateigröße (Welle 34, Mac, Obsidian 1.15.1, RSS-Summe der Instanz minus Ruhewert: 30 min 1608 MB, 90 min 4896 MB, 180 min 10029 MB; AAC 128 kbit/s, 44,1 kHz).
 *  Die frühere Rechnung (16 kHz, 128 + 64 KB/s, rund 13 MB je Minute) lag um das Vierfache darunter: Web Audio dekodiert zuerst in der Rate der Datei, die Kopien der Datei und der Mono-Puffer kommen dazu.
 *  Rein, ohne `obsidian`-Import. */
export interface ImportLimit {
  /** Längste Dauer in Minuten, wenn der Container sie ohne Dekodieren verrät (WAV, MP4/M4A mit Dauer). */
  maxMin: number;
  /** Größte Datei in Bytes. Gilt immer, vor dem Lesen. */
  maxBytes: number;
  /** Größte Datei in Bytes, wenn der Container die Dauer nicht nennt (mp3, ogg, webm, fragmentiertes MP4): dort zählt die Größe als Stellvertreter der Dauer, angesetzt bei 128 kbit/s (rund 1 MB je Minute). */
  maxBytesNoDuration: number;
}

/** Basis 1000 wie `formatBytes` (code-kit): die Grenze heißt in der Meldung so, wie sie gerechnet wird. */
const MB = 1_000_000;
/** Am Mac: 120 Minuten sind rund 6,7 GB Spitze (gemessen 55 MB je Minute); die 180 Minuten von früher kosteten 10 GB, mehr als ein Mac mit 16 GB trägt. 120 min sind zugleich die Grenze, bis zu der Stufe 1 mit 90 min gemessen
 *  und hochgerechnet ist (`MAX_STAGE1_MIN`). Die Speicherspitze ist am Mac gemessen (M5 mit 64 GB, einzelne Spitze je Länge, n=1), die Grenze selbst ist eine Wahl, keine gemessene Abbruchstelle. */
export const DESKTOP_IMPORT_LIMIT: ImportLimit = { maxMin: 120, maxBytes: 500 * MB, maxBytesNoDuration: 120 * MB };
/** Am iPhone: 30 Minuten wären nach den Mac-Werten rund 1,6 GB Spitze. VORLÄUFIG: am Gerät ungemessen (die Jetsam-Grenze der Web-View ist unbekannt); die früheren 90 Minuten hätten hochgerechnet 4,9 GB gebraucht
 *  und wären vermutlich vom System beendet worden. Messung am Gerät: Cockpit-Task. */
export const MOBILE_IMPORT_LIMIT: ImportLimit = { maxMin: 30, maxBytes: 250 * MB, maxBytesNoDuration: 30 * MB };

/** `durationUnknown`: der Container nennt keine Dauer, die Größe stand für sie (der Text dazu kommt aus der Oberfläche, nicht von hier). */
export type LimitVerdict = { error: "too-large" | "too-long"; detail: string; durationUnknown?: true } | null;

/** Nur nach der Größe (vor dem Lesen der Datei, wenn `stat` oder `File.size` sie schon kennt). */
export function sizeVerdict(byteLength: number, limit: ImportLimit, fmt: FormatBytesOptions = {}): LimitVerdict {
  if (byteLength <= limit.maxBytes) return null;
  return { error: "too-large", detail: `${formatBytes(byteLength, fmt)} > ${formatBytes(limit.maxBytes, fmt)}` };
}

/** Größe und, soweit der Container sie nennt, Dauer. Nennt er keine, begrenzt `maxBytesNoDuration` die Größe stellvertretend. `null` heißt: darf dekodiert werden. */
export function importVerdict(bytes: ArrayBuffer, limit: ImportLimit, fmt: FormatBytesOptions = {}): LimitVerdict {
  const bySize = sizeVerdict(bytes.byteLength, limit, fmt);
  if (bySize !== null) return bySize;
  const sec = audioDurationHint(bytes);
  if (sec === null) {
    if (bytes.byteLength > limit.maxBytesNoDuration) return { error: "too-large", detail: `${formatBytes(bytes.byteLength, fmt)} > ${formatBytes(limit.maxBytesNoDuration, fmt)}`, durationUnknown: true };
    return null;
  }
  if (sec / 60 > limit.maxMin) return { error: "too-long", detail: `${Math.round(sec / 60)} min > ${limit.maxMin} min` };
  return null;
}
