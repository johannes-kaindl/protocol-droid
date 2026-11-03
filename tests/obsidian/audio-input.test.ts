import { describe, expect, it } from "vitest";
import { AudioDecodeError, readMeetingAudio } from "../../src/obsidian/audio-input";
import type { OfflineContextLike } from "../../src/vendor/code-kit/decode-audio";

/** Der Fake „dekodiert“ die Bytes: jedes Byte ist ein Sample, 16 kHz. */
function ctxFor(bytesToSamples: (b: ArrayBuffer) => Float32Array): () => OfflineContextLike {
  return () => ({
    async decodeAudioData(b: ArrayBuffer) {
      const s = bytesToSamples(b);
      return { numberOfChannels: 1, sampleRate: 16000, getChannelData: () => s };
    },
  });
}

const buf = (n: number, v: number): ArrayBuffer => new Uint8Array(n).fill(v).buffer;

describe("readMeetingAudio", () => {
  it("zwei segmente ergeben eine achse mit versatz", async () => {
    const files: Record<string, ArrayBuffer> = { "a.m4a": buf(32000, 1), "b.m4a": buf(16000, 2) };
    const r = await readMeetingAudio(["a.m4a", "b.m4a"], {
      readBinary: async (p) => files[p] ?? new ArrayBuffer(0),
      createContext: ctxFor((b) => Float32Array.from(new Uint8Array(b), (x) => x / 10)),
    });
    expect(r.sampleRate).toBe(16000);
    expect(r.pcm.length).toBe(48000);
    expect(r.segments).toEqual([
      { file: "a.m4a", offsetSec: 0, durationSec: 2 },
      { file: "b.m4a", offsetSec: 2, durationSec: 1 },
    ]);
    expect(r.pcm[0]).toBeCloseTo(0.1);
    expect(r.pcm[32000]).toBeCloseTo(0.2);
  });

  it("dekodierfehler nennt die datei", async () => {
    const err = await readMeetingAudio(["kaputt.m4a"], {
      readBinary: async () => buf(10, 0),
      createContext: () => ({
        async decodeAudioData() {
          throw new DOMException("Unable to decode audio data", "EncodingError");
        },
      }),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AudioDecodeError);
    expect((err as AudioDecodeError).file).toBe("kaputt.m4a");
    expect((err as AudioDecodeError).message).toMatch(/kaputt\.m4a/);
    expect((err as AudioDecodeError).message).toMatch(/Unable to decode/);
  });

  it("fehlende datei nennt den pfad und liefert nichts", async () => {
    const err = await readMeetingAudio(["weg.m4a"], {
      readBinary: async () => { throw new Error("ENOENT"); },
      createContext: ctxFor(() => new Float32Array(1)),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AudioDecodeError);
    expect((err as Error).message).toMatch(/weg\.m4a/);
  });

  it("ohne dateien ein leeres ergebnis", async () => {
    const r = await readMeetingAudio([], { readBinary: async () => new ArrayBuffer(0), createContext: ctxFor(() => new Float32Array(0)) });
    expect(r.pcm.length).toBe(0);
    expect(r.segments).toEqual([]);
  });
});
