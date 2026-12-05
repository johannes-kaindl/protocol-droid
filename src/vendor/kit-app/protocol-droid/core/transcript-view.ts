// vendored from obsidian-kit@0.126.0, src/apps/protocol-droid/core/transcript-view.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { formatElapsed } from "../../../code-kit/elapsed";
import type { TranscriptV1 } from "./transcript";

export interface TranscriptLine {
  /** Beginn des Segments als `mm:ss` (ab einer Stunde `h:mm:ss`). */
  time: string;
  /** Nummer aus `person-N`; `null`, wenn kein Sprecher zugeordnet ist. */
  speaker: number | null;
  text: string;
}

function speakerNumber(id: string | null): number | null {
  if (id === null) return null;
  const m = /^person-(\d+)$/.exec(id);
  return m?.[1] === undefined ? null : Number(m[1]);
}

/** Die lesbare Ansicht eines Transkripts: je Segment Zeit, Person und Text. Segmente ohne Text entfallen. Nur lesen, keine Bearbeitung. */
export function transcriptLines(tr: Pick<TranscriptV1, "segments">): TranscriptLine[] {
  const out: TranscriptLine[] = [];
  for (const s of tr.segments) {
    const text = s.text.trim();
    if (text === "") continue;
    out.push({ time: formatElapsed(Math.floor(s.start) * 1000), speaker: speakerNumber(s.speaker), text });
  }
  return out;
}
