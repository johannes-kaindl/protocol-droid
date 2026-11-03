import type { WorkerResponse } from "../core/worker-protocol";
import type { EngineHost } from "./engine-host";
import type { LiveVad } from "./recording-session";

/** Modell-VAD für die laufende Aufnahme (Plan 2, Aufgabe 10): bindet den Strom im Worker an die Sitzung. Importiert `obsidian` nicht. */
export interface LiveVadEnv {
  /** Desktop, Einstellung an und das VAD-Set geladen. */
  enabled(): boolean;
  engine(): Pick<EngineHost, "ensure" | "liveStart" | "liveFeed" | "liveStop"> | null;
  /** Uhr in ms; dieselbe wie die der Sitzung (`deps.now().getTime()`). */
  now(): number;
  createContext(): AudioContext;
}

export function createLiveVad(env: LiveVadEnv): LiveVad {
  let verdict: { speech: boolean; at: number } | null = null;
  let generation = 0;
  let streaming = false;
  return {
    enabled: () => env.enabled(),
    createAudioContext: () => env.createContext(),
    start() {
      const mine = ++generation;
      verdict = null;
      const engine = env.engine();
      if (engine === null) return;
      // Das Laden der Modelle darf die Aufnahme nicht aufhalten: bis der Strom steht, entscheidet das Energie-Gate.
      void engine.ensure(["runtime", "vad"]).then(() => {
        if (mine !== generation) return; // inzwischen beendet
        engine.liveStart({ vad: true }, (m: Extract<WorkerResponse, { type: "live-speech" }>) => { verdict = { speech: m.speech, at: env.now() }; });
        streaming = true;
      }).catch((e: unknown) => { console.error("protocol-droid: model VAD could not start, the energy gate stays in charge", e); });
    },
    feed(block) {
      if (streaming) env.engine()?.liveFeed(block);
    },
    stop() {
      generation++;
      verdict = null;
      if (streaming) { streaming = false; env.engine()?.liveStop(); }
    },
    verdict: () => verdict,
  };
}
