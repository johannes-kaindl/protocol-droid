// vendored from code-kit@0.121.0, src/ts/pure/audio-duration.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-12), shaped by its first consumer protocol-droid (import of audio files): the length of an audio file read from its
// container header alone, before anything is decoded. Decoding a 3-hour stereo file allocates well over a gigabyte; a caller that knows the length
// first can refuse it. Searched first: `audio-mime` only recognises the container (`sniffMime`), `pcm` works on decoded samples.

const be32 = (v: DataView, o: number): number => v.getUint32(o, false);
const le32 = (v: DataView, o: number): number => v.getUint32(o, true);
const tag = (v: DataView, o: number): string => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

function wavSeconds(v: DataView): number | null {
  let o = 12;
  let byteRate = 0;
  while (o + 8 <= v.byteLength) {
    const id = tag(v, o);
    const size = le32(v, o + 4);
    if (id === "fmt " && o + 8 + 12 <= v.byteLength) {
      byteRate = le32(v, o + 8 + 8);
    } else if (id === "data") {
      // Streaming writers leave 0 or 0xFFFFFFFF here: then the rest of the file is the data.
      const rest = v.byteLength - (o + 8);
      const bytes = size === 0 || size === 0xffffffff || size > rest ? rest : size;
      return byteRate > 0 ? bytes / byteRate : null;
    }
    o += 8 + size + (size % 2);
  }
  return null;
}

function mp4Seconds(v: DataView): number | null {
  // Walk the boxes at one level; `moov` is entered, `mvhd` read. Fragmented files (MediaRecorder output) carry a duration of 0: unknown.
  const walk = (from: number, to: number): number | null => {
    let o = from;
    while (o + 8 <= to) {
      let size = be32(v, o);
      const type = tag(v, o + 4);
      let header = 8;
      if (size === 1 && o + 16 <= to) {
        size = Number(v.getBigUint64(o + 8, false));
        header = 16;
      } else if (size === 0) {
        size = to - o;
      }
      if (size < header) return null;
      const end = Math.min(to, o + size);
      if (type === "moov") {
        const inner = walk(o + header, end);
        if (inner !== null) return inner;
      } else if (type === "mvhd") {
        const p = o + header;
        if (p + 20 > end) return null;
        const version = v.getUint8(p);
        if (version === 1 && p + 32 <= end) {
          const timescale = be32(v, p + 20);
          const duration = Number(v.getBigUint64(p + 24, false));
          return timescale > 0 && duration > 0 && duration < 2 ** 53 ? duration / timescale : null;
        }
        const timescale = be32(v, p + 12);
        const duration = be32(v, p + 16);
        return timescale > 0 && duration > 0 && duration !== 0xffffffff ? duration / timescale : null;
      }
      o = end;
    }
    return null;
  };
  return walk(0, v.byteLength);
}

/** Length in seconds of a WAV (`fmt `/`data` chunks) or MP4/M4A file (`mvhd`), read from the header without decoding; `null` for any other
 *  container, a file without a usable header, or a fragmented MP4 whose header says 0. Never throws on a truncated or foreign input. */
export function audioDurationHint(bytes: ArrayBuffer): number | null {
  if (bytes.byteLength < 12) return null;
  const v = new DataView(bytes);
  try {
    if (tag(v, 0) === "RIFF" && tag(v, 8) === "WAVE") return wavSeconds(v);
    if (tag(v, 4) === "ftyp") return mp4Seconds(v);
  } catch {
    return null;
  }
  return null;
}
