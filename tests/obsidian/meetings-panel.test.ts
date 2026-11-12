import { afterEach, describe, expect, it, vi } from "vitest";
import { makeFakeEl } from "../vendor/kit/obsidian-mock";
import { setLang } from "../../src/vendor/code-kit/i18n";
import { STRINGS, t } from "../../src/i18n/strings";
import { modelSetLabel } from "../../src/core/model-sets";
import { MeetingsPanel, type MeetingsHost } from "../../src/obsidian/meetings-panel";
import { ModelsController, type ModelsEngine } from "../../src/obsidian/models-controller";
import { TranscribeJobs } from "../../src/obsidian/transcribe-jobs";
import type { MeetingRow, TranscribeContext } from "../../src/core/meetings-list";
import type { TranscriptV1 } from "../../src/core/transcript";
import type { AssetProgress, AssetStatus } from "../../src/vendor/code-kit/asset-store";
import type { AssetSetId } from "../../src/core/engine-manifest";

const row = (title: string, stage: MeetingRow["stage"] = "recorded", date = "2026-11-03"): MeetingRow => ({ path: `PD/${title}/${title}.md`, title, date, start: "10:00", stage, durationMin: 30, source: "recording" });
const ok: TranscribeContext = { mobile: false, recording: false, missing: [], busy: false };

function host(over: Partial<MeetingsHost> = {}): MeetingsHost & { started: string[]; imports: string[] } {
  const started: string[] = [];
  const imports: string[] = [];
  return {
    started, imports,
    rows: () => [],
    context: () => ok,
    job: () => null,
    lastError: () => null,
    transcribe: (p) => { started.push(p); },
    abort: () => undefined,
    readTranscript: async () => null,
    openNote: () => undefined,
    importVault: () => { imports.push("vault"); },
    importFile: () => { imports.push("file"); },
    subscribe: () => () => undefined,
    ...over,
  };
}

function mount(h: MeetingsHost): { el: ReturnType<typeof makeFakeEl>; panel: MeetingsPanel } {
  const el = makeFakeEl();
  const panel = new MeetingsPanel(h);
  panel.mount(el);
  return { el, panel };
}

const texts = (el: ReturnType<typeof makeFakeEl>, sel: string): string[] => el.querySelectorAll(sel).map((e: { textContent: string }) => e.textContent);

