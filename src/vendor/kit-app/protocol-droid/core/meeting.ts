// vendored from obsidian-kit@0.127.0, src/apps/protocol-droid/core/meeting.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { buildFilename, sanitizeFilename } from "../../../code-kit/filename-template";
import { localDate, localParts, localTime } from "../../../code-kit/local-stamp";
import { wrapZone, type ZoneMarkers } from "../../../code-kit/marker-zone";
import { wikilinkOf } from "../../../kit/frontmatter";

/** Ordner und Notiz einer Besprechung. Rein, ohne `obsidian`-Import (PROF-OBS-03/04).
 *  `audio` trägt volle Vault-Pfade: jede Besprechung hat eine `aufnahme.webm`, ein Kurzlink wäre mehrdeutig. */
export interface MeetingMeta {
  start: Date;
  title: string;
  announced: boolean;
  audio: string[];
  end?: Date;
  /** Woher das Audio stammt; Notizen aus Plan 1 haben das Feld nicht und gelten als `recording`. */
  source?: MeetingSource;
}

export type MeetingSource = "recording" | "import";

/** Marken der Zone, unter die spätere Pläne schreiben, ohne Text außerhalb zu berühren (Spec §3, Fehlschlag 6).
 *  Obsidian-Kommentare: im Lesemodus unsichtbar. */
export const MEETING_ZONE: ZoneMarkers = { begin: "%% protocol-droid:begin %%", end: "%% protocol-droid:end %%" };

const FALLBACK_TITLE = "Besprechung";

/** `2026-11-02 1430 Besprechung`: Adapter auf das Kit (`buildFilename`, Zeichenklasse dort). Ortszeit. Ungültige Zeichen des Titels werden zu Leerzeichen
 *  („Sitzung: OV/Vorstand“ → „Sitzung OV Vorstand“, `onInvalid: "space"`); bleibt vom Titel nichts übrig (leer, nur Sonderzeichen), heißt er `Besprechung`. */
export function meetingBaseName(start: Date, title: string): string {
  const p = localParts(start);
  const clean = sanitizeFilename(title, { onInvalid: "space" });
  return buildFilename(
    "{date} {time} {title}",
    { date: localDate(start), time: `${p.hour}${p.minute}`, title: clean === "" ? FALLBACK_TITLE : clean },
    { onInvalid: "space" },
  );
}

/** Frontmatter nach der Festlegung in Plan 1 (gilt für alle Pläne). Listen als YAML-Listen, Links in Anführungszeichen. */
export function meetingFrontmatter(m: MeetingMeta): Record<string, unknown> {
  return {
    type: "meeting",
    date: localDate(m.start),
    start: localTime(m.start),
    end: m.end ? localTime(m.end) : null,
    // Wanduhr, Pausen inklusive
    duration_min: m.end ? Math.round((m.end.getTime() - m.start.getTime()) / 60000) : null,
    location: null,
    participants: [],
    agenda: [],
    speakers: {},
    recording_announced: m.announced,
    // `wikilinkOf` liefert `null` für einen Pfad mit `[ ] # ^ |` (der Link zeigte auf etwas anderes, etwa bei einem Wurzelordner „Sitzungen #1“): dann steht der Pfad als Text; der Leser in stage1.ts nimmt Text wie Link.
    audio: m.audio.map((p) => wikilinkOf(p) ?? p),
    source: m.source ?? "recording",
    pd_stage: "recorded",
    pd_version: 1,
  };
}

const BASE_BLOCK = [
  "```base",
  "filters:",
  "  and:",
  "    - file.path == this.file.path",
  "views:",
  "  - type: table",
  "    name: Besprechung",
  "    order:",
  "      - note.date",
  "      - note.start",
  "      - note.end",
  "      - note.duration_min",
  "      - note.participants",
  "      - note.agenda",
  "      - note.recording_announced",
  "      - note.audio",
  "```",
].join("\n");

/** Notizkörper: ein base-Codeblock, der die Eigenschaften der eigenen Notiz zeigt (`this.file.path`), darunter die leere Zone. */
export function meetingBody(): string {
  return `${BASE_BLOCK}\n\n${wrapZone("", MEETING_ZONE)}\n`;
}
