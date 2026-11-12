// Fortschritt der Spracherkennung (Task „Fortschritt der Spracherkennung meldet nichts“, Messung 2026-11-12): `chunk_callback` kommt in transformers.js 4.3.2
// nirgends vor (0 Aufrufe auf 63 s Audio mit drei Fenstern); `streamer.end()` feuert je Suchlauf der Zeitstempel-Schleife (5 Aufrufe für 3 Fenster), taugt also nicht.
// Die Pipeline ruft `model.generate` genau einmal je Fenster auf (3 Aufrufe für 3 Fenster, gemessen mit `onnx-community/whisper-base`). Dieser Haken zählt diese Aufrufe.
export interface GenerateModel { generate(args: unknown): Promise<unknown> }

/** Hängt sich vor `model.generate` und meldet nach jedem fertigen Fenster `onProgress(done, total)`; vor jedem Fenster prüft er `isCancelled` (wirft `cancelled`).
 *  Gibt die Rücknahme zurück. Hat das Modell kein `generate` (Bibliothek geändert), tut er nichts und meldet es über den Rückgabewert `null`. */
export function trackWindows(model: Partial<GenerateModel> | undefined, total: number, onProgress: (done: number, total: number) => void, isCancelled: () => boolean): (() => void) | null {
  if (model === undefined || typeof model.generate !== "function") return null;
  const original = model.generate;
  let done = 0;
  model.generate = async (args: unknown): Promise<unknown> => {
    if (isCancelled()) throw new Error("cancelled");
    const out = await original.call(model, args);
    done = Math.min(total, done + 1);
    onProgress(done, total);
    return out;
  };
  return () => { model.generate = original; };
}
