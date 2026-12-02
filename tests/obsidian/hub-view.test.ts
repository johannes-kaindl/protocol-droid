import { describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { activateView, VIEW_TYPE_PROTOCOL_DROID } from "../../src/obsidian/hub-view";

function fakeApp(existing: unknown[]) {
  const leaf = { setViewState: vi.fn(async () => undefined) };
  const workspace = { getLeavesOfType: vi.fn(() => existing), getRightLeaf: vi.fn(() => leaf), getLeftLeaf: vi.fn(() => null), getLeaf: vi.fn(), revealLeaf: vi.fn(async () => undefined) };
  return { app: { workspace } as unknown as App, workspace, leaf };
}

describe("activateView", () => {
  it("legt die Ansicht in der rechten Seitenleiste an und deckt sie auf", async () => {
    const f = fakeApp([]);
    await activateView(f.app);
    expect(f.leaf.setViewState).toHaveBeenCalledWith({ type: VIEW_TYPE_PROTOCOL_DROID, active: true });
    expect(f.workspace.revealLeaf).toHaveBeenCalledWith(f.leaf);
  });

  it("deckt eine vorhandene Ansicht nur auf, ohne sie neu zu setzen", async () => {
    const old = { id: "old" };
    const f = fakeApp([old]);
    await activateView(f.app);
    expect(f.workspace.getRightLeaf).not.toHaveBeenCalled();
    expect(f.workspace.revealLeaf).toHaveBeenCalledWith(old);
  });
});
