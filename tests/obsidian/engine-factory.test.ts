import { beforeEach, describe, expect, it, vi } from "vitest";

const realStoreDeps = vi.hoisted(() => vi.fn(() => ({})));
vi.mock("../../src/obsidian/asset-transport", () => ({ realStoreDeps }));

import { createEngineHost } from "../../src/obsidian/engine-factory";

// Die Regel selbst (nur http auf Loopback) prüft code-kit `loopback`; hier steht, dass `createEngineHost` sie vor `data.json` anwendet (Review P1 G1).
describe("createEngineHost: assetBaseUrl aus data.json", () => {
  beforeEach(() => realStoreDeps.mockClear());

  it("nimmt Loopback an", () => {
    for (const ok of ["http://127.0.0.1:8765/assets", "http://localhost:1/assets/", "http://127.0.0.1"]) {
      createEngineHost(ok);
      expect(realStoreDeps).toHaveBeenLastCalledWith(ok);
    }
  });

  it("verwirft fremde Hosts, https, Userinfo-Tricks und leere Werte (Release-Pfad)", () => {
    for (const bad of [undefined, "", "https://evil.example/assets", "http://evil.example/", "http://127.0.0.1.evil.example/x", "http://127.0.0.1@evil.example/x", "https://127.0.0.1/x", "ftp://127.0.0.1/x"]) {
      createEngineHost(bad);
      expect(realStoreDeps, String(bad)).toHaveBeenLastCalledWith(undefined);
    }
  });
});
