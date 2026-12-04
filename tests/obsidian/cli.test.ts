// The plugin's commands at the Obsidian CLI, wired through the real `onload` against the kit mock (`runCli` stands in for the CLI).
// The vault is invented. What only the real CLI can show is not claimed here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Plugin, TFile, makeFakeApp, runCli } from "../vendor/kit/obsidian-mock";
import ProtocolDroidPlugin from "../../src/main";
import { validateCliEnvelope, validateCliStatus } from "../../src/vendor/code-kit/cli-contract";
import { buildTranscript, type TranscriptInput } from "../../src/core/transcript";

const ID = "protocol-droid";
const COMMANDS = [`${ID}:status`, `${ID}:meetings`, `${ID}:unfinished`, `${ID}:transcript`];
const MANIFEST = { id: ID, name: "Protocol Droid", version: "9.9.9" };

const transcriptText = (words: string[]): string => JSON.stringify(buildTranscript({
  meeting: "m", createdAt: new Date("2026-01-02T10:00:00Z"), pluginVersion: "9.9.9", source: "recording", language: "en",
  axis: [{ file: "aufnahme.m4a", offsetSec: 0, durationSec: 60 }], wallStarts: [null],
  turns: [{ speaker: 0, start: 0, end: 10 }],
  segments: words.map((text, i) => ({ start: i * 5, end: i * 5 + 4, speaker: 0, text })),
  speech: null, quality: [], recordingEvents: [], engine: {} as TranscriptInput["engine"],
}));

const meeting = (date: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ type: "meeting", date, start: "10:00", duration_min: 12, ...extra });

const NOTES: Record<string, Record<string, unknown>> = {
  "Protocol Droid/Alpha/Alpha.md": meeting("2026-01-02", { transcript: "[[transkript-2.json]]", pd_stage: "transcribed" }),
  "Protocol Droid/Beta/Beta.md": meeting("2026-01-03"),
  "Protocol Droid/Gamma/Gamma.md": meeting("2026-01-01", { pd_stage: "transcribed" }),
  "Protocol Droid/Delta/Delta.md": meeting("2025-12-30", { pd_stage: "transcribed" }),
  "Loose.md": { type: "note" },
};

function vault(files: Record<string, string> = {}) {
  const app = makeFakeApp();
  const text = new Map<string, string>(Object.entries({
    ...Object.fromEntries(Object.keys(NOTES).map((p) => [p, ""])),
    "Protocol Droid/Alpha/transkript.json": transcriptText(["old version"]),
    "Protocol Droid/Alpha/transkript-2.json": transcriptText(["good morning", "second line", "third line"]),
    "Protocol Droid/Gamma/transkript.json": "{ broken",
    "Protocol Droid/picture.png": "",
    ...files,
  }));
  const folders = new Set<string>(["Protocol Droid"]);
  for (const path of text.keys()) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
  }
  const entries = new Map<string, TFile>([...text.keys()].map((p) => [p, new TFile(p)]));
  const writes: string[] = [];
  const unlistable = new Set<string>();
  const childOf = (dir: string) => (p: string): boolean => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes("/");
  app.vault.adapter.exists = vi.fn(async (p: string) => text.has(p) || folders.has(p));
  app.vault.adapter.list = vi.fn(async (dir: string) => {
    if (unlistable.has(dir)) throw new Error("no access");
    return { files: [...text.keys()].filter(childOf(dir)), folders: [...folders].filter(childOf(dir)) };
  });
  app.vault.adapter.read = vi.fn(async (p: string) => text.get(p) ?? "");
  for (const way of ["write", "writeBinary", "mkdir", "remove", "rmdir"]) app.vault.adapter[way] = vi.fn(async (p: string) => { writes.push(`${way} ${p}`); });
  app.vault.getAbstractFileByPath.mockImplementation((p: string) => entries.get(p) ?? null);
  app.vault.getFiles.mockImplementation(() => [...entries.values()]);
  app.vault.getMarkdownFiles = vi.fn(() => [...entries.values()].filter((f) => f.extension === "md"));
  const cache = (path: string) => (NOTES[path] === undefined ? null : { frontmatter: NOTES[path] });
  app.metadataCache.getFileCache.mockImplementation((f: TFile) => cache(f.path));
  (app.metadataCache as unknown as { getCache: unknown }).getCache = vi.fn(cache);
  app.metadataCache.getFirstLinkpathDest.mockImplementation((name: string, source: string) => {
    const beside = `${source.slice(0, source.lastIndexOf("/") + 1)}${name}`;
    return entries.get(beside) ?? entries.get(name) ?? [...entries.values()].find((f) => f.path.endsWith(`/${name}.md`)) ?? null;
  });
  return { app, writes, unlistable, text, folders };
}

