import { audioDurationHint } from "../vendor/code-kit/audio-duration";
import { MAX_STAGE1_MIN } from "./transcript";

/** Grenze für den Import, bevor irgendetwas dekodiert wird (Task „Import dekodiert ohne Längengrenze“, P6 W6). Das Probedekodieren hält die Datei als Kopie, den dekodierten
 *  Puffer in der Zahl der Quellkanäle bei 16 kHz (rund 128 KB je Sekunde Stereo, dazu der Mono-Puffer mit 64 KB/s): 3 Stunden Stereo kommen so auf rund 1,4 GB plus 0,7 GB.
 *  Rein, ohne `obsidian`-Import. */
export interface ImportLimit {
  /** Längste Dauer in Minuten, wenn der Container sie ohne Dekodieren verrät (WAV, MP4/M4A mit Dauer). */
  maxMin: number;
  /** Größte Datei in Bytes. Gilt immer, und allein, wenn der Container die Dauer nicht nennt (mp3, ogg, webm, fragmentiertes MP4): 320 kbit/s sind 40 KB/s. */
  maxBytes: number;
}

const MB = 1024 * 1024;
/** Am Mac: das Doppelte der Stufe-1-Grenze (wie die Vorprüfung der Stufe 1, die erst beim Doppelten abweist, weil die Wanduhr Pausen enthält); 500 MB sind bei 320 kbit/s rund 3,5 Stunden.
 *  VORLÄUFIG: die Speicherspitze von `decodeToMono` ist am Mac noch nicht gemessen (Cockpit-Task). */
export const DESKTOP_IMPORT_LIMIT: ImportLimit = { maxMin: 2 * MAX_STAGE1_MIN, maxBytes: 500 * MB };
/** Am iPhone: Stufe 1 gibt es dort nicht, der Import legt nur die Besprechung an; die Grenze der Stufe 1 ist die längste gemessene Aufnahme (90 min). VORLÄUFIG: am Gerät ungemessen. */
export const MOBILE_IMPORT_LIMIT: ImportLimit = { maxMin: MAX_STAGE1_MIN, maxBytes: 250 * MB };

export type LimitVerdict = { error: "too-large" | "too-long"; detail: string } | null;

/** Nur nach der Größe (vor dem Lesen der Datei, wenn `stat` oder `File.size` sie schon kennt). */
export function sizeVerdict(byteLength: number, limit: ImportLimit): LimitVerdict {
  if (byteLength <= limit.maxBytes) return null;
  return { error: "too-large", detail: `${Math.round(byteLength / MB)} MB > ${Math.round(limit.maxBytes / MB)} MB` };
}

/** Größe und, soweit der Container sie nennt, Dauer. `null` heißt: darf dekodiert werden. */
export function importVerdict(bytes: ArrayBuffer, limit: ImportLimit): LimitVerdict {
  const bySize = sizeVerdict(bytes.byteLength, limit);
  if (bySize !== null) return bySize;
  const sec = audioDurationHint(bytes);
  if (sec !== null && sec / 60 > limit.maxMin) return { error: "too-long", detail: `${Math.round(sec / 60)} min > ${limit.maxMin} min` };
  return null;
}
