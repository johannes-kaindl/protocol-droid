import { describe, expect, it, vi } from "vitest";
import type { RequestUrlParam, RequestUrlResponse } from "obsidian";
import { makeFetchViaRequestUrl } from "../../src/obsidian/asset-transport";

// Der Transport des Asset-Stores über obsidian-kit `requestWithTimeout` (Divergenz „requestUrl mit Frist und Fehler als Wert“, Welle 39).
// Die Frist selbst prüft das Kit; hier steht, was der Asset-Store von ihr sieht: Response, Status ohne Körper, Wurf bei Frist und Netz, Abbruch vor und nach der Datei.

function res(status: number, bytes: number[] = []): RequestUrlResponse {
  const buf = new Uint8Array(bytes).buffer;
  return { status, headers: {}, arrayBuffer: buf, json: null, text: "" };
}

/** Zeitgeber, der erst auf `fire()` feuert. */
function fakeTimers(): { timers: { setTimeout(fn: () => void, ms: number): number; clearTimeout(id: number): void }; fire(): void } {
  const pending = new Map<number, () => void>();
  let next = 1;
  return {
    timers: {
      setTimeout: (fn) => { const id = next++; pending.set(id, fn); return id; },
      clearTimeout: (id) => { pending.delete(id); },
    },
    fire: () => { for (const fn of [...pending.values()]) fn(); pending.clear(); },
  };
}

const live = (): AbortSignal => new AbortController().signal;
/** Node kennt `window` nicht: jeder Fall bekommt einen eigenen Zeitgeber, der ohne `fire()` nie feuert. */
const quiet = () => fakeTimers().timers;

describe("makeFetchViaRequestUrl", () => {
  it("2xx: Response mit Körper und content-length; GET ohne Wurf bei Status", async () => {
    const request = vi.fn((_p: RequestUrlParam) => Promise.resolve(res(200, [1, 2, 3])));
    const r = await makeFetchViaRequestUrl({ request, timers: quiet() })("http://127.0.0.1/a.bin", { signal: live() });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-length")).toBe("3");
    expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([1, 2, 3]);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: "http://127.0.0.1/a.bin", method: "GET", throw: false }));
  });

  it("anderer Status: Response ohne Körper (der Asset-Store meldet ihn)", async () => {
    const r = await makeFetchViaRequestUrl({ request: () => Promise.resolve(res(404)), timers: quiet() })("u", { signal: live() });
    expect(r.status).toBe(404);
    expect(r.body).toBeNull();
  });

  it("Frist: wirft download timed out mit der URL", async () => {
    const t = fakeTimers();
    const p = makeFetchViaRequestUrl({ request: () => new Promise<RequestUrlResponse>(() => undefined), timers: t.timers, timeoutMs: 5 })("http://x/m.onnx", { signal: live() });
    t.fire();
    await expect(p).rejects.toThrow("download timed out: http://x/m.onnx");
  });

  it("Netzfehler: wirft mit der Meldung des Stacks", async () => {
    const p = makeFetchViaRequestUrl({ request: () => Promise.reject(new Error("net::ERR_CONNECTION_REFUSED")), timers: quiet() })("u", { signal: live() });
    await expect(p).rejects.toThrow("download failed: net::ERR_CONNECTION_REFUSED");
  });

  it("Abbruch vorher: AbortError, requestUrl wird nicht gerufen", async () => {
    const c = new AbortController();
    c.abort();
    const request = vi.fn(() => Promise.resolve(res(200)));
    await expect(makeFetchViaRequestUrl({ request, timers: quiet() })("u", { signal: c.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(request).not.toHaveBeenCalled();
  });

  it("Abbruch während der Datei: AbortError nach der Antwort", async () => {
    const c = new AbortController();
    const request = vi.fn(() => { c.abort(); return Promise.resolve(res(200, [9])); });
    await expect(makeFetchViaRequestUrl({ request, timers: quiet() })("u", { signal: c.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
});
