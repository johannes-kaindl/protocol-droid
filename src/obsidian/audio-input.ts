// Audio für die Verarbeitung lesen (Plan 2, Aufgabe 4): Dateien einer Besprechung der Reihe nach dekodieren (Mono, 16 kHz) und auf einer
// gemeinsamen Zeitachse aneinanderhängen. Die Achse trägt je Datei den Versatz; Unterbrechungen der Aufnahme liegen zwischen den Dateien
// (Segment 2 beginnt bei der Dauer von Segment 1), die Wanduhr-Lücken kennt `aufnahme.json`.
import { decodeToMono, type OfflineContextLike } from "../vendor/code-kit/decode-audio";

export interface AxisSegment { file: string; offsetSec: number; durationSec: number }
export interface MeetingAudio { pcm: Float32Array; sampleRate: 16000; segments: AxisSegment[] }

export interface AudioInputDeps {
  readBinary(path: string): Promise<ArrayBuffer>;
  createContext(channels: number, length: number, sampleRate: number): OfflineContextLike;
}

/** Eine Datei ließ sich nicht lesen oder dekodieren; trägt den Pfad, damit die Meldung die Datei nennt. */
export class AudioDecodeError extends Error {
  constructor(readonly file: string, reason: string) {
    super(`${file}: ${reason}`);
    this.name = "AudioDecodeError";
  }
}

const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function readMeetingAudio(files: readonly string[], deps: AudioInputDeps): Promise<MeetingAudio> {
  const pieces: Float32Array[] = [];
  const segments: AxisSegment[] = [];
  let offset = 0;
  for (const file of files) {
    let bytes: ArrayBuffer;
    try {
      bytes = await deps.readBinary(file);
    } catch (e) {
      throw new AudioDecodeError(file, `cannot read (${reasonOf(e)})`);
    }
    let decoded;
    try {
      decoded = await decodeToMono(bytes, 16000, (c, n, r) => deps.createContext(c, n, r));
    } catch (e) {
      throw new AudioDecodeError(file, `cannot decode (${reasonOf(e)})`);
    }
    const durationSec = decoded.samples.length / 16000;
    segments.push({ file, offsetSec: offset / 16000, durationSec });
    pieces.push(decoded.samples);
    offset += decoded.samples.length;
  }
  const pcm = new Float32Array(offset);
  let pos = 0;
  for (const p of pieces) {
    pcm.set(p, pos);
    pos += p.length;
  }
  return { pcm, sampleRate: 16000, segments };
}
