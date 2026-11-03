# Entscheidungen (Warum)

Das Warum zu Entscheidungen, die der Code nicht erklärt. Aufbau und Befehle stehen in `AGENTS.md`.

## Plan 2, Aufgabe 3: Modell-Laufzeit im Worker (2026-11-03)

Alle Modelle (Sprechertrennung, später Spracherkennung und Sprachaktivität) laufen in genau einem Web-Worker über `@huggingface/transformers`, exakt gepinnt auf 4.3.2. Es gibt eine ONNX Runtime und keinen zweiten Stack. Die Alternative 3.8.1 ist in `voice-scribe` im selben Renderer erprobt, hängt aber an einer ORT-Entwicklerversion von April 2025 mit älterem protobufjs; 4.3.2 ist aktuell und hat bei `npm audit --omit=dev` keine Befunde. Trägt der Worker im Renderer nicht, ist 3.8.1 der Rückfall.

Worker-Bundle, ORT-WASM und Modelle sind Release-Assets des Forgejo-Releases `ASSET_RELEASE`, nie Teil von `main.js` (5-MB-Grenze des Stores, `check:bundle`). Das Plugin lädt sie erst nach Klick, über `requestUrl`, legt sie im Cache API des Electron-Profils ab (außerhalb des Vaults) und prüft jede Datei vor dem Start gegen die in `main.js` eingebettete SHA-256.

Der Worker hat kein Netz. `network-guard-install` ist sein erster Import und ersetzt `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` und `importScripts` durch Fehler. Die Modelle kommen aus einem Speicher-Cache, den der Host nach der Prüfsumme füllt (`env.customCache`, `env.remoteHost` auf einen `.invalid`-Host); `env.allowRemoteModels` bleibt wahr, weil transformers.js „lokal und remote aus“ als Konfigurationsfehler wirft. Gemessen wird das Netz nicht im Test, sondern im echten Chromium der Zweitinstanz mit einem CDP-Protokoll über alle Worker-Sitzungen, samt Kontrolle, dass das Protokoll eine Worker-Anfrage überhaupt sieht (`scripts/messung.ts`, Modus `ladeprobe`, 8 von 8, 2026-11-03).

Zwei Fallen, beide am 2026-11-03 gemessen. Erstens trägt der Electron-Worker ein `process`-Objekt; transformers.js hält sich dann für Node und lässt `env.backends.onnx` leer („onnx wasm backend missing“). Das Worker-Bundle definiert deshalb den freien Bezeichner `process` weg, nicht nur `globalThis.process`. Zweitens trägt transformers.js als Vorgabe einen jsDelivr-Pfad für die ORT-Dateien ein; der Worker setzt `wasmPaths` auf `undefined` und übergibt `wasmBinary`, ORT nutzt dann die im Bundle eingebettete Fabrik.

Sicherheitsstand der Laufzeit: `npm audit --omit=dev` meldet 0 Schwachstellen; `onnxruntime-web` 1.31.0-dev.20260914 zieht `protobufjs` 7.6.6, damit liegt es über der Version, die die Lücke aus der Spec (§13, Etappe 0) betraf. Bei jeder ORT-Version erneut prüfen (`npm ls protobufjs onnxruntime-web`).

Das Kit-Pin steht vorläufig auf dem Commit `7867674` von code-kit (Module `asset-store`, `diarization`, `diarization-score`, `decode-audio`), bis der Tag gesetzt ist; die Stempelzeilen der vendorten Dateien nennen bis dahin „0.47.0“.
