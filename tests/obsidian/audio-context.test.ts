import { describe, expect, it, vi } from "vitest";
import { createContext16k } from "../../src/obsidian/audio-context";

describe("createContext16k", () => {
  it("nimmt 16 kHz, wenn der Browser sie zulässt", () => {
    const seen: unknown[] = [];
    class Ctx { constructor(opts?: { sampleRate: number }) { seen.push(opts); } }
    createContext16k(Ctx);
    expect(seen).toEqual([{ sampleRate: 16000 }]);
  });
  it("fällt auf den Standardkontext zurück, statt die Aufnahme scheitern zu lassen", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const seen: unknown[] = [];
    class Ctx { constructor(opts?: { sampleRate: number }) { seen.push(opts); if (opts !== undefined) throw new Error("NotSupportedError"); } }
    expect(createContext16k(Ctx)).toBeInstanceOf(Ctx);
    expect(seen).toEqual([{ sampleRate: 16000 }, undefined]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
  it("scheitert auch der Standardkontext, kommt der Fehler an (der Rekorder meldet ihn als failed)", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    class Ctx { constructor() { throw new Error("no audio"); } }
    expect(() => createContext16k(Ctx)).toThrow("no audio");
  });
});
