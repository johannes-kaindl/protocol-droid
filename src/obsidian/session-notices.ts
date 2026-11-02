import { Notice } from "obsidian";
import { t } from "../i18n/strings";
import { errorText } from "./recording-panel";
import type { RecordingSession } from "./recording-session";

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
