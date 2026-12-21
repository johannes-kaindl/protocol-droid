/** Netz-Protokoll über die CDP-Brücke (`tools/obsidian-cdp/`) mit Sitzungen (Workers inklusive); Messtreiber und GUI-Smoke teilen es. */

import { Cdp } from "../../../tools/obsidian-cdp/cdp.js";

export interface NetEintrag { sitzung: string; art: string; url: string; methode: string; zeit: number }

export class NetLog {
  readonly eintraege: NetEintrag[] = [];
  /** Schritte, die eine Sitzung ablehnte (Befund, kein Abbruch). */
  readonly fehler: string[] = [];
  readonly sitzungen = new Map<string, string>(); // sessionId → "page" | "worker:<url>"
  private constructor(private readonly cdp: Cdp) {}

  static async verbinde(port: number, vault: string): Promise<NetLog> {
    const log = new NetLog(await Cdp.attach(port, vault));
    log.sitzungen.set("", "page");
    log.hoere();
    await log.cdp.send("Network.enable");
    // Auto-Attach mit Warten: ein neuer Worker hält an, bis wir `Network` eingeschaltet haben — so geht keine frühe Anfrage verloren.
    await log.cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    return log;
  }

  /** Ausdruck in der Sitzung (Worker) auswerten. */
  async evaluate(sessionId: string, expression: string): Promise<unknown> {
    const r = await this.cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.result?.exceptionDetails) throw new Error(`Worker-Auswertung: ${r.result.exceptionDetails.text ?? "Ausnahme"}`);
    return r.result?.result?.value;
  }

  private hoere(): void {
    this.cdp.on("Target.attachedToTarget", (p) => {
      const params = p as { sessionId?: string; targetInfo?: { type?: string; url?: string } };
      const neu = String(params.sessionId ?? "");
      this.sitzungen.set(neu, `${params.targetInfo?.type ?? "?"}:${params.targetInfo?.url ?? ""}`);
      // Jeder Schritt einzeln und tolerant: eine Sitzung, die `Network` oder verschachteltes Auto-Attach nicht kennt (Meldung „wasn't found“, gemessen 2026-11-12),
      // darf weder das Skript per unbehandelter Ablehnung beenden noch den Worker angehalten lassen; fortgesetzt wird immer.
      void (async () => {
        const versuche: [string, Record<string, unknown>][] = [
          ["Network.enable", {}],
          ["Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }],
          ["Runtime.runIfWaitingForDebugger", {}],
        ];
        for (const [methode, args] of versuche) {
          await this.cdp.send(methode, args, neu).catch((e: unknown) => {
            this.fehler.push(`${this.sitzungen.get(neu) ?? neu}: ${methode}: ${e instanceof Error ? e.message : String(e)}`);
          });
        }
      })();
    });
    for (const art of ["Network.webSocketCreated", "Network.webTransportCreated"]) {
      this.cdp.on(art, (p, sid) => {
        this.eintraege.push({ sitzung: this.sitzungen.get(sid ?? "") ?? `?:${sid ?? ""}`, art, url: String((p as { url?: string }).url ?? ""), methode: art, zeit: Date.now() });
      });
    }
    this.cdp.on("Network.requestWillBeSent", (p, sid) => {
      const req = ((p as { request?: { url?: string; method?: string } }).request ?? {});
      this.eintraege.push({ sitzung: this.sitzungen.get(sid ?? "") ?? `?:${sid ?? ""}`, art: "request", url: String(req.url ?? ""), methode: String(req.method ?? ""), zeit: Date.now() });
    });
  }

  close(): void { this.cdp.close(); }
}
