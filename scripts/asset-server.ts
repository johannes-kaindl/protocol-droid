/** Asset-Server für Messung und Smoke: nur Loopback, nur `dist-assets` plus eine Kontrolldatei. */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { cwd } from "node:process";

const REPO_ROOT = cwd();

export function starteServer(): Promise<{ base: string; anfragen: string[]; schliesse(): void }> {
  const anfragen: string[] = [];
  const server = createServer((req, res) => {
    const url = (req.url ?? "/").split("?")[0] ?? "/";
    anfragen.push(url);
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (url === "/kontrolle.mjs") { res.setHeader("Content-Type", "text/javascript"); res.end("export default 1;\n"); return; }
    try {
      const name = decodeURIComponent(url.replace(/^\/assets\//, ""));
      if (name.includes("/") || name.includes("..")) throw new Error("pfad");
      const body = readFileSync(join(REPO_ROOT, "dist-assets", name));
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Length", body.length);
      res.end(body);
    } catch {
      res.statusCode = 404;
      res.end("nicht gefunden");
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      resolve({ base: `http://127.0.0.1:${port}`, anfragen, schliesse: () => { server.close(); } });
    });
  });
}
