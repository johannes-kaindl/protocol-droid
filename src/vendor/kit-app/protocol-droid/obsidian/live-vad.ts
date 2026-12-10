// vendored from obsidian-kit@0.146.0, src/apps/protocol-droid/obsidian/live-vad.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { WorkerResponse } from "../core/worker-protocol";
import type { EngineHost } from "./engine-host";
import type { LiveText } from "./live-text";
import type { LiveVad } from "./recording-session";

/** Modell-VAD für die laufende Aufnahme (Plan 2, Aufgabe 10): bindet den Strom im Worker an die Sitzung. Aufgabe 11: derselbe Strom trägt den Live-Text (ein Strom je
 *  Aufnahme, nicht zwei). Importiert `obsidian` nicht. */
export interface LiveVadEnv {
  /** Desktop, VAD-Set geladen und mindestens eines von beiden gewünscht: Modell-VAD für die Qualitätsmessung oder Live-Text. */
  enabled(): boolean;
  /** Zählt das Sprachurteil für die Qualitätsmessung (Einstellung `modelVad`)? Vorgabe ja; ohne Zählen läuft der Strom nur für den Live-Text. */
  useVerdict?(): boolean;
  /** Live-Text; fehlt er oder ist er aus, ist der Strom nur das Sprachurteil. */
  text?: LiveText;
  engine(): Pick<EngineHost, "ensure" | "liveStart" | "liveFeed" | "liveStop"> & Partial<Pick<EngineHost, "liveWarm">> | null;
  /** Uhr in ms; dieselbe wie die der Sitzung (`deps.now().getTime()`). */
  now(): number;
  createContext(): AudioContext;
}

export function createLiveVad(env: LiveVadEnv): LiveVad {
  let verdict: { speech: boolean; at: number } | null = null;
  let generation = 0;
  let streaming = false;
  /** Audio-Uhr des Renderers: Samples, die an den Worker gegangen sind (16 kHz). */
  let sentSamples = 0;
  return {
    enabled: () => env.enabled(),
    createAudioContext: () => env.createContext(),
    start(opts) {
      const mine = ++generation;
      verdict = null;
      sentSamples = 0;
      const engine = env.engine();
      const text = env.text !== undefined && env.text.enabled() ? env.text : null;
      text?.begin({ keep: opts?.resume === true });
      if (engine === null) return;
      const onSpeech = (m: Extract<WorkerResponse, { type: "live-speech" }>): void => {
        verdict = { speech: m.speech, at: env.now() };
        text?.handleSpeech(m);
      };
      // Das Laden der Modelle darf die Aufnahme nicht aufhalten: bis der Strom steht, entscheidet das Energie-Gate.
      void engine.ensure(["runtime", "vad"]).then(() => {
        if (mine !== generation) return; // inzwischen beendet
        const asr = text?.asr() ?? null;
        if (text === null || asr === null) {
          engine.liveStart({ vad: true }, onSpeech);
          streaming = true;
          return;
        }
        // Das Live-Modell lädt für sich: scheitert es, läuft der Strom für das Sprachurteil trotzdem, und das Panel zeigt „Live-Text pausiert“.
        return engine.ensure([asr.set]).then(
          () => true,
          (e: unknown) => { text.fail(e); return false; },
        ).then((modelReady) => {
          if (mine !== generation) return;
          if (modelReady) engine.liveStart(asr.options, onSpeech, { onText: (m) => { text.handleText(m, sentSamples / 16000); }, onError: (e) => { text.fail(e); } });
          else engine.liveStart({ vad: true }, onSpeech);
          streaming = true;
        });
      }).catch((e: unknown) => {
        text?.fail(e);
        console.error("protocol-droid: model VAD could not start, the energy gate stays in charge", e);
      });
    },
    warm() {
      const asr = env.text !== undefined && env.text.enabled() ? env.text.asr() : null;
      const engine = env.engine();
      if (asr === null || engine?.liveWarm === undefined) return;
      engine.liveWarm(asr.set, asr.options).catch((e: unknown) => { console.warn("protocol-droid: live model warm-up skipped", e); });
    },
    unavailable(reason) {
      env.text?.fail(new Error(reason));
    },
    feed(block) {
      if (!streaming) return;
      sentSamples += block.length;
      env.engine()?.liveFeed(block);
    },
    stop() {
      generation++;
      verdict = null;
      env.text?.end();
      if (streaming) { streaming = false; env.engine()?.liveStop(); }
    },
    verdict: () => (env.useVerdict?.() === false ? null : verdict),
  };
}
