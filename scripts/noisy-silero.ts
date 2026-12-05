/**
 * Qualitätsanzeige mit dem Silero-Urteil, ohne Obsidian (Node, onnxruntime-node): schickt eine Korpusdatei (16 kHz mono) in 100-ms-Frames durch den echten `VadStream`
 * und `updateQuality`, wie die Sitzung es tut, und zählt, wie viel der Sprechzeit `noisy` gemeldet wird. Arme: Haltezeit `noisyOnMs`, Verspätung des Urteils gegen das Audio.
 * Task „Qualitätsmessung — noisy auf C20 mit Silero-Urteil nachprüfen“; Befund und Zahlen: `docs/internal/decisions.md`.
 *
 * Aufruf (aus dem Plugin-Ordner; Korpus unter ~/.cache/protocol-droid-corpus/v1, Modell unter ~/.cache/protocol-droid-assets):
 *   npx esbuild scripts/noisy-silero.ts --bundle --platform=node --format=cjs --external:onnxruntime-node --external:@huggingface/transformers --outfile=/tmp/noisy-silero.cjs \
 *     && NODE_PATH=$PWD/node_modules node /tmp/noisy-silero.cjs C20
 * Grenze: das Urteil kommt hier zu jedem Frame frisch und ohne Worker; in der Aufnahme läuft es dem Audio hinterher (Arme „verspätet“ ersetzen das nur grob).
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as ort from "onnxruntime-node";
import { VadStream } from "../src/vendor/kit-app/protocol-droid/worker/vad";
import { DEFAULT_QUALITY_THRESHOLDS, createQualityState, frameStats, qualitySnapshot, updateQuality, type QualityThresholds } from "../src/vendor/code-kit/audio-quality";

const FRAME_MS = 100;
const RATE = 16000;
const FRAME = (RATE * FRAME_MS) / 1000;

function readWav(path: string): Float32Array {
  const b = readFileSync(path);
  let p = 12, fmt: { ch: number; rate: number; bits: number } | null = null;
  while (p + 8 <= b.length) {
    const id = b.toString("ascii", p, p + 4), size = b.readUInt32LE(p + 4);
    if (id === "fmt ") fmt = { ch: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === "data") {
      if (fmt === null || fmt.bits !== 16 || fmt.ch !== 1 || fmt.rate !== RATE) throw new Error(`unerwartetes Format ${JSON.stringify(fmt)}`);
      const n = size / 2, out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(p + 8 + i * 2) / 32768;
      return out;
    }
    p += 8 + size + (size % 2);
  }
  throw new Error("kein data-Chunk");
}

async function main(): Promise<void> {
  const [name] = process.argv.slice(2);
  const pcm = readWav(join(homedir(), ".cache/protocol-droid-corpus/v1", `${name}.wav`));
  const session = await ort.InferenceSession.create(join(homedir(), ".cache/protocol-droid-assets/models/onnx-community/silero-vad/onnx/model.onnx"));
  const toOrt = (t: any): ort.Tensor => (t instanceof ort.Tensor ? t : t.ort_tensor ?? new ort.Tensor(t.type, t.data, t.dims));
  const model = async (i: { input: unknown; state: unknown; sr: unknown }) => {
    const out = await session.run({ input: toOrt(i.input), state: toOrt(i.state), sr: toOrt(i.sr) });
    return { output: { data: out["output"]!.data as Float32Array }, stateN: out["stateN"]! };
  };
  const stream = new VadStream(model as never);
  // Ein Urteil je 100-ms-Frame, wie die Sitzung es bekommt (frisch, VAD_FRESH_MS 300 > FRAME_MS)
  const frames: { samples: Float32Array; speech: boolean }[] = [];
  let inSpeech = false;
  for (let i = 0; i + FRAME <= pcm.length; i += FRAME) {
    const s = pcm.slice(i, i + FRAME);
    const probs = await stream.push(s);
    if (probs.length > 0) inSpeech = stream.judge(probs);
    frames.push({ samples: s, speech: inSpeech });
  }
  const speechShare = frames.filter((f) => f.speech).length / frames.length;

  const run = (over: Partial<QualityThresholds>, lag = 0): { noisyShare: number; snrMedian: number | null; speakingFrames: number; noisyFrames: number } => {
    const t = { ...DEFAULT_QUALITY_THRESHOLDS, ...over };
    let st = createQualityState(), speaking = 0, noisy = 0;
    const snr: number[] = [];
    for (let k = 0; k < frames.length; k++) {
      const f = frames[k]!;
      const stats = frameStats(f.samples);
      stats.speech = frames[Math.max(0, k - lag)]!.speech;
      st = updateQuality(st, stats, FRAME_MS, t);
      const q = qualitySnapshot(st);
      if (q.speaking) { speaking++; if (q.active.includes("noisy")) noisy++; if (typeof q.snrDb === "number") snr.push(q.snrDb); }
    }
    snr.sort((a, b) => a - b);
    return { noisyShare: speaking > 0 ? noisy / speaking : 0, snrMedian: snr[Math.floor(snr.length / 2)] ?? null, speakingFrames: speaking, noisyFrames: noisy };
  };
  const arms: Record<string, Partial<QualityThresholds>> = {
    "Vorgabe (noisyOnMs 1000, 12 dB)": {},
    "noisyOnMs 2000": { noisyOnMs: 2000 },
    "noisyOnMs 3000": { noisyOnMs: 3000 },
    "noisyOnMs 5000": { noisyOnMs: 5000 },
  };
  const lagArms = [1, 2, 3, 4, 5, 10];
  console.log(`## ${name}: ${frames.length} Frames à ${FRAME_MS} ms, Silero-Sprachanteil ${(speechShare * 100).toFixed(1)} %`);
  for (const [label, over] of Object.entries(arms)) {
    const r = run(over);
    console.log(`  ${label.padEnd(34)} noisy ${(r.noisyShare * 100).toFixed(1).padStart(5)} % der Sprechzeit (${r.noisyFrames}/${r.speakingFrames} Frames) · SNR-Median ${r.snrMedian?.toFixed(1) ?? "–"} dB`);
  }
  for (const on of [1000, 2000, 3000, 5000]) {
    const r = run({ noisyOnMs: on }, 3);
    console.log(`  Urteil 300 ms verspätet, noisyOnMs ${on}`.padEnd(46) + ` noisy ${(r.noisyShare * 100).toFixed(1).padStart(5)} %`);
  }
  for (const lag of lagArms) {
    const r = run({}, lag);
    console.log(`  Urteil ${lag * FRAME_MS} ms verspätet`.padEnd(36) + ` noisy ${(r.noisyShare * 100).toFixed(1).padStart(5)} % der Sprechzeit (${r.noisyFrames}/${r.speakingFrames} Frames) · SNR-Median ${r.snrMedian?.toFixed(1) ?? "–"} dB`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });