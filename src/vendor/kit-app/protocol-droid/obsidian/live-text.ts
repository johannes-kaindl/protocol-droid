// vendored from obsidian-kit@0.127.0, src/apps/protocol-droid/obsidian/live-text.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { asrModel, type AssetSetId } from "../core/engine-manifest";
import type { LiveOptions, WorkerResponse } from "../core/worker-protocol";
import { errorMessage } from "../../../code-kit/error-message";

/** Live-Text während der Aufnahme (Plan 2, Aufgabe 11): hält den flüchtigen Text für das Panel. Der Strom selbst gehört `createLiveVad` (ein Strom je Aufnahme, nicht zwei);
 *  dieses Stück bekommt dessen Antworten und die Entscheidung, ob es überhaupt läuft. Der Text wird nie gespeichert und beginnt mit jeder Aufnahme neu. Importiert `obsidian` nicht. */
export interface LiveTextEnv {
  /** Desktop, Einstellung an, VAD-Set und Live-Modell geladen. Sonst bleibt der Bereich ausgeblendet. */
  enabled(): boolean;
  /** Menge des Live-Modells (`asr-base`, `asr-small`). */
  model(): AssetSetId;
  /** `de`, `en` oder `auto`. */
  language(): string;
}

export interface LiveTextState {
  /** Die fertigen Phrasen, durch Leerzeichen verbunden. */
  text: string;
  /** Eine Phrase läuft oder wird gerade erkannt. */
  pending: boolean;
  /** Der Worker ist ausgefallen oder die Erkennung gescheitert; die Aufnahme läuft weiter. */
  paused: boolean;
  /** Warum der Live-Text fehlt (Meldung des Fehlers, gekürzt); `null`, solange er läuft. */
  reason: string | null;
  /** Der Bereich darf erscheinen (Desktop, Einstellung, Modelle geladen). */
  visible: boolean;
}

/** Eine fertige Phrase mit den Zeiten der Audio-Uhr des Workers (Sekunden gefütterten Audios). Für die Messung; das Panel braucht sie nicht. */
export interface LivePhrase { text: string; startSec: number; endSec: number; readyAudioSec: number; /** Audio-Uhr des Renderers beim Eintreffen: an den Worker gelieferte Samples / 16000. Schließt den Rückstand eines blockierten Workers ein (`readyAudioSec` zählt nur, was der Worker schon verarbeitet hat). */ arrivedSec: number; /** Phrasen, die der Worker bis dahin verworfen hat (Rückstand). */ skipped: number }

export interface LiveText {
  subscribe(fn: (s: LiveTextState) => void): () => void;
  state(): LiveTextState;
  phrases(): readonly LivePhrase[];
  /** Soll in dieser Aufnahme Live-Text laufen? */
  enabled(): boolean;
  /** Menge, die vor dem Start geladen sein muss, und die Optionen für `live-start`; `null`, wenn das Modell unbekannt ist. */
  asr(): { set: AssetSetId; options: LiveOptions } | null;
  /** Neue Aufnahme: der Text beginnt leer. Mit `keep` (Fortsetzen derselben Aufnahme nach einer Unterbrechung) bleiben die fertigen Phrasen stehen, Pause und Fehler werden zurückgesetzt. */
  begin(opts?: { keep: boolean }): void;
  /** Ende der Aufnahme: nichts läuft mehr, der Text bleibt bis zur nächsten stehen. */
  end(): void;
  handleSpeech(m: Extract<WorkerResponse, { type: "live-speech" }>): void;
  handleText(m: Extract<WorkerResponse, { type: "live-text" }>, arrivedSec?: number): void;
  /** Worker oder Erkennung ausgefallen: das Panel zeigt „Live-Text pausiert“. */
  fail(e: unknown): void;
}

export function createLiveText(env: LiveTextEnv): LiveText {
  const subs = new Set<(s: LiveTextState) => void>();
  const phrases: LivePhrase[] = [];
  let text = "";
  let pending = false;
  let paused = false;
  let reason: string | null = null;

  const state = (): LiveTextState => ({ text, pending, paused, reason, visible: env.enabled() });
  const emit = (): void => {
    const s = state();
    for (const fn of [...subs]) {
      try { fn(s); } catch (e) { console.error("protocol-droid: a live text subscriber failed", e); }
    }
  };

  return {
    subscribe(fn) {
      subs.add(fn);
      try { fn(state()); } catch (e) { console.error("protocol-droid: a live text subscriber failed", e); }
      return () => { subs.delete(fn); };
    },
    state,
    phrases: () => phrases,
    enabled: () => env.enabled(),
    asr() {
      const m = asrModel(env.model());
      const device = m?.devices[0];
      if (m === undefined || device === undefined) return null;
      return { set: m.id, options: { vad: true, model: m.id, device, language: env.language(), modelId: m.modelId, dtype: m.dtype } };
    },
    begin(opts) {
      if (opts?.keep !== true) {
        phrases.length = 0;
        text = "";
      }
      pending = false;
      paused = false;
      reason = null;
      emit();
    },
    end() {
      if (!pending) return;
      pending = false;
      emit();
    },
    handleSpeech(m) {
      if (paused) return;
      const next = m.pending ?? m.speech;
      if (next === pending) return;
      pending = next;
      emit();
    },
    handleText(m, arrivedSec) {
      if (paused) return;
      if (m.text !== "") {
        phrases.push({ text: m.text, startSec: m.phraseStartSec, endSec: m.phraseEndSec, readyAudioSec: m.readyAudioSec, arrivedSec: arrivedSec ?? m.readyAudioSec, skipped: m.skipped ?? 0 });
        text = phrases.map((p) => p.text).join(" ");
      }
      pending = m.pending ?? false;
      emit();
    },
    fail(e) {
      console.error("protocol-droid: live text stopped, the recording goes on", e);
      paused = true;
      reason = errorMessage(e).slice(0, 120);
      pending = false;
      emit();
    },
  };
}
