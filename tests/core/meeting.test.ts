import { describe, expect, it } from "vitest";
import { splitZone } from "../../src/vendor/code-kit/marker-zone";
import { MEETING_ZONE, meetingBaseName, meetingBody, meetingFrontmatter } from "../../src/core/meeting";

const start = new Date(2026, 10, 2, 14, 30);

describe("meetingBaseName", () => {
  it("meetingBaseName formatiert datum, uhrzeit und bereinigt den titel", () => {
    expect(meetingBaseName(start, "Sitzung: OV/Vorstand")).toBe("2026-11-02 1430 Sitzung OV Vorstand");
  });

  it("leerer titel ergibt Besprechung", () => {
    expect(meetingBaseName(start, "")).toBe("2026-11-02 1430 Besprechung");
    expect(meetingBaseName(start, "   ")).toBe("2026-11-02 1430 Besprechung");
  });

  it("ersetzt störende zeichen wie das kit und zieht leerraum zusammen", () => {
    expect(meetingBaseName(start, ' a\\b/c:d*e?f"g<h>i|j#k^l[m]n ')).toBe("2026-11-02 1430 a b c d e f g h i j k l m n");
    expect(meetingBaseName(start, "Zeile\neins\tzwei")).toBe("2026-11-02 1430 Zeile eins zwei");
    expect(meetingBaseName(start, "a     b")).toBe("2026-11-02 1430 a b");
  });

  it("titel nur aus sonderzeichen ergibt Besprechung", () => {
    expect(meetingBaseName(start, "///")).toBe("2026-11-02 1430 Besprechung");
    expect(meetingBaseName(start, ' : * ? "" ')).toBe("2026-11-02 1430 Besprechung");
    expect(meetingBaseName(start, "\t\n")).toBe("2026-11-02 1430 Besprechung");
  });

  it("füllt einstellige datumsteile mit nullen", () => {
    expect(meetingBaseName(new Date(2026, 0, 5, 7, 4), "x")).toBe("2026-01-05 0704 x");
  });
});

describe("meetingFrontmatter", () => {
  it("frontmatter trägt alle festgelegten schlüssel mit typen", () => {
    const fm = meetingFrontmatter({ start, title: "x", announced: true, audio: ["Besprechungen/2026-11-02 1430 x/aufnahme.webm"] });
    expect(Object.keys(fm)).toEqual([
      "type", "date", "start", "end", "duration_min", "location", "participants", "agenda", "speakers",
      "recording_announced", "audio", "source", "pd_stage", "pd_version",
    ]);
    expect(fm).toEqual({
      type: "meeting",
      date: "2026-11-02",
      start: "14:30",
      end: null,
      duration_min: null,
      location: null,
      participants: [],
      agenda: [],
      speakers: {},
      recording_announced: true,
      audio: ["[[Besprechungen/2026-11-02 1430 x/aufnahme.webm]]"],
      source: "recording",
      pd_stage: "recorded",
      pd_version: 1,
    });
  });

  it("source ist recording, wenn nichts gesetzt ist, und import für importiertes Audio", () => {
    expect(meetingFrontmatter({ start, title: "x", announced: false, audio: [] })["source"]).toBe("recording");
    expect(meetingFrontmatter({ start, title: "x", announced: false, audio: [], source: "import" })["source"]).toBe("import");
  });

  it("end und duration_min kommen aus der wanduhr inklusive pausen", () => {
    const fm = meetingFrontmatter({ start, title: "x", announced: false, audio: [], end: new Date(2026, 10, 2, 15, 47, 40) });
    expect(fm.end).toBe("15:47");
    expect(fm.duration_min).toBe(78);
    expect(fm.recording_announced).toBe(false);
    expect(fm.audio).toEqual([]);
  });

  it("ein Pfad mit Zeichen, die in [[…]] nichts bedeuten dürfen (# ^ [ ] |), steht als Text statt als Link auf etwas anderes", () => {
    const fm = meetingFrontmatter({ start, title: "x", announced: false, audio: ["Sitzungen #1/2026-11-02 1430 x/aufnahme.m4a", "Besprechungen/2026-11-02 1430 x/aufnahme.m4a"] });
    expect(fm.audio).toEqual(["Sitzungen #1/2026-11-02 1430 x/aufnahme.m4a", "[[Besprechungen/2026-11-02 1430 x/aufnahme.m4a]]"]);
  });

  it("mehrere audiodateien werden je ein wikilink mit vollem pfad", () => {
    const fm = meetingFrontmatter({ start, title: "x", announced: true, audio: ["a/b/aufnahme.webm", "a/b/aufnahme 2.webm"] });
    expect(fm.audio).toEqual(["[[a/b/aufnahme.webm]]", "[[a/b/aufnahme 2.webm]]"]);
  });
});

describe("meetingBody", () => {
  it("hält den vollständigen körper fest", () => {
    expect(meetingBody()).toBe(
      [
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
        "",
        "%% protocol-droid:begin %%",
        "",
        "%% protocol-droid:end %%",
        "",
      ].join("\n"),
    );
  });

  it("die zone ist per splitZone auffindbar und leer", () => {
    const split = splitZone(meetingBody(), MEETING_ZONE);
    expect(split.kind).toBe("zone");
    if (split.kind !== "zone") return;
    expect(split.block).toBe("");
    expect(split.before.startsWith("```base")).toBe(true);
    expect(split.after).toBe("\n");
    expect(split.strayEnds).toBe(0);
    expect(split.nestedBegins).toBe(0);
  });
});
