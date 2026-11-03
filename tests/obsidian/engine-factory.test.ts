import { describe, expect, it } from "vitest";
import { acceptedAssetBase } from "../../src/obsidian/engine-factory";

describe("acceptedAssetBase", () => {
  it("nimmt nur loopback an", () => {
    expect(acceptedAssetBase("http://127.0.0.1:8765/assets")).toBe("http://127.0.0.1:8765/assets");
    expect(acceptedAssetBase("http://localhost:1/assets/")).toBe("http://localhost:1/assets");
    expect(acceptedAssetBase("http://127.0.0.1")).toBe("http://127.0.0.1");
  });

  it("verwirft fremde hosts, https, userinfo-tricks und leere werte", () => {
    for (const bad of [undefined, "", "https://evil.example/assets", "http://evil.example/", "http://127.0.0.1.evil.example/x", "http://127.0.0.1@evil.example/x", "https://127.0.0.1/x", "ftp://127.0.0.1/x"]) {
      expect(acceptedAssetBase(bad), String(bad)).toBeUndefined();
    }
  });
});
