import type { AssetProgress, AssetStatus } from "../vendor/code-kit/asset-store";
import { MODEL_SET_IDS } from "../core/model-sets";
import type { AssetSetId } from "../core/engine-manifest";

/** Laden, Abbrechen und Entfernen der Modellmengen (Plan 2, Aufgabe 12). Importiert `obsidian` nicht. Ein Laden zugleich; der Abbruch lässt die fertigen
 *  Dateien liegen (der Speicher lädt beim nächsten Mal nur den Rest), die Menge steht dann auf „teilweise“. */
export interface ModelsEngine {
  status(set: AssetSetId): Promise<AssetStatus>;
  download(sets: AssetSetId[], onProgress: (p: AssetProgress) => void, signal: AbortSignal): Promise<void>;
  remove(set: AssetSetId, keepAlive?: readonly AssetSetId[]): Promise<void>;
}

export type DownloadState =
  | { status: "idle" }
  | { status: "running"; setId: AssetSetId; done: number; total: number }
  | { status: "failed"; setId: AssetSetId; message: string };

/** `state`: Beginn, Ende, Fehler, Statuswechsel (die Oberfläche zeichnet Zeilen neu); `progress`: nur Bytezähler (die Oberfläche ändert Texte an Ort und Stelle). */
export type ModelsEvent = "state" | "progress";

export interface ModelsControllerDeps {
  engine(): ModelsEngine | null;
  setIds?: readonly AssetSetId[];
  /** Nach jedem Wechsel eines Mengen-Status (Laden fertig, abgebrochen, entfernt). */
  onStatusChanged?(): void;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class ModelsController {
  private readonly statuses = new Map<AssetSetId, AssetStatus>();
  private current: DownloadState = { status: "idle" };
  private abortController: AbortController | null = null;
  private readonly listeners = new Set<(e: ModelsEvent) => void>();
  private readonly setIds: readonly AssetSetId[];

  constructor(private readonly deps: ModelsControllerDeps) {
    this.setIds = deps.setIds ?? MODEL_SET_IDS;
  }

  subscribe(fn: (e: ModelsEvent) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private emit(e: ModelsEvent): void {
    for (const fn of this.listeners) {
      try { fn(e); } catch (err) { console.error("protocol-droid: a models subscriber failed", err); }
    }
  }

  state(): DownloadState { return this.current; }

  statusOf(id: AssetSetId): AssetStatus { return this.statuses.get(id) ?? "missing"; }

  /** Die Mengen aus `required`, die nicht vollständig geladen sind. Ohne Engine (iPhone) fehlen alle. */
  missing(required: readonly AssetSetId[]): AssetSetId[] {
    return required.filter((id) => this.statusOf(id) !== "complete");
  }

  private refreshSeq = 0;

  /** Fragt den Speicher (nicht den gemerkten Stand) und meldet, was sich geändert hat. Überholt ein neuerer Aufruf einen laufenden, zählt nur der neuere (sonst überschriebe die langsamere, ältere Antwort den frischen Stand). */
  async refresh(): Promise<void> {
    const seq = ++this.refreshSeq;
    const engine = this.deps.engine();
    const fresh = new Map<AssetSetId, AssetStatus>();
    for (const id of this.setIds) {
      let status: AssetStatus = "missing";
      if (engine !== null) {
        try { status = await engine.status(id); } catch { status = "missing"; }
      }
      fresh.set(id, status);
    }
    if (seq !== this.refreshSeq) return;
    let changed = false;
    for (const [id, status] of fresh) {
      if (this.statuses.get(id) !== status) { this.statuses.set(id, status); changed = true; }
    }
    if (changed) { this.emit("state"); this.deps.onStatusChanged?.(); }
  }

  /** Lädt die Mengen der Reihe nach; wiederholter Aufruf setzt nach Abbruch oder Fehler fort (der Speicher holt nur, was fehlt). Läuft schon ein Laden, tut der Aufruf nichts. */
  async download(ids: readonly AssetSetId[]): Promise<void> {
    const engine = this.deps.engine();
    if (engine === null || this.current.status === "running") return;
    const controller = new AbortController();
    this.abortController = controller;
    try {
      for (const id of ids) {
        if (controller.signal.aborted) break;
        if ((await engine.status(id)) === "complete") continue;
        this.current = { status: "running", setId: id, done: 0, total: 0 };
        this.emit("state");
        await engine.download([id], (p) => {
          this.current = { status: "running", setId: id, done: p.overallReceived, total: p.overallTotal };
          this.emit("progress");
        }, controller.signal);
      }
      this.current = { status: "idle" };
    } catch (e) {
      const setId = this.current.status === "running" ? this.current.setId : ids[0];
      this.current = controller.signal.aborted || (e instanceof DOMException && e.name === "AbortError") || setId === undefined
        ? { status: "idle" }
        : { status: "failed", setId, message: message(e) };
    } finally {
      this.abortController = null;
    }
    this.emit("state");
    await this.refresh();
    this.deps.onStatusChanged?.();
  }

  abort(): void {
    this.abortController?.abort();
  }

  async remove(id: AssetSetId): Promise<void> {
    const engine = this.deps.engine();
    if (engine === null || this.current.status === "running") return;
    await engine.remove(id, this.setIds.filter((other) => other !== id));
    if (this.current.status === "failed" && this.current.setId === id) this.current = { status: "idle" };
    this.statuses.delete(id);
    await this.refresh();
    this.emit("state");
    this.deps.onStatusChanged?.();
  }
}
