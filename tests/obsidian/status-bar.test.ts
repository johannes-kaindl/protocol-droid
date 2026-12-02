import { afterEach, describe, expect, it, vi } from "vitest";
import { ToggleComponent, makeFakeApp, makeFakeEl } from "../vendor/kit/obsidian-mock";
import { setLang } from "../../src/vendor/code-kit/i18n";
import { formatElapsed } from "../../src/vendor/code-kit/elapsed";
import { t } from "../../src/i18n/strings";
import { bindStatusBar } from "../../src/obsidian/status-bar";
import { DEFAULT_SETTINGS } from "../../src/main";
import { ProtocolDroidSettingTab } from "../../src/obsidian/settings-tab";
import { renderSettingDefinitions } from "../../src/vendor/kit-obsidian/settings_walker";
import type { RecordingSession } from "../../src/obsidian/recording-session";

type El = { remove(): void; className: string; style: { display?: string }; querySelector(s: string): { textContent: string } | null; querySelectorAll(s: string): unknown[]; click(): void };

/** Eine Sitzung, die nur `subscribe` kann; `push` meldet einen Zustand wie die echte. */
function fakeSession(): { session: RecordingSession; push(state: string, elapsedMs: number): void; subscribers: number } {
  const fns = new Set<(v: unknown) => void>();
  const out = {
    session: { subscribe: (fn: (v: unknown) => void) => { fns.add(fn); return () => { fns.delete(fn); }; } } as unknown as RecordingSession,
    push: (state: string, elapsedMs: number) => { for (const fn of [...fns]) fn({ model: { state, elapsedMs }, quality: null }); },
    get subscribers() { return fns.size; },
  };
  return out;
}

/** Der Wirt, der `addStatusBarItem` des Plugins ersetzt: hält fest, welche Einträge gerade in der Leiste stehen. */
function fakeHost(): { host: { addStatusBarItem(): HTMLElement }; bar: El[] } {
  const bar: El[] = [];
  return {
    bar,
    host: {
      addStatusBarItem: () => {
        const el = makeFakeEl() as El;
        const remove = el.remove.bind(el);
        el.remove = () => { remove(); const i = bar.indexOf(el); if (i >= 0) bar.splice(i, 1); };
        bar.push(el);
        return el as unknown as HTMLElement;
      },
    },
  };
}

const shown = (el: El): boolean => el.style.display !== "none" && !el.className.split(" ").includes("is-hidden");

describe("Statusleiste (Kit-Baustein createStatusBarItem)", () => {
  afterEach(() => { setLang("en"); });

  it("zeigt Icon und Zeit während der Aufnahme und blendet den Eintrag danach aus", () => {
    const { host, bar } = fakeHost();
    const s = fakeSession();
    bindStatusBar(host, true, s.session, () => undefined);
    expect(bar).toHaveLength(1);
    expect(shown(bar[0] as El)).toBe(false);

    s.push("recording", 754_000);
    expect(shown(bar[0] as El)).toBe(true);
    expect(bar[0]?.className).toContain("pd-statusbar");
    expect(bar[0]?.querySelector(".pd-statusbar-text")?.textContent).toBe(t("statusbar.recording", formatElapsed(754_000)));
    expect(bar[0]?.querySelector(".pd-statusbar-icon")).not.toBeNull();

    s.push("paused", 760_000);
    expect(bar[0]?.querySelector(".pd-statusbar-text")?.textContent).toBe(t("statusbar.paused", formatElapsed(760_000)));
    expect(bar[0]?.querySelectorAll(".pd-statusbar-text")).toHaveLength(1); // kein zweites Span je Takt

    s.push("idle", 0);
    expect(shown(bar[0] as El)).toBe(false);
  });

  it("der Klick öffnet die Ansicht", () => {
    const { host, bar } = fakeHost();
    const s = fakeSession();
    const open = vi.fn();
    bindStatusBar(host, true, s.session, open);
    s.push("recording", 1000);
    (bar[0] as El).click();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("Schalter aus: kein Eintrag in der Leiste, auch nicht während der Aufnahme; Schalter an: der Eintrag trägt den laufenden Stand", () => {
    const { host, bar } = fakeHost();
    const s = fakeSession();
    const open = vi.fn();
    const b = bindStatusBar(host, false, s.session, open);
    expect(bar).toHaveLength(0);
    s.push("recording", 61_000);
    expect(bar).toHaveLength(0);

    b.item.setVisible(true);
    expect(bar).toHaveLength(1);
    expect(shown(bar[0] as El)).toBe(true);
    expect(bar[0]?.querySelector(".pd-statusbar-text")?.textContent).toBe(t("statusbar.recording", formatElapsed(61_000)));
    (bar[0] as El).click(); // der neu angelegte Eintrag ist verdrahtet
    expect(open).toHaveBeenCalledTimes(1);

    b.item.setVisible(false);
    expect(bar).toHaveLength(0);
    s.push("recording", 62_000); // läuft weiter, ohne Eintrag anzulegen
    expect(bar).toHaveLength(0);
  });

  it("off() meldet die Sitzung ab und hängt den Eintrag aus", () => {
    const { host, bar } = fakeHost();
    const s = fakeSession();
    const b = bindStatusBar(host, true, s.session, () => undefined);
    expect(s.subscribers).toBe(1);
    b.off();
    expect(s.subscribers).toBe(0);
    expect(bar).toHaveLength(0);
  });
});

describe("Einstellung showStatusBar", () => {
  afterEach(() => { setLang("en"); });

  function tabWith(settings = { ...DEFAULT_SETTINGS }): { tab: ProtocolDroidSettingTab; settings: typeof DEFAULT_SETTINGS; calls: boolean[]; saved: number } {
    const calls: boolean[] = [];
    const state = { saved: 0 };
    const tab = new ProtocolDroidSettingTab(makeFakeApp(), {} as never, {
      settings,
      saveSettings: async () => { state.saved++; },
      listDevices: async () => [],
      setStatusBarVisible: (on) => { calls.push(on); },
    });
    return { tab, settings, calls, get saved() { return state.saved; } };
  }

  it("Standard ist an, und die Zeile steht in der Gruppe Aufnahme", () => {
    expect(DEFAULT_SETTINGS.showStatusBar).toBe(true);
    const { tab } = tabWith();
    const names = JSON.stringify((tab.getSettingDefinitions() as unknown as { items?: { name?: string }[] }[]).flatMap((d) => d.items ?? []).map((i) => i.name));
    expect(names).toContain("Status bar");
  });

  it("Umlegen schreibt den Wert, legt den Eintrag um und speichert", async () => {
    const h = tabWith();
    const box = makeFakeEl();
    const app = makeFakeApp();
    renderSettingDefinitions(box, h.tab.getSettingDefinitions(), h.tab as never, app);
    type Found = { __setting: { nameValue: string; components: unknown[] } };
    const row = (box as unknown as { querySelectorAll(s: string): Found[] }).querySelectorAll(".setting-item").find((e) => e.__setting.nameValue === "Status bar");
    expect(row).toBeDefined();
    const toggle = row?.__setting.components.find((c): c is ToggleComponent => c instanceof ToggleComponent);
    expect(toggle?.getValue()).toBe(true);
    await toggle?.onChangeCB?.(false);
    expect(h.settings.showStatusBar).toBe(false);
    expect(h.calls).toEqual([false]);
    expect(h.saved).toBe(1);
  });
});
