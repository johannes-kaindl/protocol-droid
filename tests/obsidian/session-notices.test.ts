import { describe, expect, it, vi } from "vitest";
import { t } from "../../src/i18n/strings";
import { initialSession, type SessionModel } from "../../src/core/session-machine";
import { bindRecordingPriority, bindSessionNotices } from "../../src/obsidian/session-notices";
import type { SessionView } from "../../src/obsidian/recording-session";

function fakeSession(): { subscribe(fn: (v: SessionView) => void): () => void; push(m: Partial<SessionModel>): void } {
  let fn: ((v: SessionView) => void) | null = null;
  return {
    subscribe(f) { fn = f; f({ model: initialSession(), quality: null, folder: null, notePath: null, warning: null }); return () => { fn = null; }; },
    push(m) { fn?.({ model: { ...initialSession(), ...m }, quality: null, folder: null, notePath: null, warning: null }); },
  };
}

describe("bindSessionNotices", () => {
  it("meldet Unterbrechung und Fehler als stehende Meldung, nur beim Übergang, und räumt sie wieder ab", () => {
    const s = fakeSession();
    const hide = vi.fn();
    const texts: string[] = [];
    const onFailed = vi.fn();
    bindSessionNotices(s, { onFailed, make: (text) => { texts.push(text); return { hide }; } });
    s.push({ state: "recording" });
    expect(texts).toEqual([]);
    s.push({ state: "interrupted" });
    s.push({ state: "interrupted", elapsedMs: 5 }); // gleicher Zustand: keine zweite Meldung
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatch(/interrupted|unterbrochen/i);
    s.push({ state: "recording" }); // Fortsetzen: Meldung weg
    expect(hide).toHaveBeenCalledTimes(1);
    s.push({ state: "failed", error: "write-failed: disk full" });
    expect(texts).toHaveLength(2);
    expect(texts[1]).toContain("disk full");
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  it("die Abmeldung räumt eine stehende Meldung ab", () => {
    const s = fakeSession();
    const hide = vi.fn();
    const off = bindSessionNotices(s, { onFailed: () => undefined, make: () => ({ hide }) });
    s.push({ state: "interrupted" });
    off();
    expect(hide).toHaveBeenCalledTimes(1);
  });
});

describe("bindRecordingPriority", () => {
  const jobsOf = (running: boolean) => ({ current: () => (running ? { path: "x.md", progress: null } : null), abort: vi.fn() });

  it("bricht einen laufenden Lauf ab und sagt es, sobald die Sitzung nach starting wechselt", () => {
    const s = fakeSession();
    const jobs = jobsOf(true);
    const texts: string[] = [];
    bindRecordingPriority(s, jobs, (text) => texts.push(text));
    expect(jobs.abort).not.toHaveBeenCalled(); // idle beim Anmelden
    s.push({ state: "starting" });
    expect(jobs.abort).toHaveBeenCalledTimes(1);
    expect(texts).toEqual([t("stage1.abortedForRecording")]);
    s.push({ state: "recording" }); // weiterer Wechsel innerhalb der Aufnahme: nicht noch einmal
    expect(jobs.abort).toHaveBeenCalledTimes(1);
  });

  it("tut nichts, wenn kein Lauf rechnet, und nichts beim Ende der Aufnahme", () => {
    const s = fakeSession();
    const idle = jobsOf(false);
    const texts: string[] = [];
    bindRecordingPriority(s, idle, (text) => texts.push(text));
    s.push({ state: "starting" });
    expect(idle.abort).not.toHaveBeenCalled();
    expect(texts).toEqual([]);
    const s2 = fakeSession();
    const busy = jobsOf(true);
    bindRecordingPriority(s2, busy, (text) => texts.push(text));
    s2.push({ state: "done" }); // die Automatik darf nach dem Ende einen Lauf starten
    expect(busy.abort).not.toHaveBeenCalled();
  });
});
