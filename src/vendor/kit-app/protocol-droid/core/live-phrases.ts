// vendored from obsidian-kit@0.127.0, src/apps/protocol-droid/core/live-phrases.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Phrasenschnitt für den Live-Text (Plan 2, Aufgabe 11): eine Zustandsmaschine über die Silero-Wahrscheinlichkeiten (eine je 512-Samples-Schritt bei 16 kHz) und ein
// Puffer, aus dem die Samples einer Phrase geschnitten werden. Rein: kein Worker, kein Modell, kein `obsidian`; der Worker (`src/worker/live.ts`) setzt beides zusammen.
// Festlegungen aus dem Plan: Einschalten bei ≥ 0,5, Ausschalten unter 0,35, Phrasenende nach 700 ms Stille, längste Phrase 25 s mit Schnitt an der Stelle der niedrigsten
// Wahrscheinlichkeit in den letzten 2 s. Alle Zeiten sind Zeiten der Audio-Uhr (Frames des Stroms), nie Wanduhr.

export const LIVE_SAMPLE_RATE = 16000;
/** Samples je Schritt des Silero-Stroms (`VAD_STEP` im Worker). */
export const LIVE_STEP = 512;
export const LIVE_FRAME_SEC = LIVE_STEP / LIVE_SAMPLE_RATE;

export interface PhraseCutterOptions {
  /** Wahrscheinlichkeit, ab der eine Phrase beginnt. */
  on: number;
  /** Unter diesem Wert zählt ein Schritt als Stille. */
  off: number;
  /** So lange Stille beendet die Phrase. */
  endSilenceSec: number;
  /** Längste Phrase; danach wird geschnitten. */
  maxPhraseSec: number;
  /** Der Schnitt liegt an der Stelle mit der niedrigsten Wahrscheinlichkeit in diesen letzten Sekunden. */
  cutWindowSec: number;
  /** Schritte, die vor dem ersten und nach dem letzten Sprachschritt mitgenommen werden (Wortanfang und -ende). */
  padFrames: number;
  /** Phrasen mit weniger Sprachschritten entfallen (Klicken, Husten): Whisper erfindet dazu Sätze. */
  minSpeechFrames: number;
}

export const DEFAULT_CUTTER: PhraseCutterOptions = {
  on: 0.5, off: 0.35, endSilenceSec: 0.7, maxPhraseSec: 25, cutWindowSec: 2, padFrames: 6, minSpeechFrames: 8,
};

/** Eine Phrase als Bereich von Schritten, Ende ausgenommen. */
export interface Phrase { startFrame: number; endFrame: number }

export class PhraseCutter {
  private readonly o: PhraseCutterOptions;
  private readonly silenceFrames: number;
  private readonly maxFrames: number;
  private readonly windowFrames: number;
  /** Nächster Schritt. */
  private frame = 0;
  private active = false;
  private start = 0;
  /** Letzter Schritt mit Sprache (Wahrscheinlichkeit ≥ `off`), solange eine Phrase offen ist. */
  private lastSpeech = 0;
  private speechFrames = 0;
  /** Ende der letzten Phrase: die nächste beginnt nie davor (kein Audio doppelt). */
  private lastEnd = 0;
  /** Wahrscheinlichkeiten der offenen Phrase ab Schritt `probsBase`. */
  private probs: number[] = [];
  private probsBase = 0;

  constructor(options: Partial<PhraseCutterOptions> = {}) {
    this.o = { ...DEFAULT_CUTTER, ...options };
    // Gleitkomma-Toleranz: 0,7 s / 0,032 s sind 21,875 Schritte, also 22 (nie weniger als verlangt).
    this.silenceFrames = Math.ceil(this.o.endSilenceSec / LIVE_FRAME_SEC - 1e-9);
    this.maxFrames = Math.ceil(this.o.maxPhraseSec / LIVE_FRAME_SEC - 1e-9);
    this.windowFrames = Math.max(1, Math.round(this.o.cutWindowSec / LIVE_FRAME_SEC));
  }

  /** Läuft gerade eine Phrase (Sprache oder Stille unter der Endschwelle)? */
  get isOpen(): boolean { return this.active; }

  /** Anzahl der bisher gesehenen Schritte. */
  get frames(): number { return this.frame; }

