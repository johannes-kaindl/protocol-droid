// vendored from obsidian-kit@0.146.0, src/apps/protocol-droid/obsidian/session-notices.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { Notice } from "obsidian";
import { t } from "../strings";
import { errorText } from "./recording-panel";
import type { RecordingSession } from "./recording-session";
import { isRecordingState } from "./stage1-ui";
import type { SessionState } from "../core/session-machine";
import type { JobState } from "./transcribe-jobs";

interface Shown { hide(): void }

/** Eine Unterbrechung oder ein Fehler darf nicht nur im Panel stehen: auf dem iPhone gibt es keine Statusleiste, und das Panel ist meist zu.
 *  Beim Übergang nach `interrupted` und nach `failed` erscheint eine stehende Meldung (bis zum Antippen); sie verschwindet, wenn der Zustand sich wieder ändert.
 *  `make` ist für Tests austauschbar. Gibt die Abmeldung zurück. */
export function bindSessionNotices(
  session: Pick<RecordingSession, "subscribe">,
  opts: { onFailed(): void; make?: (text: string) => Shown },
): () => void {
  const make = opts.make ?? ((text: string): Shown => new Notice(text, 0));
  let prev = "idle";
  let shown: Shown | null = null;
  const off = session.subscribe((v) => {
    const state = v.model.state;
    if (state === prev) return;
    prev = state;
    shown?.hide();
    shown = null;
    if (state === "interrupted") shown = make(t("notice.interrupted"));
    else if (state === "failed") {
      shown = make(`${errorText(v.model.error) ?? t("error.unknown")} ${t("notice.failedHint")}`);
      opts.onFailed();
    }
  });
  return () => { off(); shown?.hide(); shown = null; };
}

/** Die Aufnahme hat Vorrang vor Stufe 1 (Review Focus 1): beginnt die Sitzung (nach `starting`), während ein Lauf rechnet, wird er abgebrochen und der Nutzer erfährt es.
 *  Der eine Ort für Panel, Befehl „Start/Stop“ und Stopp-und-Neustart nach der Automatik; die Sitzung kennt die Läufe nicht. Gibt die Abmeldung zurück. */
export function bindRecordingPriority(
  session: Pick<RecordingSession, "subscribe">,
  jobs: { current(): JobState | null; abort(): void },
  notify: (text: string) => void = (text) => { new Notice(text, 8000); },
): () => void {
  let prev: SessionState = "idle";
  return session.subscribe((v) => {
    const state = v.model.state;
    if (state === prev) return;
    const wasRecording = isRecordingState(prev);
    prev = state;
    if (wasRecording || (state !== "starting" && state !== "recording")) return;
    if (jobs.current() === null) return;
    notify(t("stage1.abortedForRecording"));
    jobs.abort();
  });
}
