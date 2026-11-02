/**
 * Erzeugt `fixtures/smoke/signal.wav`: das künstliche Mikrofon des GUI-Smokes (Chromium `--use-file-for-fake-audio-capture`).
 * 3 s Bursts (zwei Töne, mit Silbentakt moduliert wie Sprache, rund −20 dBFS RMS), dann 6 s digitale Stille, dann 3 s Bursts.
 * Keine echten Stimmen (Spec §13). Chromium spielt die Datei in Schleife.
 *
 *   node scripts/make-fixture.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RATE = 48000; // Rate des Aufnahmegeräts; ob Chromium andere Raten der Datei anpasst, ist ungemessen
const TARGET_RMS = 0.1; // −20 dBFS

function burst(seconds: number): Float64Array {
  const n = Math.round(seconds * RATE);
  const out = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const syllable = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t); // 4 Hz Silbentakt, nie ganz still
    const v = syllable * (Math.sin(2 * Math.PI * 180 * t) + 0.5 * Math.sin(2 * Math.PI * 540 * t));
    out[i] = v;
    sum += v * v;
  }
  const gain = TARGET_RMS / Math.sqrt(sum / n);
  for (let i = 0; i < n; i++) out[i] = (out[i] ?? 0) * gain;
  return out;
}

const parts = [burst(3), new Float64Array(6 * RATE), burst(3)];
const total = parts.reduce((a, p) => a + p.length, 0);
const pcm = Buffer.alloc(total * 2);
let off = 0;
for (const p of parts) for (const v of p) { pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), off); off += 2; }

const header = Buffer.alloc(44);
header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVE", 8);
header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
header.writeUInt32LE(RATE, 24); header.writeUInt32LE(RATE * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
header.write("data", 36); header.writeUInt32LE(pcm.length, 40);

const dir = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/smoke");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "signal.wav"), Buffer.concat([header, pcm]));
console.log(`fixtures/smoke/signal.wav: ${total / RATE} s, ${pcm.length + 44} Bytes`);
