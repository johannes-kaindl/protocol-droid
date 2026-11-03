import { describe, expect, it } from "vitest";
import { transcriptLines } from "../../src/core/transcript-view";
import type { TranscriptV1 } from "../../src/core/transcript";

const seg = (id: string, start: number, speaker: string | null, text: string): TranscriptV1["segments"][number] => ({ id, start, end: start + 2, speaker, text });

describe("transcriptLines", () => {
  it("lesbare ansicht zeigt person und zeit je segment", () => {
    const tr = { segments: [seg("s-0001", 5, "person-1", " Guten Morgen. "), seg("s-0002", 75.4, "person-2", "Hallo."), seg("s-0003", 3700, null, "Ohne Zuordnung."), seg("s-0004", 3800, "person-1", "   ")] } as TranscriptV1;
    expect(transcriptLines(tr)).toEqual([
      { time: "00:05", speaker: 1, text: "Guten Morgen." },
      { time: "01:15", speaker: 2, text: "Hallo." },
      { time: "1:01:40", speaker: null, text: "Ohne Zuordnung." },
    ]);
  });
  it("ein Transkript ohne Segmente gibt keine Zeilen", () => {
    expect(transcriptLines({ segments: [] } as unknown as TranscriptV1)).toEqual([]);
  });
});
