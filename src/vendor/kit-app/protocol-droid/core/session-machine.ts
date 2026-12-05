// vendored from obsidian-kit@0.126.0, src/apps/protocol-droid/core/session-machine.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { JournalEventKind } from "../../../code-kit/chunk-journal";

/** Reiner Zustandsautomat der Aufnahme: kennt keine APIs, nur Eingaben und Effekte. Task 9 verdrahtet ihn mit Rekorder, Journal und Vault.
 *  Jede Eingabe, die in einem Zustand nicht vorgesehen ist, ist wirkungslos (Modell unverändert, keine Effekte). */
export type SessionState = "idle" | "starting" | "recording" | "paused" | "interrupted" | "finalizing" | "done" | "failed";

export type SessionInput =
  | { type: "start" }
  | { type: "started"; mimeType: string }
  | { type: "start-failed"; reason: string }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "track-ended" }
  | { type: "write-failed"; reason: string }
  | { type: "stop" }
  | { type: "finalized" }
  | { type: "finalize-failed"; reason: string }
  | { type: "unload" };

export interface SessionModel {
  state: SessionState;
  elapsedMs: number;
  /** 0 vor dem ersten `started`; danach die Nummer des laufenden Segments. Unterscheidet Erststart (0) von Fortsetzen (≥ 1). */
  segment: number;
  /** Grund unverändert aus der Eingabe; die Übersetzung in Nutzertext macht die Oberfläche. */
  error: string | null;
}

export type SessionJournalKind = Extract<JournalEventKind, "start" | "pause" | "resume" | "interrupted" | "segment" | "stop">;

export type SessionEffect =
  | { type: "open-recorder" }
  | { type: "pause-recorder" }
  | { type: "resume-recorder" }
  | { type: "close-recorder" }
  | { type: "journal-event"; kind: SessionJournalKind }
  | { type: "finalize" }
  | { type: "show-error"; reason: string };

export interface SessionStep {
  model: SessionModel;
  effects: SessionEffect[];
}

export function initialSession(): SessionModel {
  return { state: "idle", elapsedMs: 0, segment: 0, error: null };
}

const journal = (kind: SessionJournalKind): SessionEffect => ({ type: "journal-event", kind });
const unchanged = (m: SessionModel, effects: SessionEffect[] = []): SessionStep => ({ model: m, effects });
const to = (m: SessionModel, state: SessionState, patch: Partial<SessionModel> = {}): SessionModel => ({ ...m, ...patch, state });

export function reduceSession(m: SessionModel, input: SessionInput): SessionStep {
  const s = m.state;
  switch (input.type) {
    case "start":
      if (s === "idle" || s === "done" || s === "failed") {
        return { model: { state: "starting", elapsedMs: 0, segment: 0, error: null }, effects: [{ type: "open-recorder" }] };
      }
      return unchanged(m); // Doppelstart (Review Focus 5)

    case "started":
      if (s !== "starting") return unchanged(m, [{ type: "close-recorder" }]); // verirrtes Handle schließen
      return m.segment === 0
        ? { model: to(m, "recording", { segment: 1 }), effects: [journal("start"), journal("segment")] }
        : { model: to(m, "recording", { segment: m.segment + 1 }), effects: [journal("segment")] };

    case "start-failed":
      if (s !== "starting") return unchanged(m);
      return {
        // Beim ersten Start ist nichts da, das man fortsetzen könnte; beim Fortsetzen bleibt die Aufnahme unterbrochen.
        model: to(m, m.segment === 0 ? "failed" : "interrupted", { error: input.reason }),
        effects: [{ type: "show-error", reason: input.reason }],
      };

    case "pause":
      return s === "recording" ? { model: to(m, "paused"), effects: [{ type: "pause-recorder" }, journal("pause")] } : unchanged(m);

    case "resume":
      if (s === "paused") return { model: to(m, "recording"), effects: [{ type: "resume-recorder" }, journal("resume")] };
      if (s === "interrupted") return { model: to(m, "starting", { error: null }), effects: [{ type: "open-recorder" }] };
      return unchanged(m);

    case "track-ended":
      // Der Rekorder hat sich selbst beendet: kein close-recorder.
      return s === "recording" || s === "paused" ? { model: to(m, "interrupted"), effects: [journal("interrupted")] } : unchanged(m);

    case "write-failed":
      if (s !== "recording" && s !== "paused" && s !== "interrupted") return unchanged(m);
      return {
        model: to(m, "failed", { error: input.reason }),
        effects: [
          ...(s === "interrupted" ? [] : [{ type: "close-recorder" } as const]),
          { type: "show-error", reason: input.reason },
          { type: "finalize" },
        ],
      };

    case "stop":
      if (s === "recording" || s === "paused") {
        return { model: to(m, "finalizing"), effects: [{ type: "close-recorder" }, journal("stop"), { type: "finalize" }] };
      }
      if (s === "interrupted") return { model: to(m, "finalizing"), effects: [journal("stop"), { type: "finalize" }] };
      // Erster Start: verwerfen, nichts ist angelegt. Fortsetzen (segment ≥ 1): Segment 1 liegt im Journal und wird abgeschlossen.
      if (s === "starting") {
        return m.segment === 0
          ? { model: to(m, "idle"), effects: [] }
          : { model: to(m, "finalizing"), effects: [journal("stop"), { type: "finalize" }] };
      }
      return unchanged(m);

    case "finalized":
      return s === "finalizing" ? { model: to(m, "done"), effects: [] } : unchanged(m);

    case "finalize-failed":
      // Zusammensetzen scheitert (oder war leer): die Teile bleiben auf der Platte, der Fehler ist sichtbar, nichts hängt in finalizing.
      return s === "finalizing"
        ? { model: to(m, "failed", { error: input.reason }), effects: [{ type: "show-error", reason: input.reason }] }
        : unchanged(m);

    case "unload":
      // Kein finalize: das Journal bleibt auf der Platte und wird beim nächsten Laden zur Wiederherstellung angeboten.
      if (s === "recording" || s === "paused") return { model: to(m, "idle"), effects: [{ type: "close-recorder" }, journal("stop")] };
      if (s === "interrupted") return { model: to(m, "idle"), effects: [journal("stop")] };
      if (s === "starting") return { model: to(m, "idle"), effects: m.segment === 0 ? [] : [journal("stop")] };
      return unchanged(m);
  }
}

/** Zählt nur in `recording`; negative oder nicht-endliche Werte werden ignoriert. */
export function tick(m: SessionModel, dtMs: number): SessionModel {
  if (m.state !== "recording" || !Number.isFinite(dtMs) || dtMs < 0) return m;
  return { ...m, elapsedMs: m.elapsedMs + dtMs };
}