describe("Panel Besprechungen", () => {
  afterEach(() => setLang("en"));

  it("liste zeigt besprechungen mit stufe, die Reihenfolge kommt vom Wirt", () => {
    const { el } = mount(host({ rows: () => [row("Neu"), row("Alt", "transcribed", "2026-11-01")] }));
    expect(texts(el, ".pd-meeting-title")).toEqual(["Neu", "Alt"]);
    expect(texts(el, ".pd-stage-text")).toEqual([t("meetings.stage.recorded"), t("meetings.stage.transcribed")]);
    expect(el.querySelectorAll(".pd-empty").length).toBe(0);
  });

  it("transkribieren ist gesperrt, solange modelle fehlen, und sagt warum", () => {
    const h = host({ rows: () => [row("A")], context: () => ({ ...ok, missing: ["diarization", "asr-base"] }) });
    const { el } = mount(h);
    const btn = el.querySelectorAll(".pd-transcribe")[0];
    expect(btn.disabled).toBe(true);
    btn.click();
    expect(h.started).toEqual([]);
    const reason = texts(el, ".pd-blocked")[0] ?? "";
    expect(reason).toContain(t("model.set.diarization"));
    expect(reason).toBe(t("meetings.blocked.models-missing", `${modelSetLabel("diarization")}, ${modelSetLabel("asr-base")}`));
  });

  it("frei: der Knopf startet den Lauf für genau diese Zeile", () => {
    const h = host({ rows: () => [row("A"), row("B")] });
    const { el } = mount(h);
    expect(el.querySelectorAll(".pd-blocked")[0].hasClass("pd-hidden")).toBe(true);
    expect(el.querySelectorAll(".pd-transcribe")[0].disabled).toBe(false);
    el.querySelectorAll(".pd-transcribe")[1].click();
    expect(h.started).toEqual(["PD/B/B.md"]);
  });

  it("auf dem iPhone steht nur der Hinweis, dass die Transkription am Desktop läuft", () => {
    const { el } = mount(host({ rows: () => [row("A")], context: () => ({ ...ok, mobile: true }) }));
    expect(el.querySelectorAll(".pd-transcribe")[0].disabled).toBe(true);
    expect(texts(el, ".pd-blocked")[0]).toBe(t("meetings.blocked.mobile"));
    expect(STRINGS.de["meetings.blocked.mobile"]).toBe("Transkription läuft am Desktop.");
  });

  it("empty-state ohne besprechungen nennt aufnahme und import", () => {
    const { el } = mount(host());
    const empty = texts(el, ".pd-empty")[0] ?? "";
    expect(empty).toBe(t("meetings.empty"));
    for (const lang of ["en", "de"] as const) {
      const text = STRINGS[lang]["meetings.empty"];
      expect(text, lang).toContain(STRINGS[lang]["tab.recording"]);
      expect(text, lang).toContain(STRINGS[lang]["meetings.import"]);
    }
  });

  it("zwei Import-Knöpfe rufen die Befehle", () => {
    const h = host();
    const { el } = mount(h);
    const btns = el.querySelectorAll(".pd-import-btn");
    expect(btns.length).toBe(2);
    btns[0].click();
    btns[1].click();
    expect(h.imports).toEqual(["vault", "file"]);
  });

  it("Fortschritt: asr mit Zähler zeigt Fenster und Anteil", () => {
    const { el } = mount(host({ rows: () => [row("A")], job: () => ({ path: "PD/A/A.md", progress: { stage: "asr", done: 1, total: 4 } }) }));
    expect(texts(el, ".pd-job-text")[0]).toBe(t("stage1.working.asr", 1, 4));
    expect(el.querySelectorAll(".pd-job-bar")[0].getAttribute("value")).toBe("0.25");
  });

  it("Fortschritt: asr ohne Zähler unbestimmt (Wort der Stufe), mit Zähler als Anteil, mit Abbruch", () => {
    const abort = vi.fn();
    const { el } = mount(host({ rows: () => [row("A")], job: () => ({ path: "PD/A/A.md", progress: { stage: "asr", done: 0, total: 0 } }), abort }));
    expect(texts(el, ".pd-job-text")[0]).toBe(t("stage1.working.asrOpen"));
    expect(el.querySelectorAll(".pd-job-bar")[0].getAttribute("value")).toBeNull();
    expect(el.querySelectorAll(".pd-job-bar")[0].getAttribute("aria-label")).toBe(t("meetings.job.progress")); // ein Bildschirmleser liest den Balken nicht als „Abbrechen“
    expect(texts(el, ".pd-job")[0]).not.toMatch(/%/);
    el.querySelectorAll(".pd-job-abort")[0].click();
    expect(abort).toHaveBeenCalledOnce();
    expect(el.querySelectorAll(".pd-transcribe")[0].disabled).toBe(true);
  });

  it("lesbare ansicht zeigt person und zeit je segment, nur lesen", async () => {
    const tr = { segments: [{ id: "s-0001", start: 5, end: 8, speaker: "person-1", text: "Guten Morgen." }, { id: "s-0002", start: 75, end: 80, speaker: "person-2", text: "Hallo." }] } as TranscriptV1;
    const h = host({ rows: () => [row("A", "transcribed")], readTranscript: async () => tr });
    const { el } = mount(h);
    el.querySelectorAll(".pd-read")[0].click();
    await vi.waitFor(() => { expect(el.querySelectorAll(".pd-tline").length).toBe(2); });
    expect(texts(el, ".pd-tline-time")).toEqual(["00:05", "01:15"]);
    expect(texts(el, ".pd-tline-who")).toEqual([t("transcript.person", 1), t("transcript.person", 2)]);
    expect(texts(el, ".pd-tline-text")).toEqual(["Guten Morgen.", "Hallo."]);
    expect(el.querySelectorAll("input, textarea").length).toBe(0);
  });

  it("ein unlesbares Transkript wird gemeldet, nicht verschwiegen", async () => {
    const { el } = mount(host({ rows: () => [row("A", "transcribed")], readTranscript: async () => null }));
    el.querySelectorAll(".pd-read")[0].click();
    await vi.waitFor(() => { expect(texts(el, ".pd-transcript-error")[0]).toBe(t("transcript.unreadable")); });
  });

  it("Schlüssel der Besprechungen und Modelle gibt es in DE und EN", () => {
    const keys = Object.keys(STRINGS.en).filter((k) => /^(meetings|model|transcript)\./.test(k));
    expect(keys.length).toBeGreaterThan(10);
    for (const k of keys) expect(STRINGS.de, k).toHaveProperty([k]);
  });
});

// ── Modelle laden, abbrechen, fortsetzen ─────────────────────────────────

