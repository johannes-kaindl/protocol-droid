/** Netz-Protokoll über eine eigene CDP-Verbindung mit Sitzungen (Workers inklusive); Messtreiber und GUI-Smoke teilen es. */

export interface NetEintrag { sitzung: string; art: string; url: string; methode: string; zeit: number }

export class NetLog {
  readonly eintraege: NetEintrag[] = [];
  readonly sitzungen = new Map<string, string>(); // sessionId → "page" | "worker:<url>"
  private ws!: WebSocket;
  private nextId = 1;
  private readonly offen = new Map<number, (r: unknown) => void>();

  static async verbinde(port: number, vault: string): Promise<NetLog> {
    const liste = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; title: string; url: string; webSocketDebuggerUrl?: string }[];
    const seite = liste.find((t) => t.type === "page" && t.url.startsWith("app://obsidian.md") && t.title.toLowerCase().includes(vault.toLowerCase()) && t.webSocketDebuggerUrl);
    if (!seite?.webSocketDebuggerUrl) throw new Error("NetLog: kein Obsidian-Fenster gefunden");
    const log = new NetLog();
    log.ws = new WebSocket(seite.webSocketDebuggerUrl);
    await new Promise<void>((res, rej) => { log.ws.addEventListener("open", () => res(), { once: true }); log.ws.addEventListener("error", () => rej(new Error("NetLog: Verbindung fehlgeschlagen")), { once: true }); });
    log.ws.addEventListener("message", (e: MessageEvent) => log.eingang(JSON.parse(String(e.data)) as Record<string, unknown>));
    await log.sende("Network.enable");
    log.sitzungen.set("", "page");
    // Auto-Attach mit Warten: ein neuer Worker hält an, bis wir `Network` eingeschaltet haben — so geht keine frühe Anfrage verloren.
    await log.sende("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    return log;
  }

  /** Ausdruck in der Sitzung (Worker) auswerten. */
  async evaluate(sessionId: string, expression: string): Promise<unknown> {
    const r = (await this.sende("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId)) as { result?: { value?: unknown }; exceptionDetails?: { text?: string } } | undefined;
    if (r?.exceptionDetails) throw new Error(`Worker-Auswertung: ${r.exceptionDetails.text ?? "Ausnahme"}`);
    return r?.result?.value;
  }

  private sende(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.offen.set(id, resolve);
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  private eingang(m: Record<string, unknown>): void {
    if (typeof m.id === "number") { this.offen.get(m.id)?.(m.result); this.offen.delete(m.id); return; }
    const method = String(m.method ?? "");
    const sid = typeof m.sessionId === "string" ? m.sessionId : "";
    const params = (m.params ?? {}) as Record<string, unknown>;
    if (method === "Target.attachedToTarget") {
      const info = (params.targetInfo ?? {}) as { type?: string; url?: string };
      const neu = String(params.sessionId ?? "");
      this.sitzungen.set(neu, `${info.type ?? "?"}:${info.url ?? ""}`);
      void (async () => {
        await this.sende("Network.enable", {}, neu);
        await this.sende("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, neu);
        await this.sende("Runtime.runIfWaitingForDebugger", {}, neu);
      })();
      return;
    }
    if (method === "Network.webSocketCreated" || method === "Network.webTransportCreated") {
      this.eintraege.push({ sitzung: this.sitzungen.get(sid) ?? `?:${sid}`, art: method, url: String(params.url ?? ""), methode: method, zeit: Date.now() });
      return;
    }
    if (method === "Network.requestWillBeSent") {
      const req = (params.request ?? {}) as { url?: string; method?: string };
      this.eintraege.push({ sitzung: this.sitzungen.get(sid) ?? `?:${sid}`, art: "request", url: String(req.url ?? ""), methode: String(req.method ?? ""), zeit: Date.now() });
    }
  }

  close(): void { this.ws.close(); }
}
