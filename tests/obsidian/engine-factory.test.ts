import { beforeEach, describe, expect, it, vi } from "vitest";

const realAssetStoreDeps = vi.hoisted(() => vi.fn((_o: { baseUrl: string; cacheName: string; namespace: string; timeoutMs: number }) => ({})));
vi.mock("../../src/vendor/kit-obsidian/fetch-via-request-url", () => ({ realAssetStoreDeps }));

import { createEngineHost } from "../../src/obsidian/engine-factory";
import { ASSET_NAMESPACE, DEFAULT_ASSET_BASE, ENGINE_CACHE_NAME } from "../../src/core/engine-manifest";

// Die Regel selbst (nur http auf Loopback) prüft code-kit `loopback`; hier steht, dass `createEngineHost` sie vor `data.json` anwendet (Review P1 G1).
describe("createEngineHost: assetBaseUrl aus data.json", () => {
  beforeEach(() => realAssetStoreDeps.mockClear());

  it("nimmt Loopback an", () => {
    for (const ok of ["http://127.0.0.1:8765/assets", "http://localhost:1/assets/", "http://127.0.0.1"]) {
      createEngineHost(ok);
      expect(realAssetStoreDeps).toHaveBeenLastCalledWith(expect.objectContaining({ baseUrl: ok }));
    }
  });

  it("verwirft fremde Hosts, https, Userinfo-Tricks und leere Werte (Release-Pfad)", () => {
    for (const bad of [undefined, "", "https://evil.example/assets", "http://evil.example/", "http://127.0.0.1.evil.example/x", "http://127.0.0.1@evil.example/x", "https://127.0.0.1/x", "ftp://127.0.0.1/x"]) {
      createEngineHost(bad);
      expect(realAssetStoreDeps, String(bad)).toHaveBeenLastCalledWith(expect.objectContaining({ baseUrl: DEFAULT_ASSET_BASE }));
    }
  });

  it("reicht Cache-Name, Namespace und eine Frist je Datei an den Kit-Transport", () => {
    createEngineHost();
    expect(realAssetStoreDeps).toHaveBeenLastCalledWith(expect.objectContaining({ cacheName: ENGINE_CACHE_NAME, namespace: ASSET_NAMESPACE, timeoutMs: 15 * 60_000 }));
  });
});
