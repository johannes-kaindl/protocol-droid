import { describe, expect, it } from "vitest";
import { installNetworkGuard } from "../../src/worker/network-guard";

describe("network-guard", () => {
  it("fetch und xmlhttprequest werfen im worker-kontext", async () => {
    const scope: Record<string, unknown> = {
      fetch: () => Promise.resolve(new Response("x")),
      XMLHttpRequest: class {},
      WebSocket: class {},
      EventSource: class {},
      importScripts: () => undefined,
    };
    installNetworkGuard(scope);
    await expect((scope.fetch as (u: string) => Promise<Response>)("https://example.com/")).rejects.toThrow(/pd-worker: kein Netz/);
    expect(() => new (scope.XMLHttpRequest as new () => unknown)()).toThrow(/pd-worker: kein Netz/);
    expect(() => new (scope.WebSocket as new () => unknown)()).toThrow(/pd-worker: kein Netz/);
    expect(() => new (scope.EventSource as new () => unknown)()).toThrow(/pd-worker: kein Netz/);
    expect(() => (scope.importScripts as (u: string) => void)("https://x/y.js")).toThrow(/pd-worker: kein Netz/);
  });

  it("sperrt auch webtransport, verschachtelte worker und die node-zugänge require, process, module", () => {
    const scope: Record<string, unknown> = {
      WebTransport: class {}, Worker: class {}, SharedWorker: class {},
      require: () => "node", process: { versions: { node: "22" } }, module: {},
    };
    installNetworkGuard(scope);
    for (const n of ["WebTransport", "Worker", "SharedWorker"]) expect(() => new (scope[n] as new () => unknown)()).toThrow(/pd-worker: kein Netz/);
    expect(() => (scope.require as (m: string) => unknown)("node:https")).toThrow(/kein Netz \(require\)/);
    expect(scope.process).toBeUndefined();
    expect(scope.module).toBeUndefined();
    scope.process = { versions: {} };
    expect(scope.process).toBeUndefined();
  });

  it("die fehlermeldung nennt, was versucht wurde", async () => {
    const scope: Record<string, unknown> = { fetch: () => Promise.resolve(new Response("x")) };
    installNetworkGuard(scope);
    await expect((scope.fetch as (u: string) => Promise<Response>)("https://huggingface.co/a")).rejects.toThrow(/huggingface\.co/);
  });

  it("fehlende apis im scope werden nicht erfunden", () => {
    const scope: Record<string, unknown> = {};
    installNetworkGuard(scope);
    expect(Object.keys(scope)).toContain("fetch");
    expect(scope.WebSocket).toBeUndefined();
  });

  it("der wächter lässt sich nicht stillschweigend überschreiben: fetch bleibt gesperrt, auch wenn jemand zuweist", async () => {
    const scope: Record<string, unknown> = { fetch: () => Promise.resolve(new Response("x")) };
    installNetworkGuard(scope);
    scope.fetch = () => Promise.resolve(new Response("durch"));
    await expect((scope.fetch as (u: string) => Promise<Response>)("https://example.com/")).rejects.toThrow(/kein Netz/);
  });
});