  /** Ab diesem Schritt braucht der Puffer noch Audio: der Anfang der offenen Phrase, sonst der Vorlauf für die nächste. */
  keepFromFrame(): number {
    return this.active ? this.start : Math.max(this.lastEnd, this.frame - this.o.padFrames);
  }

  /** Eine Wahrscheinlichkeit; liefert die Phrasen, die damit abgeschlossen wurden (meist keine, selten eine). */
  push(p: number): Phrase[] {
    const i = this.frame++;
    if (!this.active) {
      if (p >= this.o.on) {
        this.active = true;
        this.start = Math.max(this.lastEnd, i - this.o.padFrames);
        this.lastSpeech = i;
        this.speechFrames = 1;
        this.probs = [p];
        this.probsBase = i;
      }
      return [];
    }
    this.probs.push(p);
    if (p >= this.o.off) { this.lastSpeech = i; this.speechFrames++; }
    const out: Phrase[] = [];
    if (i - this.lastSpeech >= this.silenceFrames) {
      const end = Math.min(this.lastSpeech + 1 + this.o.padFrames, i + 1);
      if (this.speechFrames >= this.o.minSpeechFrames) out.push({ startFrame: this.start, endFrame: end });
      this.active = false;
      this.lastEnd = end;
      this.probs = [];
      return out;
    }
    if (i + 1 - this.start >= this.maxFrames) {
      const cut = this.lowestIn(Math.max(this.probsBase, i + 1 - this.windowFrames), i);
      out.push({ startFrame: this.start, endFrame: cut });
      this.start = cut;
      this.lastEnd = cut;
      this.speechFrames = i + 1 - cut;
      this.probs = this.probs.slice(cut - this.probsBase);
      this.probsBase = cut;
    }
    return out;
  }

  /** Schritt mit der niedrigsten Wahrscheinlichkeit in [from, to]; bei Gleichstand der spätere (kürzere Wartezeit). */
  private lowestIn(from: number, to: number): number {
    let best = to;
    let bestP = Number.POSITIVE_INFINITY;
    for (let f = from; f <= to; f++) {
      const p = this.probs[f - this.probsBase] ?? 1;
      if (p <= bestP) { bestP = p; best = f; }
    }
    // Ein Schnitt am ersten Schritt der Phrase ergäbe eine leere Phrase.
    return Math.max(best, this.start + 1);
  }
}

/** Audio der letzten Sekunden als absolut indizierte Samples ab Beginn des Stroms; verworfen wird, was keine Phrase mehr braucht. */
export class SampleBuffer {
  private chunks: Float32Array[] = [];
  /** Absoluter Index des ersten Samples im Puffer. */
  private base = 0;
  private length = 0;

  /** Alles seit Beginn des Stroms Angehängte, in Samples (Audio-Uhr × 16000). */
  get end(): number { return this.base + this.length; }

  /** Der Block wird kopiert: die Aufrufstelle darf ihn weiterverwenden. */
  append(pcm: Float32Array): void {
    this.chunks.push(pcm.slice());
    this.length += pcm.length;
  }

  /** Samples [from, to); was schon verworfen oder noch nicht da ist, entfällt. */
  slice(from: number, to: number): Float32Array {
    const a = Math.max(from, this.base);
    const b = Math.min(to, this.end);
    if (b <= a) return new Float32Array(0);
    const out = new Float32Array(b - a);
    let pos = this.base;
    for (const c of this.chunks) {
      const cEnd = pos + c.length;
      if (cEnd > a && pos < b) {
        const s = Math.max(a, pos);
        const e = Math.min(b, cEnd);
        out.set(c.subarray(s - pos, e - pos), s - a);
      }
      pos = cEnd;
      if (pos >= b) break;
    }
    return out;
  }

  discardBefore(sample: number): void {
    let drop = Math.min(sample, this.end) - this.base;
    while (drop > 0 && this.chunks.length > 0) {
      const c = this.chunks[0];
      if (c === undefined || c.length > drop) break;
      this.chunks.shift();
      this.base += c.length;
      this.length -= c.length;
      drop -= c.length;
    }
  }

  clear(): void {
    this.base = this.end;
    this.chunks = [];
    this.length = 0;
  }
}
