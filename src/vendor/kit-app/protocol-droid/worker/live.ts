// vendored from obsidian-kit@0.161.1, src/apps/protocol-droid/worker/live.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Live-Strom im Worker (Plan 2, Aufgaben 10 und 11): Sprachurteil je gefüttertem Block (Antwort `live-speech`) und, mit Live-Modell, Phrasenschnitt auf der
// Silero-Wahrscheinlichkeit mit je einer Spracherkennung pro Phrase (Antwort `live-text`). Alle Zeiten kommen aus der Audio-Uhr des Workers (gefütterte Samples / 16000),
// nie aus einer Wanduhr. Die Spracherkennung läuft neben dem Füttern, nicht darin: sonst stünde der Sprachstrom (und mit ihm die Qualitätsanzeige) während jeder Phrase still.
// Modell und Erkennung sind eingesetzt (`VadLike`, `AsrLike`), damit die Ablaufsteuerung ohne Modelle testbar bleibt.
import { DEFAULT_CUTTER, LIVE_SAMPLE_RATE, LIVE_STEP, LIVE_FRAME_SEC, PhraseCutter, SampleBuffer, type Phrase, type PhraseCutterOptions } from "../core/live-phrases";
import type { WorkerResponse } from "../core/worker-protocol";
import { errorMessage } from "../../../code-kit/error-message";
import { collapseRepeatedRuns } from "../../../code-kit/repeat-collapse";

export interface VadLike {
  push(pcm: Float32Array): Promise<number[]>;
  judge(probs: readonly number[]): boolean;
  /** Gefütterte Samples insgesamt. */
  readonly fed: number;
}

export interface AsrLike {
  /** Lädt das Modell vor der ersten Phrase (dauert Sekunden); scheitert es, fällt der Live-Text aus. */
  warm?(): Promise<void>;
  /** Text einer Phrase (Mono, 16 kHz). */
  run(pcm: Float32Array): Promise<string>;
}

export interface LiveStreamOptions {
  cutter?: Partial<PhraseCutterOptions>;
  /** Wartende Phrasen, bevor die ältesten verworfen werden (Speicher und Rückstand bei zu langsamem Modell). */
  maxQueue?: number;
}

export const DEFAULT_MAX_QUEUE = 6;

interface Job { phrase: Phrase; pcm: Float32Array }

type Post = (m: WorkerResponse) => void;

export class LiveStream {
  private readonly cutter: PhraseCutter;
  private readonly buffer = new SampleBuffer();
  private readonly queue: Job[] = [];
  private readonly maxQueue: number;
  private draining = false;
  private running = false;
  private warmed = false;
  private failed = false;
  private stopped = false;
  private skipped = 0;

  constructor(private readonly vad: VadLike, private readonly asr: AsrLike | null, private readonly post: Post, options: LiveStreamOptions = {}) {
    this.cutter = new PhraseCutter({ ...DEFAULT_CUTTER, ...(options.cutter ?? {}) });
    this.maxQueue = options.maxQueue ?? DEFAULT_MAX_QUEUE;
    // Das Modell lädt schon vor der ersten Phrase.
    if (this.asr !== null) void this.drain();
  }

  /** Audio-Uhr: Sekunden gefütterten Audios. */
  private get clockSec(): number { return this.vad.fed / LIVE_SAMPLE_RATE; }

  private get pending(): boolean {
    return this.cutter.isOpen || this.queue.length > 0 || this.running;
  }

  /** Ein Block; Antworten gehen über `post`. Die Aufrufe laufen der Reihe nach (der Worker serialisiert sie). */
  async feed(pcm: Float32Array): Promise<void> {
    if (this.stopped) return;
    if (this.asr !== null) this.buffer.append(pcm);
    const probs = await this.vad.push(pcm);
    if (probs.length === 0) return;
    const phrases: Phrase[] = [];
    for (const p of probs) phrases.push(...this.cutter.push(p));
    for (const phrase of phrases) this.enqueue(phrase);
    if (this.asr !== null) this.buffer.discardBefore(this.cutter.keepFromFrame() * LIVE_STEP);
    const speech = this.vad.judge(probs);
    this.post(this.asr === null ? { type: "live-speech", audioSec: this.clockSec, speech } : { type: "live-speech", audioSec: this.clockSec, speech, pending: this.pending });
  }

  stop(): void {
    this.stopped = true;
    this.queue.length = 0;
    this.buffer.clear();
  }

  private enqueue(phrase: Phrase): void {
    if (this.asr === null || this.failed) return;
    this.queue.push({ phrase, pcm: this.buffer.slice(phrase.startFrame * LIVE_STEP, phrase.endFrame * LIVE_STEP) });
    while (this.queue.length > this.maxQueue) { this.queue.shift(); this.skipped++; }
    void this.drain();
  }

  private fail(e: unknown): void {
    this.failed = true;
    this.queue.length = 0;
    this.post({ type: "live-error", message: errorMessage(e) });
  }

  private async drain(): Promise<void> {
    const asr = this.asr;
    if (asr === null || this.draining) return;
    this.draining = true;
    try {
      if (!this.warmed) {
        this.warmed = true;
        this.running = true;
        try { await asr.warm?.(); } catch (e) { this.fail(e); } finally { this.running = false; }
      }
      while (!this.stopped && !this.failed) {
        const job = this.queue.shift();
        if (job === undefined) break;
        this.running = true;
        let text = "";
        try {
          // Whisper fällt bei einer Phrase gelegentlich in eine Schleife (L1: ein Satz zwanzigmal, 218 Wörter): auf ein Vorkommen falten.
          text = collapseRepeatedRuns((await asr.run(job.pcm)).trim()).text;
        } catch (e) {
          this.running = false;
          this.fail(e);
          break;
        }
        this.running = false;
        if (this.stopped) break;
        this.post({
          type: "live-text", text, phraseStartSec: job.phrase.startFrame * LIVE_FRAME_SEC, phraseEndSec: job.phrase.endFrame * LIVE_FRAME_SEC,
          readyAudioSec: this.clockSec, pending: this.pending, skipped: this.skipped,
        });
      }
    } finally {
      this.draining = false;
    }
  }
}