class FakeEngine implements ModelsEngine {
  files: Record<string, string[]> = { "asr-base": ["f1", "f2"], runtime: ["w"] };
  cached = new Set<string>();
  fetched: string[] = [];
  gate: Promise<void> | null = null;
  async status(id: AssetSetId): Promise<AssetStatus> {
    const all = this.files[id] ?? [];
    const n = all.filter((f) => this.cached.has(`${id}/${f}`)).length;
    return n === 0 ? "missing" : n === all.length ? "complete" : "partial";
  }
  async download(sets: AssetSetId[], onProgress: (p: AssetProgress) => void, signal: AbortSignal): Promise<void> {
    for (const id of sets) {
      for (const f of this.files[id] ?? []) {
        if (this.cached.has(`${id}/${f}`)) continue;
        if (signal.aborted) throw new DOMException("aborted", "AbortError");
        this.fetched.push(`${id}/${f}`);
        this.cached.add(`${id}/${f}`);
        onProgress({ fileIndex: 1, totalFiles: 1, fileName: f, receivedBytes: 1, overallReceived: 1, overallTotal: 2 });
        if (this.gate) await this.gate;
        if (signal.aborted && (this.files[id] ?? []).at(-1) !== f) throw new DOMException("aborted", "AbortError");
      }
    }
  }
  async remove(id: AssetSetId): Promise<void> { for (const f of this.files[id] ?? []) this.cached.delete(`${id}/${f}`); }
}

describe("Modelle laden", () => {
  it("abbruch eines downloads lässt status teilweise und erneutes laden setzt fort", async () => {
    const eng = new FakeEngine();
    let release!: () => void;
    eng.gate = new Promise<void>((r) => { release = r; });
    const ctl = new ModelsController({ engine: () => eng, setIds: ["runtime", "asr-base"] });
    await ctl.refresh();
    expect(ctl.statusOf("asr-base")).toBe("missing");

    const run = ctl.download(["asr-base"]);
    await vi.waitFor(() => { expect(ctl.state().status).toBe("running"); });
    ctl.abort();
    release();
    await run;

    expect(ctl.state()).toEqual({ status: "idle" });
    expect(ctl.statusOf("asr-base")).toBe("partial");
    expect(eng.fetched).toEqual(["asr-base/f1"]);

    eng.gate = null;
    await ctl.download(["asr-base"]);
    expect(ctl.statusOf("asr-base")).toBe("complete");
    expect(eng.fetched).toEqual(["asr-base/f1", "asr-base/f2"]); // f1 wurde nicht noch einmal geladen
  });

  it("ein Fehler beim Laden steht als Zustand da und lässt das Erneute-Versuchen zu", async () => {
    const eng = new FakeEngine();
    eng.download = async () => { throw new Error("offline"); };
    const ctl = new ModelsController({ engine: () => eng, setIds: ["runtime", "asr-base"] });
    await ctl.refresh();
    await ctl.download(["asr-base"]);
    expect(ctl.state()).toEqual({ status: "failed", setId: "asr-base", message: "offline" });
    expect(ctl.statusOf("asr-base")).toBe("missing");
  });

  it("Entfernen setzt den Status zurück; fehlende Mengen für einen Lauf werden benannt", async () => {
    const eng = new FakeEngine();
    const ctl = new ModelsController({ engine: () => eng, setIds: ["runtime", "asr-base"] });
    await ctl.download(["runtime", "asr-base"]);
    expect(ctl.missing(["runtime", "asr-base"])).toEqual([]);
    await ctl.remove("asr-base");
    expect(ctl.statusOf("asr-base")).toBe("missing");
    expect(ctl.missing(["runtime", "asr-base"])).toEqual(["asr-base"]);
  });

  it("ohne Engine (iPhone) gilt alles als fehlend und Laden tut nichts", async () => {
    const ctl = new ModelsController({ engine: () => null, setIds: ["runtime"] });
    await ctl.refresh();
    await ctl.download(["runtime"]);
    expect(ctl.statusOf("runtime")).toBe("missing");
    expect(ctl.state()).toEqual({ status: "idle" });
  });
});

describe("Lauf der Transkription", () => {
  it("ein Lauf zugleich; Abbruch bricht über das Signal ab; das Ergebnis bleibt je Notiz", async () => {
    let signal!: AbortSignal;
    let finish!: (r: { error: "cancelled"; detail: string }) => void;
    const jobs = new TranscribeJobs(async (_p, onProgress, s) => {
      signal = s;
      onProgress({ stage: "diarization", done: 1, total: 4 });
      return new Promise((res) => { finish = res as never; });
    });
    expect(jobs.start("a.md")).toBe(true);
    expect(jobs.start("b.md")).toBe(false);
    expect(jobs.current()).toEqual({ path: "a.md", progress: { stage: "diarization", done: 1, total: 4 } });
    jobs.abort();
    expect(signal.aborted).toBe(true);
    finish({ error: "cancelled", detail: "" });
    await vi.waitFor(() => { expect(jobs.current()).toBeNull(); });
    expect(jobs.lastResult("a.md")).toEqual({ error: "cancelled", detail: "" });
    expect(jobs.start("b.md")).toBe(true);
  });
});