async function load(settings: Record<string, unknown> = {}, files: Record<string, string> = {}) {
  const v = vault(files);
  const plugin = new ProtocolDroidPlugin(v.app as never, MANIFEST as never);
  const mock = plugin as unknown as Plugin;
  await mock.saveData(settings);
  const saved = vi.spyOn(mock, "saveData");
  await plugin.onload();
  return { ...v, plugin, mock, saved };
}

type Answer = Record<string, any>;

async function json(plugin: unknown, action: string, params: Record<string, string> = {}): Promise<Answer> {
  const out = await runCli(plugin, `${ID}:${action}`, { ...params, format: "json" });
  const parsed: unknown = JSON.parse(out);
  expect(validateCliEnvelope(parsed), out).toEqual([]);
  return parsed as Answer;
}
const text = (plugin: unknown, action: string, params: Record<string, string> = {}) => runCli(plugin, `${ID}:${action}`, params);

beforeEach(() => {
  vi.stubGlobal("window", { MediaRecorder: class {}, setInterval, clearInterval, setTimeout, clearTimeout });
  vi.stubGlobal("activeDocument", { visibilityState: "visible" });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("cli: what is registered", () => {
  it("onload binds the status command and the three reading actions, with no defect", async () => {
    const { mock } = await load();
    expect(Object.keys(mock.cliHandlers)).toEqual(COMMANDS);
    const env = await json(mock, "status");
    expect(validateCliStatus(env)).toEqual([]);
    expect(env.data.actions.map((a: Answer) => a.name)).toEqual(COMMANDS);
    expect(env.data.actions.filter((a: Answer) => a.writes)).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("on an app without the API the plugin loads and nothing is bound", async () => {
    const v = vault();
    const plugin = new ProtocolDroidPlugin(v.app as never, MANIFEST as never);
    (plugin as unknown as { registerCliHandler: unknown }).registerCliHandler = undefined;
    await plugin.onload();
    expect((plugin as unknown as Plugin).cliHandlers).toEqual({});
    expect((plugin as unknown as Plugin).commands.map((c) => c.id)).toContain("recover");
  });

  it("status shows the named state, neither the device nor the development address, and writes nothing", async () => {
    const { mock, writes, saved } = await load({ deviceId: "mic-abc", assetBaseUrl: "http://127.0.0.1:1/x", autoTranscribe: false });
    const env = await json(mock, "status");
    expect(env.data.state).toMatchObject({
      platform: "desktop", recording: "idle", recording_elapsed_s: 0, recording_folder: "none", transcription_running: false,
      transcription_note: "none", transcription_stage: "none", models_ready: false, model_download: "idle", meetings: 4,
      unfinished_at_last_search: 0, root_folder: "Protocol Droid", auto_transcribe: false,
    });
    expect(env.data.state.models_missing).toContain("runtime");
    expect(JSON.stringify(env)).not.toMatch(/mic-abc|127\.0\.0\.1/);
    const shown = await text(mock, "status");
    expect(shown).toContain(`${ID}:transcript`);
    expect(writes).toEqual([]);
    expect(saved).not.toHaveBeenCalled();
  });

  it.each(["meetings", "unfinished", "transcript"])("%s: an unknown parameter and dry-run are usage, nothing is written", async (action) => {
    const { mock, writes, saved } = await load();
    for (const extra of [{ bogus: "1" }, { "dry-run": "true" }, { vault: "elsewhere" }] as Record<string, string>[]) {
      const params = action === "transcript" ? { path: "Protocol Droid/Alpha/Alpha.md", ...extra } : extra;
      expect((await json(mock, action, params)).error.code).toBe("usage");
    }
    expect(writes).toEqual([]);
    expect(saved).not.toHaveBeenCalled();
  });
});

describe("cli: meetings", () => {
  it("lists the meetings of the recordings folder, newest first", async () => {
    const { mock, writes } = await load();
    const env = await json(mock, "meetings");
    expect(env).toMatchObject({ ok: true, effect: "none", data: { total: 4, shown: 4, stage: "any", root_folder: "Protocol Droid" } });
    expect(env.data.meetings[0]).toEqual({ path: "Protocol Droid/Beta/Beta.md", title: "Beta", date: "2026-01-03", start: "10:00", stage: "recorded", duration_min: 12, source: "recording" });
    expect(await text(mock, "meetings")).toMatch(/^4 meetings in Protocol Droid\.\n2026-01-03 10:00 recorded 12 min Protocol Droid\/Beta\/Beta\.md/);
    expect(writes).toEqual([]);
  });

  it("stage= and limit= narrow the list and the summary says so", async () => {
    const { mock } = await load();
    const env = await json(mock, "meetings", { stage: "transcribed", limit: "2" });
    expect(env.data).toMatchObject({ total: 3, shown: 2, stage: "transcribed" });
    expect(await text(mock, "meetings", { limit: "1" })).toContain("4 meetings in Protocol Droid, the newest 1 shown.");
  });

  it.each([{ stage: "done" }, { limit: "0" }, { limit: "2.5" }, { limit: "abc" }] as Record<string, string>[])("a bad value %o is usage", async (params) => {
    const { mock } = await load();
    expect((await json(mock, "meetings", params)).error.code).toBe("usage");
  });
});

describe("cli: unfinished", () => {
  const journal = { "Protocol Droid/Crash/.recording-parts/manifest.json": "{}" };

  it("none found", async () => {
    const { mock } = await load();
    expect(await json(mock, "unfinished")).toMatchObject({ ok: true, effect: "none", data: { count: 0, folders: [] } });
  });

  it("finds an interrupted recording, also in a remembered folder, without touching it", async () => {
    const { mock, writes, saved } = await load({ knownRoots: ["Older"] }, { ...journal, "Older/Lost/.recording-parts/manifest.json": "{}" });
    const env = await json(mock, "unfinished");
    expect(env.data).toEqual({ count: 2, folders: ["Protocol Droid/Crash", "Older/Lost"] });
    expect((await json(mock, "status")).data.state.unfinished_at_last_search).toBe(2);
    expect(await text(mock, "unfinished")).toContain('run the command "Recover unfinished recordings"');
    expect(writes).toEqual([]);
    expect(saved).not.toHaveBeenCalled();
  });

  it("leaves the running recording out", async () => {
    const { mock, plugin } = await load({}, journal);
    vi.spyOn(plugin.session!, "isActive").mockImplementation((f) => f === "Protocol Droid/Crash");
    expect((await json(mock, "unfinished")).data.count).toBe(0);
  });

  it("a folder that cannot be listed is failed, not an empty result", async () => {
    const { mock, unlistable } = await load({}, journal);
    unlistable.add("Protocol Droid");
    const env = await json(mock, "unfinished");
    expect(env.error).toMatchObject({ code: "failed" });
    expect(env.error.message).toContain("Protocol Droid could not be listed");
  });
});

describe("cli: transcript", () => {
  const ALPHA = "Protocol Droid/Alpha/Alpha.md";

  it("reads the version the note links to", async () => {
    const { mock, writes } = await load();
    const env = await json(mock, "transcript", { path: ALPHA });
    expect(env).toMatchObject({ ok: true, effect: "none", data: { note: ALPHA, transcript_path: "Protocol Droid/Alpha/transkript-2.json", language: "en", segment_count: 3, shown: 3 } });
    expect(env.data.segments[0]).toEqual({ start: 0, end: 4, speaker: "person-1", text: "good morning" });
    expect(env.data.speakers).toEqual([{ id: "person-1", speech_s: 10 }]);
    expect(await text(mock, "transcript", { path: ALPHA })).toContain("00:05 person-1: second line");
    expect(writes).toEqual([]);
  });

  it("file= resolves a name and limit= cuts the list", async () => {
    const { mock } = await load();
    const env = await json(mock, "transcript", { file: "Alpha", limit: "1" });
    expect(env.data).toMatchObject({ note: ALPHA, segment_count: 3, shown: 1 });
    expect(await text(mock, "transcript", { file: "Alpha", limit: "1" })).toContain("3 segments, the first 1 shown.");
  });

  it.each([
    [{}, "usage"],
    [{ path: "Protocol Droid/picture.png" }, "usage"],
    [{ path: ALPHA, limit: "0" }, "usage"],
    [{ path: "Nope.md" }, "not-found"],
    [{ folder: "Protocol Droid" }, "usage"],
    [{ path: "Loose.md" }, "refused"],
    [{ path: "Protocol Droid/Beta/Beta.md" }, "not-found"],
    [{ path: "Protocol Droid/Gamma/Gamma.md" }, "failed"],
  ] as [Record<string, string>, string][])("%o is %s, nothing is written", async (params, code) => {
    const { mock, writes } = await load();
    expect((await json(mock, "transcript", params)).error.code).toBe(code);
    expect(writes).toEqual([]);
  });
});
